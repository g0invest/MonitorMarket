// Estado del mercado de cada activo (como el aviso de TradingView junto al nombre):
//   open · pre · post · break (pausa diaria) · closed · na (no disponible, con el motivo)
// Fuentes del horario:
//   · cripto: 24/7 (si el exchange lo tiene en negociación y hay conexión);
//   · forex: domingo 17:00 → viernes 17:00 de Nueva York;
//   · futuros (CME/COMEX/NYMEX/CBOT/ICE): domingo 18:00 → viernes 17:00 NY con pausa diaria 17:00–18:00;
//   · acciones, ETF e índices: sesiones del día que publica Yahoo (pre, regular, post) para su bolsa.
// Con datos de Yahoo se comprueba además que haya cotizaciones recientes (si «debería» estar abierto pero no cotiza:
// festivo o pausa). Los perpetuos de oro, petróleo, acciones… en exchanges cripto cotizan 24/7, pero se avisa del
// estado del subyacente real (p. ej. el oro de COMEX cerrado el fin de semana).
import { yahooChart, CATALOG } from './exchanges/context.js';
import { toYahoo } from './exchanges/markets.js';

const NY = 'America/New_York';
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const fmts = new Map();
/** Día de la semana (0 = domingo) y minuto del día en la zona horaria dada. */
function local(tz, ms) {
  let f = fmts.get(tz);
  if (!f) {
    try { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
    catch { f = local.ny ??= new Intl.DateTimeFormat('en-US', { timeZone: NY, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
    fmts.set(tz, f);
  }
  const p = {};
  for (const x of f.formatToParts(ms)) p[x.type] = x.value;
  return { dow: DOW.indexOf(p.weekday), min: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

// Plantillas horarias en hora de Nueva York (17:00 = 1020 min, 18:00 = 1080 min)
const SCHED = {
  forex: (d) => (d.dow === 6 || (d.dow === 0 && d.min < 1020) || (d.dow === 5 && d.min >= 1020) ? 'closed' : 'open'),
  globex: (d) => {
    if (d.dow === 6 || (d.dow === 0 && d.min < 1080) || (d.dow === 5 && d.min >= 1020)) return 'closed';
    return d.min >= 1020 && d.min < 1080 ? 'break' : 'open';
  },
};
function bySchedule(kind, now) {
  const fn = SCHED[kind];
  const state = fn(local(NY, now));
  // próximo cambio: los cambios caen en horas en punto de Nueva York → basta con pasos de 15 min
  let t = Math.ceil((now + 1) / 900e3) * 900e3;
  for (let i = 0; i < 4 * 24 * 8; i++, t += 900e3) {
    const s = fn(local(NY, t));
    if (s !== state) return { state, next: t, nextState: s, sched: kind };
  }
  return { state, sched: kind };
}

/** Sesión de acciones / ETF / índices según los periodos del día que da Yahoo. */
function bySession(meta, now) {
  const { pre, regular: reg, post } = meta.currentTradingPeriod ?? {};
  if (!reg) return { state: 'closed' };
  const S = (x) => x.start * 1000, E = (x) => x.end * 1000;
  const pp = !!meta.hasPrePostMarketData;
  const hasPre = pp && pre && E(pre) > S(pre), hasPost = pp && post && E(post) > S(post);
  if (now >= S(reg) && now < E(reg)) return { state: 'open', next: E(reg), nextState: hasPost ? 'post' : 'closed' };
  if (hasPre && now >= S(pre) && now < E(pre)) return { state: 'pre', next: S(reg), nextState: 'open' };
  if (hasPost && now >= S(post) && now < E(post)) return { state: 'post', next: E(post), nextState: 'closed' };
  const first = hasPre ? S(pre) : S(reg);
  const nextState = hasPre ? 'pre' : 'open';
  if (now < first) return { state: 'closed', next: first, nextState };
  // después del cierre (o fin de semana / festivo): mismo horario el siguiente día hábil (los festivos no se conocen)
  const tz = meta.exchangeTimezoneName || NY;
  let t = first;
  for (let i = 0; i < 14; i++) { t += 86400e3; const d = local(tz, t); if (t > now && d.dow !== 0 && d.dow !== 6) break; }
  return { state: 'closed', next: t, nextState, approx: true };
}

// ---------- Yahoo (con caché: varias pestañas/gráficos piden lo mismo) ----------
const yCache = new Map();
async function yMeta(ysym) {
  const c = yCache.get(ysym);
  if (c && Date.now() - c.t < (c.err ? 60e3 : 90e3)) { if (c.err) throw c.err; return c.meta; }
  try {
    const now = Date.now();
    const { meta } = await yahooChart(ysym, '1d', now - 5 * 86400e3, now);
    if (!meta?.symbol) throw Object.assign(new Error('Yahoo no encuentra este símbolo'), { nosym: true });
    yCache.set(ysym, { t: Date.now(), meta });
    if (yCache.size > 300) yCache.delete(yCache.keys().next().value);
    return meta;
  } catch (e) {
    const err = /Yahoo 404/.test(e.message) ? Object.assign(new Error('Yahoo no encuentra este símbolo'), { nosym: true }) : e;
    yCache.set(ysym, { t: Date.now(), err });
    throw err;
  }
}

/** Estado de un instrumento de Yahoo (Mercados o Contexto). */
function fromYahooMeta(meta, now) {
  const type = meta.instrumentType;
  if (type === 'CRYPTOCURRENCY') return { state: 'open', h24: true };
  const reg = meta.currentTradingPeriod?.regular;
  const dayLong = reg && reg.end - reg.start >= 20 * 3600; // Yahoo da «todo el día» a lo que cotiza casi 24 h
  let st;
  if (type === 'CURRENCY') st = bySchedule('forex', now);
  else if (type === 'FUTURE' || dayLong) st = bySchedule('globex', now);
  else st = bySession(meta, now);
  // ¿cotiza de verdad? (festivos, suspensiones, instrumento sin negociación)
  const last = Number(meta.regularMarketTime) * 1000;
  const maxAge = type === 'EQUITY' ? 90 * 60e3 : 45 * 60e3;
  if (st.state === 'open' && last > 0 && now - last > maxAge) st.stale = last;
  st.src = 'Yahoo';
  return st;
}

// Subyacente de los perpetuos «TradFi» de los exchanges cripto
const COMMOD = {
  XAU: 'GC=F', GOLD: 'GC=F', PAXG: 'GC=F', XAUT: 'GC=F', XAG: 'SI=F', SILVER: 'SI=F', XPT: 'PL=F', XPD: 'PA=F',
  COPPER: 'HG=F', CL: 'CL=F', XTI: 'CL=F', WTI: 'CL=F', USOIL: 'CL=F', BZ: 'BZ=F', BRENT: 'BZ=F', XBR: 'BZ=F', UKOIL: 'BZ=F',
  NATGAS: 'NG=F', NG: 'NG=F',
};
const COMMOD_NAME = {
  'GC=F': 'Oro (COMEX)', 'SI=F': 'Plata (COMEX)', 'PL=F': 'Platino (NYMEX)', 'PA=F': 'Paladio (NYMEX)', 'HG=F': 'Cobre (COMEX)',
  'CL=F': 'Petróleo WTI (NYMEX)', 'BZ=F': 'Petróleo Brent', 'NG=F': 'Gas natural (NYMEX)',
};
async function underlying(meta, now) {
  const base = String(meta.base ?? '').toUpperCase();
  const alias = String(meta.alias ?? '').toUpperCase();
  const fut = COMMOD[base] ?? COMMOD[alias];
  if (fut) {
    const st = bySchedule('globex', now);
    try { const m = await yMeta(fut); const last = Number(m.regularMarketTime) * 1000; if (st.state === 'open' && last > 0 && now - last > 45 * 60e3) st.stale = last; } catch {}
    return { name: COMMOD_NAME[fut], ...st };
  }
  // acciones / ETF de EE. UU. (TSLA, NVDA, SPY…): sesión de su bolsa
  if (!/^[A-Z]{1,5}$/.test(base)) return null;
  try {
    const m = await yMeta(base);
    if (!['EQUITY', 'ETF'].includes(m.instrumentType) || !/^America\//.test(m.exchangeTimezoneName ?? '')) return null;
    return { name: `${m.longName || m.shortName || base} (${m.fullExchangeName || m.exchangeName})`, ...fromYahooMeta(m, now) };
  } catch { return null; }
}

const RAW_REASON = {
  SETTLING: 'En liquidación: el exchange lo retiró o lo está retirando', PENDING_TRADING: 'Aún no cotiza (lanzamiento pendiente)',
  PRELAUNCH: 'Aún no cotiza (lanzamiento pendiente)', DELIVERING: 'En entrega por vencimiento', CLOSE: 'Negociación cerrada por el exchange',
  CLOSED: 'Negociación cerrada por el exchange', BREAK: 'Negociación pausada por el exchange', HALT: 'Negociación suspendida por el exchange',
  END_OF_DAY: 'Negociación cerrada por el exchange', AUCTION_MATCH: 'En subasta', PRE_TRADING: 'En pre-apertura', POST_TRADING: 'Negociación cerrada por el exchange',
};
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

/**
 * deps: parseId(id) → {ex, symbol, id} · streams (por id de adaptador) · rawStatus(ex) → Map de estados del exchange.
 */
export function createMarketStatus({ parseId, streams, rawStatus }) {
  const downSince = new Map(); // id de adaptador -> desde cuándo está sin conexión
  async function one(rawId) {
    const now = Date.now();
    const p = parseId(rawId);
    if (!p) {
      const pre = /^([A-Z0-9]{2,20}):/.exec(String(rawId).toUpperCase())?.[1];
      return { state: 'na', reason: pre ? `Exchange ${pre} desactivado (Configuración → Mercados)` : 'Símbolo no válido' };
    }
    const { ex, symbol } = p;
    const stream = streams[ex.id];
    const errFor = () => {
      if (!stream?.err?.size) return null;
      const pre = ex.streamKey(symbol, '1m').split('@')[0] + '@';
      for (const [k, v] of stream.err) if (k.startsWith(pre)) return v;
      return null;
    };

    // Mercados (Yahoo): cualquier ticker; se consulta su ficha
    if (ex.prefix === 'MKT') {
      try { return fromYahooMeta(await withTimeout(yMeta(toYahoo(symbol)), 8000), now); }
      catch (e) { return { state: 'na', reason: e.nosym ? 'Yahoo no encuentra este símbolo' : `Yahoo no responde (${e.message})` }; }
    }
    if (ex.prefix === 'CTX') {
      const c = CATALOG.find((x) => x.symbol === symbol);
      if (!c) return { state: 'na', reason: 'Símbolo de contexto desconocido' };
      if (c.cg) return { state: 'open', h24: true, src: 'CoinGecko', note: 'Sin histórico gratuito: se graba mientras la app está abierta' };
      try { return fromYahooMeta(await withTimeout(yMeta(c.yahoo), 8000), now); }
      catch (e) { return { state: 'na', reason: `Yahoo no responde (${e.message})` }; }
    }

    // Exchanges cripto (Binance, Bybit, CCXT)
    let list = null;
    try { list = await withTimeout(ex.symbols(), 6000); } catch {}
    const meta = list?.find((m) => m.symbol === symbol);
    if (list && !meta) {
      const raw = rawStatus(ex)?.get(symbol);
      if (raw) return { state: 'na', reason: `${ex.name}: ${RAW_REASON[String(raw).toUpperCase()] ?? raw}` };
      return { state: 'na', reason: `${ex.name} no lista este instrumento (retirado o sin negociación)` };
    }
    if (!list) return { state: 'na', reason: `${ex.name} no responde (lista de instrumentos)` };
    // caída real de la conexión (no el par de segundos que tarda en conectar o reconectar)
    if (stream && stream.up === false) {
      if (!downSince.has(ex.id)) downSince.set(ex.id, now);
      if (now - downSince.get(ex.id) > 10_000) return { state: 'na', reason: `Sin conexión con ${ex.name} (reintentando)` };
    } else downSince.delete(ex.id);
    const err = errFor();
    if (err) return { state: 'na', reason: `${ex.name} no responde (${err})` };
    const out = { state: 'open', h24: true };
    if (meta.kind === 'tradfi') {
      const u = await withTimeout(underlying(meta, now), 8000).catch(() => null);
      if (u) out.under = u;
    }
    return out;
  }

  return {
    async http(req, res, url, { sendJson }) {
      const ids = [...new Set(String(url.searchParams.get('ids') ?? '').split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 24);
      const out = {};
      await Promise.all(ids.map(async (id) => {
        try { out[id] = await one(id); } catch (e) { out[id] = { state: 'na', reason: String(e.message).slice(0, 160) }; }
      }));
      return sendJson(res, { now: Date.now(), status: out });
    },
  };
}
