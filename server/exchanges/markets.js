// Fuente "Mercados": cualquier instrumento de Yahoo Finance (forex, acciones, índices, ETF, futuros, materias primas).
// Ids "MKT:<ticker>" con el ticker de Yahoo codificado para que sea un id seguro y reversible:
//   "^" inicial → "_"  ·  "=" → "_"      (Yahoo no usa "_" en sus tickers)
//   EURUSD=X → MKT:EURUSD_X · ^GSPC → MKT:_GSPC · AAPL → MKT:AAPL · ECOPETROL.CL → MKT:ECOPETROL.CL
// Sin clave. Datos con el retraso que tenga Yahoo para cada bolsa (forex y futuros casi en tiempo real).
import fs from 'node:fs';
import path from 'node:path';
import { yahooChart, yahooKlines, UA, TIMEFRAMES as CTX_TF } from './context.js';

export const id = 'markets';
export const name = 'Mercados';
export const prefix = 'MKT';
export const TIMEFRAMES = CTX_TF;

export const toYahoo = (sym) => String(sym).replace(/^_/, '^').replace(/_/g, '=');
export const fromYahoo = (ysym) => String(ysym).toUpperCase().replace(/^\^/, '_').replace(/=/g, '_');
const SAFE = /^[A-Z0-9_][A-Z0-9._-]{0,31}$/;

const KIND = { CURRENCY: 'forex', EQUITY: 'stock', ETF: 'etf', INDEX: 'index', FUTURE: 'future', CRYPTOCURRENCY: 'crypto', MUTUALFUND: 'fund' };
const KIND_ES = { forex: 'Forex', stock: 'Acción', etf: 'ETF', index: 'Índice', future: 'Futuro', crypto: 'Cripto', fund: 'Fondo' };
const guessPrecision = (kind, ysym) => (kind === 'forex' ? (/JPY/.test(ysym) ? 3 : 5) : 2);

/** Lista inicial (se ve en el buscador sin escribir nada). El resto se encuentra buscando. */
const POPULAR = [
  ['EURUSD=X', 'EUR/USD', 'CURRENCY', 5], ['GBPUSD=X', 'GBP/USD', 'CURRENCY', 5], ['USDJPY=X', 'USD/JPY', 'CURRENCY', 3],
  ['AUDUSD=X', 'AUD/USD', 'CURRENCY', 5], ['USDCAD=X', 'USD/CAD', 'CURRENCY', 5], ['USDCHF=X', 'USD/CHF', 'CURRENCY', 5],
  ['NZDUSD=X', 'NZD/USD', 'CURRENCY', 5], ['EURJPY=X', 'EUR/JPY', 'CURRENCY', 3], ['GBPJPY=X', 'GBP/JPY', 'CURRENCY', 3],
  ['EURGBP=X', 'EUR/GBP', 'CURRENCY', 5], ['USDMXN=X', 'USD/MXN', 'CURRENCY', 4], ['USDCOP=X', 'USD/COP', 'CURRENCY', 2],
  ['^GSPC', 'S&P 500', 'INDEX', 2], ['^NDX', 'Nasdaq 100', 'INDEX', 2], ['^DJI', 'Dow Jones', 'INDEX', 2],
  ['^GDAXI', 'DAX', 'INDEX', 2], ['^FTSE', 'FTSE 100', 'INDEX', 2], ['^N225', 'Nikkei 225', 'INDEX', 2],
  ['GC=F', 'Oro (futuro COMEX)', 'FUTURE', 1], ['SI=F', 'Plata (futuro COMEX)', 'FUTURE', 3], ['CL=F', 'Petróleo WTI (futuro)', 'FUTURE', 2],
  ['BZ=F', 'Petróleo Brent (futuro)', 'FUTURE', 2], ['NG=F', 'Gas natural (futuro)', 'FUTURE', 3], ['HG=F', 'Cobre (futuro)', 'FUTURE', 4],
  ['AAPL', 'Apple', 'EQUITY', 2], ['MSFT', 'Microsoft', 'EQUITY', 2], ['NVDA', 'NVIDIA', 'EQUITY', 2], ['TSLA', 'Tesla', 'EQUITY', 2],
  ['AMZN', 'Amazon', 'EQUITY', 2], ['GOOGL', 'Alphabet', 'EQUITY', 2], ['META', 'Meta', 'EQUITY', 2], ['MSTR', 'MicroStrategy', 'EQUITY', 2],
  ['SPY', 'SPDR S&P 500 ETF', 'ETF', 2], ['QQQ', 'Invesco QQQ', 'ETF', 2],
];

let known = new Map(); // símbolo (codificado) -> entrada
let file = null;
function entry(ysym, desc, qt, precision, exch) {
  const kind = KIND[qt] ?? 'stock';
  const prec = Number.isFinite(precision) ? precision : guessPrecision(kind, ysym);
  const symbol = fromYahoo(ysym);
  const display = ysym.replace(/=X$/, '').replace(/=F$/, '1!').replace(/^\^/, '');
  return {
    id: `${prefix}:${symbol}`, symbol, display, exchange: name, alias: null, base: display.replace(/\..*$/, ''), quote: '',
    kind, desc: `${desc}${exch ? ` · ${exch}` : ''}`, tag: KIND_ES[kind], tick: 10 ** -prec, precision: prec, source: 'Yahoo', yahoo: ysym,
  };
}
for (const [y, d, q, p] of POPULAR) known.set(fromYahoo(y), entry(y, d, q, p));

/** El servidor indica dónde recordar los instrumentos abiertos (data/state/markets.json). */
export function attachData(dir) {
  file = path.join(dir, 'state', 'markets.json');
  try { for (const e of JSON.parse(fs.readFileSync(file, 'utf8'))) if (SAFE.test(e.symbol) && !known.has(e.symbol)) known.set(e.symbol, e); } catch {}
}
let saveT = null;
function remember(e) {
  if (known.has(e.symbol) && !e.precise) return;
  known.set(e.symbol, e);
  if (!file) return;
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    try { fs.writeFileSync(file + '.tmp', JSON.stringify([...known.values()].filter((x) => x.saved))); fs.renameSync(file + '.tmp', file); } catch {}
  }, 500);
}

export async function symbols() { return [...known.values()].map(({ saved, precise, ...e }) => e); }

/** Buscador de Yahoo → entradas listas para el buscador de la app. */
const searchCache = new Map();
export async function search(q) {
  q = String(q ?? '').trim().slice(0, 40);
  if (q.length < 2) return [];
  const hit = searchCache.get(q.toLowerCase());
  if (hit && Date.now() - hit.t < 600_000) return hit.v;
  const r = await fetch(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=15&newsCount=0&listsCount=0`, { headers: UA });
  if (!r.ok) throw new Error(`Yahoo ${r.status}`);
  const j = await r.json();
  const v = (j.quotes ?? [])
    .filter((x) => x.symbol && KIND[x.quoteType] && SAFE.test(fromYahoo(x.symbol)))
    .map((x) => known.get(fromYahoo(x.symbol)) ?? entry(x.symbol, x.shortname || x.longname || x.symbol, x.quoteType, undefined, x.exchDisp));
  searchCache.set(q.toLowerCase(), { t: Date.now(), v });
  for (const e of v) if (!known.has(e.symbol)) pending.set(e.symbol, e);
  return v;
}
const pending = new Map(); // resultados de búsqueda aún no abiertos

/** Al abrir un instrumento se guarda con su precisión real (meta del gráfico de Yahoo). */
async function learn(symbol, meta) {
  const k = known.get(symbol);
  if (k?.saved) return;
  const ysym = toYahoo(symbol);
  const base = k ?? pending.get(symbol) ?? entry(ysym, meta.longName || meta.shortName || ysym, meta.instrumentType, undefined, meta.fullExchangeName);
  const prec = Number.isFinite(meta.priceHint) ? meta.priceHint : base.precision;
  remember({ ...base, precision: prec, tick: 10 ** -prec, saved: true, precise: true });
}

export async function klines(symbol, tf, opts = {}) {
  if (!SAFE.test(symbol)) throw new Error('símbolo inválido');
  const ysym = toYahoo(symbol);
  const bars = await yahooKlines(ysym, tf, opts);
  if (!known.get(symbol)?.saved) {
    yahooChart(ysym, '1d', Date.now() - 5 * 86400e3, Date.now()).then(({ meta }) => { if (meta?.symbol) learn(symbol, meta); }).catch(() => {});
  }
  return bars;
}

// ---------- Tiempo real (consulta periódica) ----------
export const streamKey = (symbol, tf) => `mkt:${symbol.toLowerCase()}@kline_${tf}`;
export const STREAM_RE = new RegExp(`^mkt:[a-z0-9_][a-z0-9._-]{0,31}@kline_(${TIMEFRAMES.join('|')})$`);

export class Stream {
  constructor({ onKline }) {
    this.onKline = onKline;
    this.subs = new Set();
    this.up = true;
    this.last = new Map();
    this.err = new Map(); // clave -> último error de la fuente (se borra al volver a responder)
    setInterval(() => this.tick(), 15_000);
  }
  add(key) { this.subs.add(key); this.tick(key); }
  remove(key) { this.subs.delete(key); this.last.delete(key); this.err.delete(key); }
  async tick(only) {
    for (const key of only ? [only] : [...this.subs]) {
      const [, sym, tf] = /^mkt:([a-z0-9._-]+)@kline_(\w+)$/.exec(key);
      try {
        const bars = await yahooKlines(toYahoo(sym.toUpperCase()), tf, { limit: 3 });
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

/** Precio y cambio diario, solo de los instrumentos que alguien mira. */
export class Tickers {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.map = new Map();
    this.ids = () => [];
    setInterval(() => this.poll(), 20_000);
  }
  async poll() {
    if (this.busy) return this.busy;
    this.busy = this._poll().finally(() => { this.busy = null; });
    return this.busy;
  }
  async _poll() {
    const changed = [];
    await Promise.all(this.ids().slice(0, 60).map(async (xid) => {
      const symbol = xid.slice(prefix.length + 1);
      if (!SAFE.test(symbol)) return;
      try {
        const now = Date.now();
        const { meta } = await yahooChart(toYahoo(symbol), '1d', now - 5 * 86400e3, now);
        if (!Number.isFinite(meta.regularMarketPrice)) return;
        const t = { c: meta.regularMarketPrice, o: meta.chartPreviousClose ?? meta.previousClose ?? meta.regularMarketPrice, h: meta.regularMarketDayHigh, l: meta.regularMarketDayLow, q: 0 };
        const old = this.map.get(xid);
        this.map.set(xid, t);
        if (!old || old.c !== t.c) changed.push(xid);
      } catch {}
    }));
    if (changed.length) this.onUpdate(changed);
  }
}
