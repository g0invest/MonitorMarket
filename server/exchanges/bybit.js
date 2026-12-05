// Adaptador Bybit (perpetuos lineales USDT, datos públicos). Misma interfaz que binance.js.
// Ids de símbolo con prefijo: "BYBIT:BTCUSDT". Bybit no publica el volumen taker por vela (tbv = null).
import WebSocket from 'ws';

const REST = 'https://api.bybit.com';
const WS_URL = 'wss://stream.bybit.com/v5/public/linear';

export const id = 'bybit';
export const name = 'Bybit';
export const prefix = 'BYBIT';
export const TIMEFRAMES = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w'];
const IV = { '1m': '1', '3m': '3', '5m': '5', '15m': '15', '30m': '30', '1h': '60', '2h': '120', '4h': '240', '6h': '360', '12h': '720', '1d': 'D', '1w': 'W' };
const IV_REV = Object.fromEntries(Object.entries(IV).map(([k, v]) => [v, k]));
const ALIASES = { XAUUSDT: 'GOLD', XAGUSDT: 'SILVER', CLUSDT: 'XTI' };
const TRADFI = new Set(['XAUUSDT', 'XAGUSDT', 'CLUSDT', 'XAUTUSDT']);

async function get(path) {
  const res = await fetch(REST + path);
  const j = await res.json();
  if (j.retCode !== 0) throw new Error(`Bybit: ${j.retMsg}`);
  return j.result;
}

function decimalsOf(tick) {
  const s = Number(tick).toFixed(12).replace(/0+$/, '');
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

let symbolsCache = null;
let symbolsAt = 0;
/** Estado en el exchange de los contratos que NO están en negociación (PreLaunch, Delivering, Closed). */
export const rawStatus = new Map();
export async function symbols() {
  if (symbolsCache && Date.now() - symbolsAt < 3_600_000) return symbolsCache;
  const all = [];
  let cursor = '';
  do {
    const r = await get(`/v5/market/instruments-info?category=linear&limit=1000${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`);
    all.push(...r.list);
    cursor = r.nextPageCursor;
  } while (cursor);
  rawStatus.clear();
  for (const s of all) if (s.status !== 'Trading') rawStatus.set(s.symbol, s.status);
  symbolsCache = all
    .filter((s) => s.status === 'Trading' && s.contractType === 'LinearPerpetual' && s.quoteCoin === 'USDT')
    .map((s) => {
      const tick = s.priceFilter?.tickSize ?? '0.01';
      return {
        id: `${prefix}:${s.symbol}`, symbol: s.symbol, exchange: name, alias: ALIASES[s.symbol] ?? null,
        base: s.baseCoin, quote: s.quoteCoin, kind: TRADFI.has(s.symbol) ? 'tradfi' : 'crypto',
        tick: Number(tick), precision: decimalsOf(tick),
      };
    });
  symbolsAt = Date.now();
  return symbolsCache;
}

export async function klines(symbol, tf, { endTime, limit = 1000 } = {}) {
  const q = new URLSearchParams({ category: 'linear', symbol, interval: IV[tf], limit: String(limit) });
  if (endTime) q.set('end', String(endTime));
  const r = await get('/v5/market/kline?' + q);
  return r.list.map((x) => ({ t: +x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[5], qv: +x[6], n: 0, tbv: null })).reverse();
}

// Clave de cliente: "bybit:btcusdt@kline_15m"  ↔  tópico de Bybit: "kline.15.BTCUSDT"
export const streamKey = (symbol, tf) => `bybit:${symbol.toLowerCase()}@kline_${tf}`;
export const STREAM_RE = new RegExp(`^bybit:[a-z0-9]{2,30}@kline_(${TIMEFRAMES.join('|')})$`);
const toTopic = (key) => { const [, sym, tf] = /^bybit:([a-z0-9]+)@kline_(\w+)$/.exec(key); return `kline.${IV[tf]}.${sym.toUpperCase()}`; };
const fromTopic = (topic) => { const [, iv, sym] = /^kline\.(\w+)\.(\w+)$/.exec(topic); return `bybit:${sym.toLowerCase()}@kline_${IV_REV[iv]}`; };

export class Stream {
  constructor({ onKline, onStatus }) {
    this.onKline = onKline;
    this.onStatus = onStatus;
    this.subs = new Set();
    this.backoff = 1000;
    this.up = false;
    this.connect();
  }
  connect() {
    const ws = (this.ws = new WebSocket(WS_URL));
    ws.on('open', () => {
      this.backoff = 1000;
      this.up = true;
      this.onStatus?.(true);
      this.send('subscribe', [...this.subs].map(toTopic));
      clearInterval(this.ping);
      this.ping = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send('{"op":"ping"}'); }, 20_000);
    });
    ws.on('message', (buf) => {
      let m;
      try { m = JSON.parse(buf); } catch { return; }
      if (!m.topic?.startsWith('kline.') || !Array.isArray(m.data)) return;
      const key = fromTopic(m.topic);
      for (const k of m.data) {
        this.onKline(key, { t: +k.start, o: +k.open, h: +k.high, l: +k.low, c: +k.close, v: +k.volume, qv: +k.turnover, n: 0, tbv: null, closed: !!k.confirm });
      }
    });
    ws.on('close', () => {
      clearInterval(this.ping);
      this.up = false;
      this.onStatus?.(false);
      setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 30_000);
    });
    ws.on('error', () => {});
  }
  send(op, args) {
    if (this.ws.readyState !== WebSocket.OPEN || !args.length) return;
    for (let i = 0; i < args.length; i += 10) this.ws.send(JSON.stringify({ op, args: args.slice(i, i + 10) }));
  }
  add(key) { if (this.subs.has(key)) return; this.subs.add(key); this.send('subscribe', [toTopic(key)]); }
  remove(key) { if (!this.subs.delete(key)) return; this.send('unsubscribe', [toTopic(key)]); }
}

/** Tickers 24h (para listas y alertas): consulta REST de todos los perpetuos cada pocos segundos, solo si hace falta. */
export class Tickers {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.map = new Map();
    this.wanted = () => false;
    setInterval(() => this.poll(), 3000);
  }
  async poll() {
    if (!this.wanted()) return;
    try {
      const r = await get('/v5/market/tickers?category=linear');
      const changed = [];
      for (const x of r.list) {
        const t = { c: +x.lastPrice, o: +x.prevPrice24h, h: +x.highPrice24h, l: +x.lowPrice24h, q: +x.turnover24h };
        const id = `${prefix}:${x.symbol}`;
        const old = this.map.get(id);
        this.map.set(id, t);
        if (!old || old.c !== t.c) changed.push(id);
      }
      if (changed.length) this.onUpdate(changed);
    } catch (e) {
      console.warn('bybit tickers:', e.message);
    }
  }
}
