// Adaptador Binance USDⓈ-M Futures (datos públicos, sin API key).
// Cada exchange expone la misma interfaz: symbols(), klines(), Stream.
import WebSocket from 'ws';

const REST = 'https://fapi.binance.com';
const WS_URL = 'wss://fstream.binance.com/market/stream';

export const id = 'binance';
export const name = 'Binance';
export const prefix = ''; // los ids de Binance no llevan prefijo (compatibilidad): "BTCUSDT"
export const TIMEFRAMES = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w'];

// Nombres como en LBANK, para que los niveles se lean igual.
const ALIASES = { XAUUSDT: 'GOLD', CLUSDT: 'XTI', BZUSDT: 'BRENT', XAGUSDT: 'SILVER' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let usedWeight = 0;
let weightAt = 0;

async function get(path) {
  // Límite de Binance: 2400 de peso por minuto. Frenamos antes de acercarnos.
  if (usedWeight > 1800 && Date.now() - weightAt < 60_000) await sleep(60_000 - (Date.now() - weightAt));
  const res = await fetch(REST + path);
  const w = Number(res.headers.get('x-mbx-used-weight-1m'));
  if (w) { usedWeight = w; weightAt = Date.now(); }
  if (!res.ok) throw new Error(`Binance ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

function decimalsOf(tick) {
  const s = Number(tick).toFixed(12).replace(/0+$/, '');
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

let symbolsCache = null;
let symbolsAt = 0;
/** Estado en el exchange de los contratos que NO están en negociación (SETTLING, PENDING_TRADING, …). */
export const rawStatus = new Map();

export async function symbols() {
  if (symbolsCache && Date.now() - symbolsAt < 3_600_000) return symbolsCache;
  const info = await get('/fapi/v1/exchangeInfo');
  rawStatus.clear();
  for (const s of info.symbols) if (s.status !== 'TRADING') rawStatus.set(s.symbol, s.status);
  symbolsCache = info.symbols
    .filter((s) => s.status === 'TRADING' && /PERPETUAL$/.test(s.contractType))
    .map((s) => {
      const tick = s.filters.find((f) => f.filterType === 'PRICE_FILTER')?.tickSize ?? '0.01';
      return {
        id: s.symbol,
        symbol: s.symbol,
        exchange: name,
        alias: ALIASES[s.symbol] ?? null,
        base: s.baseAsset,
        quote: s.quoteAsset,
        kind: s.contractType === 'TRADIFI_PERPETUAL' ? 'tradfi' : 'crypto',
        tick: Number(tick),
        precision: decimalsOf(tick),
      };
    });
  symbolsAt = Date.now();
  return symbolsCache;
}

export async function klines(symbol, tf, { endTime, limit = 1000 } = {}) {
  const q = new URLSearchParams({ symbol, interval: tf, limit: String(limit) });
  if (endTime) q.set('endTime', String(endTime));
  const rows = await get('/fapi/v1/klines?' + q);
  return rows.map(toBar);
}

const toBar = (x) => ({ t: x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[5], qv: +x[7], n: x[8], tbv: +x[9] });

// Nombre de stream: "btcusdt@kline_15m"
export const streamKey = (symbol, tf) => `${symbol.toLowerCase()}@kline_${tf}`;
export const STREAM_RE = new RegExp(`^[a-z0-9]{2,30}@kline_(${TIMEFRAMES.join('|')})$`);

/** Una sola conexión WebSocket a Binance; suscripciones dinámicas y reconexión automática. */
export class Stream {
  constructor({ onKline, onStatus }) {
    this.onKline = onKline;
    this.onStatus = onStatus;
    this.subs = new Set();
    this.msgId = 1;
    this.backoff = 1000;
    this.up = false;
    this.connect();
  }

  connect() {
    const ws = (this.ws = new WebSocket(WS_URL));
    ws.on('open', () => {
      this.backoff = 1000;
      this.setUp(true);
      if (this.subs.size) this.send('SUBSCRIBE', [...this.subs]);
    });
    ws.on('message', (buf) => {
      let m;
      try { m = JSON.parse(buf); } catch { return; }
      const d = m.data;
      if (d?.e === 'kline') {
        const k = d.k;
        this.onKline(m.stream, {
          t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v, qv: +k.q, n: k.n, tbv: +k.V, closed: k.x,
        });
      }
    });
    ws.on('close', () => {
      this.setUp(false);
      setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 30_000);
    });
    ws.on('error', () => {}); // 'close' llega después y reconecta
  }

  setUp(v) {
    if (this.up !== v) { this.up = v; this.onStatus(v); }
  }

  send(method, params) {
    if (this.ws.readyState !== WebSocket.OPEN) return; // al reconectar se re-suscribe todo
    for (let i = 0; i < params.length; i += 100) {
      this.ws.send(JSON.stringify({ method, params: params.slice(i, i + 100), id: this.msgId++ }));
    }
  }

  add(stream) {
    if (this.subs.has(stream)) return;
    this.subs.add(stream);
    this.send('SUBSCRIBE', [stream]);
  }

  remove(stream) {
    if (!this.subs.delete(stream)) return;
    this.send('UNSUBSCRIBE', [stream]);
  }
}

/**
 * Tickers 24h de todos los perpetuos (para las listas): foto inicial por REST y luego
 * el flujo !miniTicker@arr (solo envía los que cambian, ~1 vez por segundo).
 */
export class TickerHub {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.map = new Map();
    this.backoff = 1000;
    this.init();
  }
  async init() {
    try {
      const all = await get('/fapi/v1/ticker/24hr');
      for (const x of all) this.map.set(x.symbol, { c: +x.lastPrice, o: +x.openPrice, h: +x.highPrice, l: +x.lowPrice, q: +x.quoteVolume });
    } catch (e) {
      console.warn('tickers REST:', e.message);
    }
    this.connect();
  }
  connect() {
    const ws = new WebSocket(WS_URL + '?streams=!miniTicker@arr');
    ws.on('open', () => { this.backoff = 1000; });
    ws.on('message', (buf) => {
      let m;
      try { m = JSON.parse(buf); } catch { return; }
      if (!Array.isArray(m.data)) return;
      const changed = [];
      for (const x of m.data) {
        const t = { c: +x.c, o: +x.o, h: +x.h, l: +x.l, q: +x.q };
        this.map.set(x.s, t);
        changed.push(x.s);
      }
      this.onUpdate(changed);
    });
    ws.on('close', () => {
      setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 30_000);
    });
    ws.on('error', () => {});
  }
  pick(symbols) {
    const out = {};
    for (const s of symbols) { const t = this.map.get(s); if (t) out[s] = t; }
    return out;
  }
}
