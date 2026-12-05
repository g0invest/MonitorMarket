// Fuente "Contexto": activos macro como los de TradingView (ids "CTX:DXY", "CTX:US10Y", …).
// Yahoo Finance (API de gráficos, no oficial, uso personal): DXY, rendimientos, futuros de índices y materias primas.
// CoinGecko (/global): dominancia BTC.D / USDT.D — sin histórico gratis: se graba desde que el servidor está encendido.
export const id = 'context';
export const name = 'Contexto';
export const prefix = 'CTX';
export const TIMEFRAMES = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w'];

const TF_MS = { '1m': 60e3, '3m': 180e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '2h': 7200e3, '4h': 14400e3, '6h': 21600e3, '12h': 43200e3, '1d': 86400e3, '1w': 604800e3 };

/** Catálogo. tv = como se llama en TradingView. */
export const CATALOG = [
  { symbol: 'DXY', yahoo: 'DX-Y.NYB', name: 'Índice del dólar (DXY)', tv: 'TVC:DXY', precision: 3, icon: 'usd' },
  { symbol: 'US10Y', yahoo: '^TNX', name: 'Rendimiento bono EE. UU. 10 años (horario de EE. UU.)', tv: 'TVC:US10Y', precision: 3, icon: 'us' },
  { symbol: 'US05Y', yahoo: '^FVX', name: 'Rendimiento bono EE. UU. 5 años', tv: 'TVC:US05Y', precision: 3, icon: 'us' },
  { symbol: 'US30Y', yahoo: '^TYX', name: 'Rendimiento bono EE. UU. 30 años', tv: 'TVC:US30Y', precision: 3, icon: 'us' },
  { symbol: 'ZN', yahoo: 'ZN=F', name: 'Futuro bono 10 años (24 h, inverso al rendimiento)', tv: 'CBOT:ZN1!', precision: 4, icon: 'us' },
  { symbol: 'NQ', yahoo: 'NQ=F', name: 'Futuro Nasdaq 100', tv: 'CME_MINI:NQ1!', precision: 2, icon: 'nq' },
  { symbol: 'ES', yahoo: 'ES=F', name: 'Futuro S&P 500', tv: 'CME_MINI:ES1!', precision: 2, icon: 'es' },
  { symbol: 'YM', yahoo: 'YM=F', name: 'Futuro Dow Jones', tv: 'CBOT_MINI:YM1!', precision: 0, icon: 'ym' },
  { symbol: 'VIX', yahoo: '^VIX', name: 'Índice de volatilidad VIX', tv: 'TVC:VIX', precision: 2, icon: 'vix' },
  { symbol: 'GC', yahoo: 'GC=F', name: 'Futuro de oro (COMEX)', tv: 'COMEX:GC1!', precision: 1, icon: 'xau' },
  { symbol: 'BRN', yahoo: 'BZ=F', name: 'Futuro de Brent', tv: 'TVC:UKOIL', precision: 2, icon: 'oil' },
  { symbol: 'CL', yahoo: 'CL=F', name: 'Futuro de petróleo WTI', tv: 'TVC:USOIL', precision: 2, icon: 'oil' },
  { symbol: 'BTCD', cg: 'btc', name: 'Dominancia de BTC (CoinGecko)', tv: 'CRYPTOCAP:BTC.D', display: 'BTC.D', precision: 2, icon: 'btc' },
  { symbol: 'USDTD', cg: 'usdt', name: 'Dominancia de USDT (CoinGecko)', tv: 'CRYPTOCAP:USDT.D', display: 'USDT.D', precision: 3, icon: 'usdt' },
];
const BY_SYM = new Map(CATALOG.map((c) => [c.symbol, c]));

export async function symbols() {
  return CATALOG.map((c) => ({
    id: `${prefix}:${c.symbol}`, symbol: c.symbol, display: c.display ?? c.symbol, exchange: name, alias: null,
    base: c.symbol, quote: '', kind: 'context', desc: c.name, tv: c.tv, tick: 10 ** -c.precision, precision: c.precision, icon: c.icon, source: c.cg ? 'CoinGecko' : 'Yahoo',
  }));
}

// ---------- Yahoo ----------
export const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' };
const Y_IV = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '60m', '1d': '1d', '1w': '1wk' };
// TF que Yahoo no tiene → se arman agregando uno menor
const BASE = { '3m': '1m', '2h': '1h', '4h': '1h', '6h': '1h', '12h': '1h' };
// Cuánto histórico intradía da Yahoo
const MAX_BACK = { '1m': 7 * 86400e3, '5m': 59 * 86400e3, '15m': 59 * 86400e3, '30m': 59 * 86400e3, '1h': 729 * 86400e3, '1d': 30 * 365 * 86400e3, '1w': 30 * 365 * 86400e3 };

export async function yahooChart(ysym, iv, p1, p2) {
  const u = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ysym)}?interval=${iv}&period1=${Math.floor(p1 / 1000)}&period2=${Math.floor(p2 / 1000)}&includePrePost=true`;
  const r = await fetch(u, { headers: UA });
  if (!r.ok) throw new Error(`Yahoo ${r.status}`);
  const j = await r.json();
  const res = j.chart?.result?.[0];
  if (!res) return { bars: [], meta: {} };
  const q = res.indicators?.quote?.[0] ?? {};
  const ts = res.timestamp ?? [];
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i];
    if ([o, h, l, c].some((v) => v === null || v === undefined)) continue;
    bars.push({ t: ts[i] * 1000, o, h, l, c, v: q.volume?.[i] ?? 0, qv: 0, n: 0, tbv: null });
  }
  return { bars, meta: res.meta ?? {} };
}

/** Agrupa velas en TF mayor alineado a UTC (como cripto). */
export function aggregate(bars, tf) {
  const ms = TF_MS[tf];
  const W0 = 4 * 86400e3; // las semanas empiezan el lunes 00:00 UTC (el 1-1-1970 fue jueves), como en Binance
  const out = [];
  for (const b of bars) {
    const t = tf === '1w' ? Math.floor((b.t - W0) / ms) * ms + W0 : Math.floor(b.t / ms) * ms;
    const last = out.at(-1);
    if (last && last.t === t) { last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; last.v += b.v; }
    else out.push({ ...b, t });
  }
  return out;
}

export async function klines(symbol, tf, opts = {}) {
  const c = BY_SYM.get(symbol);
  if (!c) throw new Error('símbolo de contexto desconocido');
  if (c.cg) return domKlines(c, tf, opts.endTime, opts.limit ?? 1000);
  return yahooKlines(c.yahoo, tf, opts);
}

/** Velas de cualquier ticker de Yahoo (también lo usa la fuente "Mercados"). */
export async function yahooKlines(ysym, tf, { endTime, limit = 1000 } = {}) {
  const base = BASE[tf] ?? tf;
  const iv = Y_IV[base];
  if (!iv) return [];
  const now = Date.now();
  const end = Math.min(endTime ?? now, now);
  const span = TF_MS[tf] * limit;
  const start = Math.max(end - span, now - MAX_BACK[base]);
  if (start >= end) return [];
  // Yahoo limita 1m a ~8 días por consulta
  const step = base === '1m' ? 7 * 86400e3 : end - start;
  let bars = [];
  for (let p1 = start; p1 < end; p1 += step) bars = bars.concat((await yahooChart(ysym, iv, p1, Math.min(p1 + step, end))).bars);
  // también sin cambiar de TF: Yahoo pone a la última vela la hora del último precio y algunas horas en :30
  bars = aggregate(bars, tf);
  bars = bars.filter((b, i, a) => i === 0 || b.t > a[i - 1].t);
  if (endTime) bars = bars.filter((b) => b.t <= endTime);
  return bars.slice(-limit);
}

// ---------- Dominancia (CoinGecko) ----------
let store = null;
/** El servidor le pasa el almacén SQLite para grabar la dominancia minuto a minuto. */
export function attachStore(s) { store = s; }
// Clave opcional de CoinGecko (Configuración → APIs)
let cgKey = '', cgPlan = 'demo';
export function setCoinGeckoKey(k, plan) { cgKey = k || ''; cgPlan = plan || 'demo'; }
const domLive = new Map(); // symbol -> vela de 1m en curso

async function pollDominance() {
  try {
    const pro = cgKey && cgPlan === 'pro';
    const r = await fetch(`https://${pro ? 'pro-api' : 'api'}.coingecko.com/api/v3/global`, { headers: { ...UA, ...(cgKey ? { [pro ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key']: cgKey } : {}) } });
    if (!r.ok) return;
    const p = (await r.json()).data?.market_cap_percentage ?? {};
    const t = Math.floor(Date.now() / 60e3) * 60e3;
    for (const c of CATALOG.filter((x) => x.cg)) {
      const v = p[c.cg];
      if (!Number.isFinite(v)) continue;
      let b = domLive.get(c.symbol);
      if (b && b.t !== t) { store?.put('context', c.symbol, '1m', [b], 0); b = null; }
      if (!b) b = { t, o: v, h: v, l: v, c: v, v: 0, qv: 0, n: 0, tbv: null };
      else { b.h = Math.max(b.h, v); b.l = Math.min(b.l, v); b.c = v; }
      domLive.set(c.symbol, b);
    }
  } catch {}
}
pollDominance();
setInterval(pollDominance, 60_000);

function domKlines(c, tf, endTime, limit) {
  const end = endTime ?? Date.now();
  const one = store ? store.get('context', c.symbol, '1m', end, 200000) : [];
  const live = domLive.get(c.symbol);
  if (live && live.t <= end && (!one.length || live.t > one.at(-1).t)) one.push({ ...live });
  const bars = tf === '1m' ? one : aggregate(one, tf);
  return bars.slice(-limit);
}
export const domPrice = (symbol) => domLive.get(symbol)?.c;

// ---------- Tiempo real (consulta periódica: Yahoo no tiene WebSocket público) ----------
export const streamKey = (symbol, tf) => `ctx:${symbol.toLowerCase()}@kline_${tf}`;
export const STREAM_RE = new RegExp(`^ctx:[a-z0-9]{2,30}@kline_(${TIMEFRAMES.join('|')})$`);

export class Stream {
  constructor({ onKline }) {
    this.onKline = onKline;
    this.subs = new Set();
    this.up = true;
    this.last = new Map();
    this.err = new Map(); // clave -> último error de la fuente
    setInterval(() => this.tick(), 15_000);
  }
  add(key) { this.subs.add(key); this.tick(key); }
  remove(key) { this.subs.delete(key); this.last.delete(key); this.err.delete(key); }
  async tick(only) {
    for (const key of only ? [only] : [...this.subs]) {
      const [, sym, tf] = /^ctx:([a-z0-9]+)@kline_(\w+)$/.exec(key);
      try {
        const bars = await klines(sym.toUpperCase(), tf, { limit: 3 });
        const prevT = this.last.get(key);
        for (let i = 0; i < bars.length; i++) {
          const b = bars[i];
          if (prevT && b.t < prevT) continue;
          this.onKline(key, { ...b, closed: i < bars.length - 1 });
        }
        if (bars.length) this.last.set(key, bars.at(-1).t);
        this.err.delete(key);
      } catch (e) { this.err.set(key, e.message); }
    }
  }
}

/** Precio y cambio diario para las listas. */
export class Tickers {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.map = new Map();
    this.wanted = () => false;
    setInterval(() => this.poll(), 20_000);
    setTimeout(() => this.poll(), 3000);
  }
  async poll(force = false) {
    if (!force && !this.wanted()) return;
    if (this.busy) return this.busy;
    this.busy = this._poll().finally(() => { this.busy = null; });
    return this.busy;
  }
  async _poll() {
    const changed = [];
    await Promise.all(CATALOG.map(async (c) => {
      const id = `${prefix}:${c.symbol}`;
      try {
        let t;
        if (c.cg) {
          const v = domPrice(c.symbol);
          if (!Number.isFinite(v)) return;
          const day = store?.get('context', c.symbol, '1m', Date.now() - 86400e3, 1)?.[0];
          t = { c: v, o: day?.c ?? v, h: v, l: v, q: 0 };
        } else {
          const now = Date.now();
          const { meta } = await yahooChart(c.yahoo, '1d', now - 5 * 86400e3, now);
          if (!Number.isFinite(meta.regularMarketPrice)) return;
          t = { c: meta.regularMarketPrice, o: meta.chartPreviousClose ?? meta.previousClose ?? meta.regularMarketPrice, h: meta.regularMarketDayHigh, l: meta.regularMarketDayLow, q: 0 };
        }
        const old = this.map.get(id);
        this.map.set(id, t);
        if (!old || old.c !== t.c) changed.push(id);
      } catch {}
    }));
    if (changed.length) this.onUpdate(changed);
  }
}
