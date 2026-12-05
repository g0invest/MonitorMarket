// Exchanges extra vía CCXT (datos públicos: instrumentos, velas, precio). El usuario elige cuáles activar
// en Configuración → Mercados. Cada uno es un adaptador con la misma interfaz que binance.js / bybit.js.
// Ids como TradingView: "OKX:BTCUSDT" (spot) · "OKX:BTCUSDT.P" (perpetuo). Velas por consulta periódica.
import ccxt from 'ccxt';

const ALL_TF = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w'];
const TF_MS = { '1m': 60e3, '3m': 180e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '2h': 7200e3, '4h': 14400e3, '6h': 21600e3, '12h': 43200e3, '1d': 86400e3, '1w': 604800e3 };
// TF que el exchange no tenga → se arma agregando uno menor
const FALLBACK = { '3m': '1m', '2h': '1h', '4h': '1h', '6h': '1h', '12h': '1h', '1w': '1d' };
const TRADFI = new Set(['XAU', 'XAG', 'GOLD', 'SILVER', 'XTI', 'XBR', 'WTI', 'BRENT', 'XAUT', 'PAXG', 'NATGAS', 'COPPER', 'XPT', 'XPD']);
// Exchanges que la app ya trae con adaptador propio (con WebSocket): no se duplican
export const NATIVE = new Set(['binance', 'binanceusdm', 'binancecoinm', 'binanceus', 'bybit']);
const RESERVED = new Set(['CTX', 'MKT']);
// Exchanges cuya API pública no da velas de perpetuos (solo spot)
const NO_SWAP_OHLCV = new Set(['lbank']);

const clean = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const SYM = /^[A-Z0-9]{2,30}(\.P)?$/;

let listCache = null;
/** Exchanges de CCXT que sirven para graficar (tienen velas públicas). */
export function available() {
  if (listCache) return listCache;
  listCache = ccxt.exchanges
    .filter((x) => !NATIVE.has(x) && /^[a-z0-9]{2,20}$/.test(x) && !RESERVED.has(x.toUpperCase()))
    .map((x) => {
      try {
        const e = new ccxt[x]();
        if (!e.has?.fetchOHLCV || e.alias) return null;
        return { id: x, name: e.name ?? x, spot: !!e.has.spot, swap: !!e.has.swap, account: !!e.has.fetchBalance, countries: e.countries ?? [] };
      } catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
  return listCache;
}

export function makeAdapter(exId) {
  if (!ccxt[exId] || NATIVE.has(exId)) throw new Error('exchange no disponible');
  const ex = new ccxt[exId]({ enableRateLimit: true, timeout: 20_000 });
  const prefix = exId.toUpperCase();
  const lower = exId.toLowerCase();
  const tfs = ALL_TF.filter((tf) => ex.timeframes?.[tf] || (FALLBACK[tf] && ex.timeframes?.[FALLBACK[tf]]));
  let bySym = new Map(); // "BTCUSDT.P" -> mercado CCXT
  let list = null, listAt = 0, loading = null;

  async function load() {
    if (list && Date.now() - listAt < 6 * 3600e3) return list;
    if (loading) return loading;
    loading = (async () => {
      const markets = await ex.loadMarkets(true);
      const map = new Map(), out = [];
      const tickMode = ex.precisionMode === ccxt.TICK_SIZE;
      for (const m of Object.values(markets)) {
        if (m.active === false || !(m.spot || m.swap) || m.option) continue;
        if (m.swap && NO_SWAP_OHLCV.has(lower)) continue;
        const sym = clean(m.base) + clean(m.quote) + (m.swap ? '.P' : '');
        if (!SYM.test(sym) || map.has(sym)) continue;
        map.set(sym, m);
        const p = m.precision?.price;
        const tick = Number.isFinite(p) && p > 0 ? (tickMode ? p : 10 ** -p) : 0.01;
        const precision = Math.max(0, Math.min(10, Math.round(-Math.log10(tick))));
        out.push({
          id: `${prefix}:${sym}`, symbol: sym, display: sym, exchange: ex.name, alias: null, base: clean(m.base), quote: clean(m.quote),
          kind: TRADFI.has(clean(m.base)) ? 'tradfi' : 'crypto', desc: `${m.base}/${m.quote} ${m.swap ? (m.linear === false ? 'perpetuo inverso' : 'perpetuo') : 'spot'}`,
          tick, precision,
        });
      }
      bySym = map; list = out; listAt = Date.now();
      return out;
    })().finally(() => { loading = null; });
    return loading;
  }
  async function market(sym) {
    if (!bySym.has(sym)) await load();
    const m = bySym.get(sym);
    if (!m) throw Object.assign(new Error(`${ex.name} no tiene ${sym}`), { status: 404 });
    return m;
  }
  const toBar = (x) => ({ t: x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +(x[5] ?? 0), qv: 0, n: 0, tbv: null });
  function aggregate(bars, tf) {
    const ms = TF_MS[tf], W0 = 4 * 86400e3, out = [];
    for (const b of bars) {
      const t = tf === '1w' ? Math.floor((b.t - W0) / ms) * ms + W0 : Math.floor(b.t / ms) * ms;
      const last = out.at(-1);
      if (last && last.t === t) { last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; last.v += b.v; }
      else out.push({ ...b, t });
    }
    return out;
  }

  async function klines(sym, tf, { endTime, limit = 1000 } = {}) {
    const m = await market(sym);
    const native = !!ex.timeframes?.[tf];
    const base = native ? tf : FALLBACK[tf];
    if (!base || !ex.timeframes?.[base]) return [];
    const want = native ? limit : Math.ceil((limit * TF_MS[tf]) / TF_MS[base]);
    let raw = [];
    if (!endTime) {
      raw = await ex.fetchOHLCV(m.symbol, base, undefined, Math.min(want, 1000));
    } else {
      // hacia delante desde (fin − n velas), en páginas: cada exchange tiene su propio tope por consulta
      let since = endTime - want * TF_MS[base];
      for (let page = 0; page < 10 && since <= endTime; page++) {
        const o = await ex.fetchOHLCV(m.symbol, base, since, Math.min(want, 1000));
        if (!o.length) break;
        raw = raw.concat(o);
        const next = o.at(-1)[0] + TF_MS[base];
        if (next <= since) break;
        since = next;
      }
    }
    let bars = raw.map(toBar).filter((b) => Number.isFinite(b.c));
    bars.sort((a, b) => a.t - b.t);
    bars = bars.filter((b, i, a) => i === 0 || b.t > a[i - 1].t);
    if (!native) bars = aggregate(bars, tf);
    if (endTime) bars = bars.filter((b) => b.t <= endTime);
    return bars.slice(-limit);
  }

  const streamKey = (sym, tf) => `${lower}:${sym.toLowerCase()}@kline_${tf}`;
  const STREAM_RE = new RegExp(`^${lower}:[a-z0-9]{2,30}(\\.p)?@kline_(${ALL_TF.join('|')})$`);

  class Stream {
    constructor({ onKline }) {
      this.onKline = onKline;
      this.subs = new Set();
      this.up = true;
      this.last = new Map();
      this.err = new Map(); // clave -> último error de la fuente
      this.timer = setInterval(() => this.tick(), 6_000);
    }
    add(key) { this.subs.add(key); this.tick(key); }
    remove(key) { this.subs.delete(key); this.last.delete(key); this.err.delete(key); }
    stop() { clearInterval(this.timer); this.subs.clear(); }
    async tick(only) {
      for (const key of only ? [only] : [...this.subs]) {
        const mm = /^[a-z0-9]+:([a-z0-9.]+)@kline_(\w+)$/.exec(key);
        if (!mm) continue;
        try {
          const tf = mm[2];
          const bars = await klines(mm[1].toUpperCase(), tf, { limit: FALLBACK[tf] && !ex.timeframes?.[tf] ? 2 : 3 });
          const prevT = this.last.get(key);
          for (let i = 0; i < bars.length; i++) {
            const b = bars[i];
            if (prevT && b.t < prevT) continue;
            this.onKline(key, { ...b, closed: i < bars.length - 1 });
          }
          if (bars.length) this.last.set(key, bars.at(-1).t);
          this.err.delete(key);
        } catch (e) { this.err.set(key, String(e.message).slice(0, 160)); }
      }
    }
  }

  class Tickers {
    constructor(onUpdate) {
      this.onUpdate = onUpdate;
      this.map = new Map();
      this.ids = () => [];
      this.timer = setInterval(() => this.poll(), 15_000);
    }
    stop() { clearInterval(this.timer); }
    async poll() {
      if (this.busy) return this.busy;
      this.busy = this._poll().catch(() => {}).finally(() => { this.busy = null; });
      return this.busy;
    }
    async _poll() {
      const ids = this.ids().slice(0, 100);
      if (!ids.length) return;
      const ms = [];
      for (const xid of ids) { try { ms.push([xid, await market(xid.slice(prefix.length + 1))]); } catch {} }
      let tk = {};
      if (ex.has.fetchTickers) {
        // algunos exchanges no aceptan spot y perpetuos en la misma consulta
        for (const group of [ms.filter(([, m]) => m.spot), ms.filter(([, m]) => !m.spot)]) {
          if (!group.length) continue;
          try { Object.assign(tk, await ex.fetchTickers(group.map(([, m]) => m.symbol))); }
          catch { for (const [, m] of group) { try { tk[m.symbol] = await ex.fetchTicker(m.symbol); } catch {} } }
        }
      } else {
        for (const [, m] of ms) { try { tk[m.symbol] = await ex.fetchTicker(m.symbol); } catch {} }
      }
      const changed = [];
      for (const [xid, m] of ms) {
        const x = tk[m.symbol];
        const c = x?.last ?? x?.close;
        if (!Number.isFinite(c)) continue;
        const o = Number.isFinite(x.open) ? x.open : Number.isFinite(x.percentage) ? c / (1 + x.percentage / 100) : c;
        const t = { c, o, h: x.high, l: x.low, q: x.quoteVolume ?? 0 };
        const old = this.map.get(xid);
        this.map.set(xid, t);
        if (!old || old.c !== t.c) changed.push(xid);
      }
      if (changed.length) this.onUpdate(changed);
    }
  }

  return { id: `ccxt-${lower}`, name: ex.name, prefix, TIMEFRAMES: tfs, symbols: load, klines, streamKey, STREAM_RE, Stream, Tickers, ccxtId: lower };
}
