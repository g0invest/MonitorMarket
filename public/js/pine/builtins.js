// Funciones, variables y constantes integradas de Pine Script.
// Cada función: { p: [parámetros], f(a, R, st, info, F), st?: () => estado, lazy?: [índices], hook?: compilación }
import * as TA from './ta.js';
import { NAMED, norm, withTransp, rgb, gradient, parseColor } from './colors.js';
import { PineError } from './lexer.js';

export const isna = (x) => x === null || x === undefined || (typeof x === 'number' && Number.isNaN(x));
export const nz = (x, r = 0) => (isna(x) ? r : x);
const num = (x) => (typeof x === 'number' ? x : typeof x === 'boolean' ? (x ? 1 : 0) : isna(x) ? NaN : Number(x));
const fail = (R, msg) => { throw new PineError(`${msg} (vela ${R.bi})`, R.line); };

export const FUNCS = new Map();
export const VARS = new Map();     // variables integradas (series): close, ta.tr, barstate.islast…
export const CONSTS = new Map();   // constantes: color.red, plot.style_line…
export const NAMESPACES = new Set(['ta', 'math', 'str', 'array', 'map', 'matrix', 'color', 'line', 'label', 'box', 'table', 'linefill',
  'polyline', 'request', 'input', 'timeframe', 'syminfo', 'barstate', 'chart', 'strategy', 'runtime', 'log', 'plot', 'hline', 'shape',
  'location', 'size', 'position', 'text', 'xloc', 'yloc', 'extend', 'display', 'format', 'barmerge', 'currency', 'session', 'dayofweek',
  'order', 'scale', 'alert', 'font', 'adjustment', 'ticker', 'earnings', 'dividends', 'splits', 'backadjustment', 'settlement_as_close']);

const def = (name, p, f, opt = {}) => FUNCS.set(name, { name, p, f, ...opt });

// ---------- constantes ----------
for (const [k, v] of Object.entries(NAMED)) CONSTS.set(`color.${k}`, norm(v));
const enumConsts = {
  plot: ['style_line', 'style_linebr', 'style_stepline', 'style_stepline_diamond', 'style_steplinebr', 'style_histogram', 'style_cross', 'style_area', 'style_areabr', 'style_columns', 'style_circles'],
  hline: ['style_solid', 'style_dotted', 'style_dashed'],
  line: ['style_solid', 'style_dotted', 'style_dashed', 'style_arrow_left', 'style_arrow_right', 'style_arrow_both'],
  label: ['style_none', 'style_xcross', 'style_cross', 'style_triangleup', 'style_triangledown', 'style_flag', 'style_circle', 'style_arrowup', 'style_arrowdown',
    'style_label_up', 'style_label_down', 'style_label_left', 'style_label_right', 'style_label_lower_left', 'style_label_lower_right', 'style_label_upper_left',
    'style_label_upper_right', 'style_label_center', 'style_square', 'style_diamond', 'style_text_outline'],
  shape: ['xcross', 'cross', 'triangleup', 'triangledown', 'flag', 'circle', 'arrowup', 'arrowdown', 'labelup', 'labeldown', 'square', 'diamond'],
  location: ['abovebar', 'belowbar', 'top', 'bottom', 'absolute'],
  size: ['auto', 'tiny', 'small', 'normal', 'large', 'huge'],
  position: ['top_left', 'top_center', 'top_right', 'middle_left', 'middle_center', 'middle_right', 'bottom_left', 'bottom_center', 'bottom_right'],
  text: ['align_left', 'align_center', 'align_right', 'align_top', 'align_bottom', 'wrap_auto', 'wrap_none', 'format_bold', 'format_italic', 'format_none'],
  xloc: ['bar_index', 'bar_time'],
  yloc: ['price', 'abovebar', 'belowbar'],
  extend: ['none', 'left', 'right', 'both'],
  display: ['all', 'none', 'data_window', 'status_line', 'price_scale', 'pane', 'pine_screener'],
  format: ['inherit', 'price', 'volume', 'percent', 'mintick'],
  barmerge: ['gaps_on', 'gaps_off', 'lookahead_on', 'lookahead_off'],
  order: ['ascending', 'descending'],
  scale: ['right', 'left', 'none'],
  alert: ['freq_all', 'freq_once_per_bar', 'freq_once_per_bar_close'],
  font: ['family_default', 'family_monospace'],
  adjustment: ['none', 'splits', 'dividends'],
  session: ['regular', 'extended'],
  currency: ['USD', 'EUR', 'USDT', 'BTC', 'NONE'],
};
for (const [ns, list] of Object.entries(enumConsts)) for (const k of list) CONSTS.set(`${ns}.${k}`, k);
['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].forEach((d, i) => CONSTS.set(`dayofweek.${d}`, i + 1));
CONSTS.set('math.pi', Math.PI); CONSTS.set('math.e', Math.E); CONSTS.set('math.phi', 1.618033988749895); CONSTS.set('math.rphi', 0.618033988749895);
CONSTS.set('strategy.long', 'long'); CONSTS.set('strategy.short', 'short');
CONSTS.set('strategy.fixed', 'fixed'); CONSTS.set('strategy.cash', 'cash'); CONSTS.set('strategy.percent_of_equity', 'percent_of_equity');
CONSTS.set('strategy.direction.all', 'all'); CONSTS.set('strategy.commission.percent', 'percent');
CONSTS.set('true', true); CONSTS.set('false', false);

// ---------- series integradas ----------
const tfIn = (R) => R.tfSec;
const SOURCES = { open: (b) => b.o, high: (b) => b.h, low: (b) => b.l, close: (b) => b.c, volume: (b) => b.v,
  hl2: (b) => (b.h + b.l) / 2, hlc3: (b) => (b.h + b.l + b.c) / 3, ohlc4: (b) => (b.o + b.h + b.l + b.c) / 4, hlcc4: (b) => (b.h + b.l + 2 * b.c) / 4,
  time: (b) => b.t };
export const SERIES = SOURCES;
for (const [k, fn] of Object.entries(SOURCES)) VARS.set(k, { get: (R) => fn(R.B) });
VARS.set('bar_index', { get: (R) => R.bi });
VARS.set('last_bar_index', { get: (R) => R.n - 1 });
VARS.set('last_bar_time', { get: (R) => R.bars[R.n - 1].t });
VARS.set('time_close', { get: (R) => R.B.t + R.tfMs });
VARS.set('time_tradingday', { get: (R) => Math.floor(R.B.t / 864e5) * 864e5 });
VARS.set('timenow', { get: () => Date.now() });
VARS.set('na', { get: () => NaN });
for (const [k, fn] of Object.entries({ year: (d) => d.getUTCFullYear(), month: (d) => d.getUTCMonth() + 1, dayofmonth: (d) => d.getUTCDate(),
  dayofweek: (d) => d.getUTCDay() + 1, hour: (d) => d.getUTCHours(), minute: (d) => d.getUTCMinutes(), second: (d) => d.getUTCSeconds(),
  weekofyear: (d) => isoWeek(d) })) {
  VARS.set(k, { get: (R) => fn(new Date(R.B.t + tzOffset(R.B.t, R.tz) * 60e3)) });
  def(k, ['time', 'timezone'], (a, R) => isna(a[0]) ? NaN : fn(new Date(a[0] + tzOffset(a[0], a[1] ?? R.tz) * 60e3)));
}
VARS.set('barstate.isfirst', { get: (R) => R.bi === 0 });
VARS.set('barstate.islast', { get: (R) => R.bi === R.n - 1 });
VARS.set('barstate.isrealtime', { get: (R) => R.bi === R.n - 1 && R.live });
VARS.set('barstate.ishistory', { get: (R) => !(R.bi === R.n - 1 && R.live) });
VARS.set('barstate.isnew', { get: () => true });
VARS.set('barstate.isconfirmed', { get: (R) => !(R.bi === R.n - 1 && R.live) });
VARS.set('barstate.islastconfirmedhistory', { get: (R) => R.bi === (R.live ? R.n - 2 : R.n - 1) });
VARS.set('syminfo.ticker', { get: (R) => R.ticker });
VARS.set('syminfo.tickerid', { get: (R) => R.tickerid });
VARS.set('syminfo.root', { get: (R) => R.ticker.replace(/USDT?$|USD$/, '') });
VARS.set('syminfo.basecurrency', { get: (R) => R.ticker.replace(/USDT$|USDC$|USD$/, '') });
VARS.set('syminfo.currency', { get: (R) => (/USDT$/.test(R.ticker) ? 'USDT' : 'USD') });
VARS.set('syminfo.prefix', { get: (R) => R.prefix });
VARS.set('syminfo.description', { get: (R) => R.ticker });
VARS.set('syminfo.type', { get: (R) => R.symType });
VARS.set('syminfo.mintick', { get: (R) => R.mintick });
VARS.set('syminfo.pricescale', { get: (R) => Math.round(1 / R.mintick) });
VARS.set('syminfo.minmove', { get: () => 1 });
VARS.set('syminfo.pointvalue', { get: () => 1 });
VARS.set('syminfo.timezone', { get: (R) => R.tz });
VARS.set('syminfo.session', { get: () => 'regular' });
VARS.set('syminfo.volumetype', { get: () => 'base' });
VARS.set('timeframe.period', { get: (R) => R.tfPine });
VARS.set('timeframe.main_period', { get: (R) => R.mainTfPine });
VARS.set('timeframe.multiplier', { get: (R) => { const m = /^(\d*)/.exec(R.tfPine)[1]; const n = Number(m || 1); return /^\d+$/.test(R.tfPine) && n % 60 === 0 && n >= 60 ? n : n; } });
VARS.set('timeframe.isintraday', { get: (R) => tfIn(R) < 86400 });
VARS.set('timeframe.isminutes', { get: (R) => tfIn(R) < 86400 && tfIn(R) >= 60 });
VARS.set('timeframe.isseconds', { get: (R) => tfIn(R) < 60 });
VARS.set('timeframe.isticks', { get: () => false });
VARS.set('timeframe.isdaily', { get: (R) => tfIn(R) >= 86400 && tfIn(R) < 604800 });
VARS.set('timeframe.isweekly', { get: (R) => tfIn(R) >= 604800 && tfIn(R) < 2419200 });
VARS.set('timeframe.ismonthly', { get: (R) => tfIn(R) >= 2419200 });
VARS.set('timeframe.isdwm', { get: (R) => tfIn(R) >= 86400 });
VARS.set('chart.bg_color', { get: () => 'rgba(19,19,19,1)' });
VARS.set('chart.fg_color', { get: () => 'rgba(209,212,220,1)' });
VARS.set('chart.is_standard', { get: () => true });
VARS.set('chart.is_heikinashi', { get: () => false });
VARS.set('chart.left_visible_bar_time', { get: (R) => R.bars[Math.max(0, R.n - 150)].t });
VARS.set('chart.right_visible_bar_time', { get: (R) => R.bars[R.n - 1].t });
for (const k of ['position_size', 'opentrades', 'closedtrades', 'wintrades', 'losstrades', 'netprofit', 'openprofit', 'grossprofit', 'grossloss', 'max_drawdown', 'position_avg_price', 'equity', 'initial_capital'])
  VARS.set(`strategy.${k}`, { get: () => (k === 'position_avg_price' ? NaN : 0) });

// variables ta.* con estado
VARS.set('ta.tr', { get: (R) => TA.trueRange(R.bars, R.bi, false) });
VARS.set('ta.obv', { st: true, get: (R, s) => { const B = R.B, P = R.bars[R.bi - 1]; const sg = P ? Math.sign(B.c - P.c) : 0; s.t = (s.t ?? 0) + sg * B.v; return s.t; } });
VARS.set('ta.accdist', { st: true, get: (R, s) => { const B = R.B; const mfm = B.h === B.l ? 0 : ((B.c - B.l) - (B.h - B.c)) / (B.h - B.l); s.t = (s.t ?? 0) + mfm * B.v; return s.t; } });
VARS.set('ta.pvt', { st: true, get: (R, s) => { const B = R.B, P = R.bars[R.bi - 1]; s.t = (s.t ?? 0) + (P ? ((B.c - P.c) / P.c) * B.v : 0); return s.t; } });
VARS.set('ta.vwap', { st: true, get: (R, s) => vwapStep(s, R, (R.B.h + R.B.l + R.B.c) / 3, null)[0] });
VARS.set('ta.iii', { get: (R) => { const B = R.B; return B.h === B.l ? NaN : (2 * B.c - B.h - B.l) / ((B.h - B.l) * B.v); } });
VARS.set('ta.wvad', { get: (R) => { const B = R.B; return B.h === B.l ? 0 : ((B.c - B.o) / (B.h - B.l)) * B.v; } });

function vwapStep(s, R, src, anchor, mult) {
  const day = Math.floor((R.B.t + tzOffset(R.B.t, R.tz) * 60e3) / 864e5);
  const reset = anchor === null || anchor === undefined ? day !== s.day : !!anchor;
  if (reset || s.sv === undefined) { s.spv = 0; s.sv = 0; s.spv2 = 0; }
  s.day = day;
  const v = R.B.v;
  s.spv += src * v; s.sv += v; s.spv2 += src * src * v;
  const vw = s.sv ? s.spv / s.sv : NaN;
  if (mult === undefined) return [vw];
  const sd = Math.sqrt(Math.max(0, s.spv2 / s.sv - vw * vw));
  return [vw, vw + sd * mult, vw - sd * mult];
}

// ---------- zona horaria y sesiones ----------
const tzFmt = new Map();
const tzCache = new Map();
/** Minutos que hay que sumar a UTC para la hora local de `tz`. */
export function tzOffset(ms, tz) {
  if (!tz || tz === 'UTC' || tz === 'Etc/UTC' || tz === 'GMT' || tz === 'Etc/GMT') return 0;
  const m = /^(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/i.exec(tz);
  if (m) return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
  let zc = tzCache.get(tz);
  if (!zc) { zc = new Map(); tzCache.set(tz, zc); }
  const key = Math.floor(ms / 36e5);
  let off = zc.get(key);
  if (off !== undefined) return off;
  let f = tzFmt.get(tz);
  if (!f) {
    try { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }); }
    catch { f = null; }
    tzFmt.set(tz, f);
  }
  if (!f) return 0;
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  off = Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(ms / 60e3) * 60e3) / 60e3);
  if (zc.size > 200000) zc.clear();
  zc.set(key, off);
  return off;
}

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - y0) / 864e5 + 1) / 7);
}

const sessParsed = new Map();
function parseSession(str) {
  let p = sessParsed.get(str);
  if (p) return p;
  const [spans, days] = String(str).split(':');
  const dset = days ? new Set([...days].map(Number)) : null;
  p = spans.split(',').map((x) => {
    const m = /^(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(x.trim());
    return m ? [+m[1] * 60 + +m[2], +m[3] * 60 + +m[4]] : null;
  }).filter(Boolean).map(([a, b]) => ({ a, b, dset }));
  sessParsed.set(str, p);
  return p;
}
export function inSession(ms, sess, tz) {
  if (!sess) return true;
  const local = ms + tzOffset(ms, tz) * 60e3;
  const mins = Math.floor((((local % 864e5) + 864e5) % 864e5) / 60e3);
  const dow = new Date(local).getUTCDay() + 1;
  for (const s of parseSession(sess)) {
    let inside;
    if (s.a === s.b) inside = true;
    else inside = s.a < s.b ? mins >= s.a && mins < s.b : mins >= s.a || mins < s.b;
    if (!inside) continue;
    if (s.dset) {
      // en sesiones que cruzan medianoche, el día es el de inicio
      const d = s.a > s.b && mins < s.b ? ((dow + 5) % 7) + 1 : dow;
      if (!s.dset.has(d)) continue;
    }
    return true;
  }
  return false;
}

// ---------- temporalidades ----------
const tfsMemo = new Map();
export function tfSeconds(tf) {
  let v = tfsMemo.get(tf);
  if (v === undefined) { v = tfSecondsRaw(tf); tfsMemo.set(tf, v); }
  return v;
}
function tfSecondsRaw(tf) {
  if (tf === '' || tf === undefined || tf === null) return NaN;
  const m = /^(\d*)([SDWM]?)$/i.exec(String(tf));
  if (!m) return NaN;
  const n = Number(m[1] || 1);
  switch (m[2].toUpperCase()) {
    case 'S': return n;
    case 'D': return n * 86400;
    case 'W': return n * 604800;
    case 'M': return n * 2628003;
    default: return n * 60;
  }
}
/** Pine "60" → "1h" (nuestra notación), o null si no la manejamos. */
export function pineToOurs(tf) {
  const s = tfSeconds(tf);
  const MAP = { 60: '1m', 180: '3m', 300: '5m', 900: '15m', 1800: '30m', 3600: '1h', 7200: '2h', 14400: '4h', 21600: '6h', 43200: '12h', 86400: '1d', 604800: '1w' };
  return MAP[s] ?? null;
}
export function oursToPine(tf) {
  const n = parseInt(tf, 10), u = tf.slice(-1);
  if (u === 'm') return String(n);
  if (u === 'h') return String(n * 60);
  if (u === 'd') return n === 1 ? 'D' : `${n}D`;
  if (u === 'w') return n === 1 ? 'W' : `${n}W`;
  return tf;
}
/** Inicio del periodo `sec` que contiene ms (semanas desde el lunes, como TradingView). */
export function periodStart(ms, sec) {
  const p = sec * 1000;
  if (sec >= 2419200) { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); }
  if (sec % 604800 === 0) { const off = 4 * 864e5; return Math.floor((ms - off) / p) * p + off; }
  return Math.floor(ms / p) * p;
}

def('timeframe.in_seconds', ['timeframe'], (a, R) => tfSeconds(a[0] === undefined ? R.tfPine : a[0] || R.tfPine));
def('timeframe.from_seconds', ['seconds'], (a) => {
  const s = a[0];
  if (s % 604800 === 0) return s === 604800 ? 'W' : `${s / 604800}W`;
  if (s % 86400 === 0) return s === 86400 ? 'D' : `${s / 86400}D`;
  if (s % 60 === 0) return String(s / 60);
  return `${s}S`;
});
def('timeframe.change', ['timeframe'], (a, R, st) => {
  const sec = tfSeconds(a[0] || R.tfPine);
  const ps = periodStart(R.B.t, sec);
  const ch = st.p !== undefined && ps !== st.p;
  st.p = ps;
  return R.bi === 0 ? true : ch;
}, { st: () => ({}) });

def('time', ['timeframe', 'session', 'timezone', 'bars_back'], (a, R) => {
  const tf = a[0];
  if (a[1] !== undefined && a[1] !== null && !inSession(R.B.t, a[1], a[2] ?? R.tz)) return NaN;
  if (!tf || tf === R.tfPine) return R.B.t;
  return periodStart(R.B.t, tfSeconds(tf));
});
def('time_close', ['timeframe', 'session', 'timezone'], (a, R) => {
  const tf = a[0];
  if (a[1] !== undefined && a[1] !== null && !inSession(R.B.t, a[1], a[2] ?? R.tz)) return NaN;
  if (!tf || tf === R.tfPine) return R.B.t + R.tfMs;
  const sec = tfSeconds(tf);
  return periodStart(R.B.t, sec) + sec * 1000;
});
def('timestamp', [], (a, R) => {
  let k = 0, tz = R.tz;
  if (typeof a[0] === 'string') {
    if (a.length === 1) { const t = Date.parse(a[0]); return Number.isNaN(t) ? NaN : t; }
    tz = a[0]; k = 1;
  }
  const [y, mo, d, h = 0, mi = 0, s = 0] = a.slice(k).map(Number);
  const utc = Date.UTC(y, mo - 1, d, h, mi, s);
  return utc - tzOffset(utc, tz) * 60e3;
}, { variadic: true });

// ---------- utilidades generales ----------
def('na', ['x'], (a) => isna(a[0]));
def('nz', ['source', 'replacement'], (a) => (isna(a[0]) ? (a[1] === undefined ? (typeof a[0] === 'object' && a[0] !== null ? a[0] : 0) : a[1]) : a[0]));
def('fixnan', ['source'], (a, R, st) => { if (!isna(a[0])) st.v = a[0]; return st.v ?? NaN; }, { st: () => ({}) });
def('iff', ['condition', 'then', 'else'], (a) => (a[0] ? a[1] : a[2]));
def('int', ['x'], (a) => (isna(a[0]) ? NaN : Math.trunc(num(a[0]))));
def('float', ['x'], (a) => (isna(a[0]) ? NaN : num(a[0])));
def('bool', ['x'], (a) => (typeof a[0] === 'boolean' ? a[0] : !isna(a[0]) && a[0] !== 0));
def('string', ['x'], (a) => (isna(a[0]) ? null : String(a[0])));
def('color', ['x'], (a) => (isna(a[0]) ? null : a[0]));
for (const k of ['line', 'label', 'box', 'table', 'linefill', 'polyline']) def(k, ['x'], (a) => (isna(a[0]) ? null : a[0]));
def('max_bars_back', ['var', 'num'], () => NaN);
def('runtime.error', ['message'], (a, R) => fail(R, `runtime.error: ${a[0]}`));
def('log.info', ['message'], () => NaN, { variadic: true });
def('log.warning', ['message'], () => NaN, { variadic: true });
def('log.error', ['message'], () => NaN, { variadic: true });

// ---------- math ----------
const m1 = { abs: Math.abs, acos: Math.acos, asin: Math.asin, atan: Math.atan, ceil: Math.ceil, cos: Math.cos, exp: Math.exp, floor: Math.floor,
  log: Math.log, log10: Math.log10, sign: Math.sign, sin: Math.sin, sqrt: Math.sqrt, tan: Math.tan,
  todegrees: (x) => (x * 180) / Math.PI, toradians: (x) => (x * Math.PI) / 180 };
for (const [k, fn] of Object.entries(m1)) def(`math.${k}`, ['number'], (a) => fn(num(a[0])));
def('math.pow', ['base', 'exponent'], (a) => Math.pow(a[0], a[1]));
def('math.round', ['number', 'precision'], (a) => {
  const x = num(a[0]);
  if (isna(x)) return NaN;
  if (a[1] === undefined || isna(a[1])) return Math.sign(x) * Math.round(Math.abs(x));
  const f = 10 ** a[1];
  return (Math.sign(x) * Math.round(Math.abs(x) * f)) / f;
});
def('math.round_to_mintick', ['number'], (a, R) => Math.round(a[0] / R.mintick) * R.mintick);
def('math.max', [], (a) => (a.some(isna) ? NaN : Math.max(...a.map(num))), { variadic: true });
def('math.min', [], (a) => (a.some(isna) ? NaN : Math.min(...a.map(num))), { variadic: true });
def('math.avg', [], (a) => a.reduce((x, y) => x + num(y), 0) / a.length, { variadic: true });
def('math.sum', ['source', 'length'], (a, R, st) => TA.sum(st, num(a[0]), a[1]), { st: () => ({}) });
def('math.random', ['min', 'max', 'seed'], (a) => { const lo = a[0] ?? 0, hi = a[1] ?? 1; return lo + Math.random() * (hi - lo); });

// ---------- ta ----------
const S = () => ({});
const src0 = (a, R, def0) => (a[0] === undefined ? def0(R.B) : num(a[0]));
def('ta.sma', ['source', 'length'], (a, R, st) => TA.sma(st, num(a[0]), a[1]), { st: S });
def('ta.ema', ['source', 'length'], (a, R, st) => TA.ema(st, num(a[0]), a[1]), { st: S });
def('ta.rma', ['source', 'length'], (a, R, st) => TA.rma(st, num(a[0]), a[1]), { st: S });
def('ta.wma', ['source', 'length'], (a, R, st) => TA.wma(st, num(a[0]), a[1]), { st: S });
def('ta.vwma', ['source', 'length'], (a, R, st) => TA.vwma(st, num(a[0]), R.B.v, a[1]), { st: S });
def('ta.swma', ['source'], (a, R, st) => TA.swma(st, num(a[0])), { st: S });
def('ta.hma', ['source', 'length'], (a, R, st) => TA.hma(st, num(a[0]), a[1]), { st: S });
def('ta.alma', ['series', 'length', 'offset', 'sigma', 'floor'], (a, R, st) => TA.alma(st, num(a[0]), a[1], a[2], a[3], a[4]), { st: S });
def('ta.linreg', ['source', 'length', 'offset'], (a, R, st) => TA.linreg(st, num(a[0]), a[1], a[2] ?? 0), { st: S });
def('ta.stdev', ['source', 'length', 'biased'], (a, R, st) => TA.stdev(st, num(a[0]), a[1], a[2] ?? true), { st: S });
def('ta.variance', ['source', 'length', 'biased'], (a, R, st) => TA.variance(st, num(a[0]), a[1], a[2] ?? true), { st: S });
def('ta.dev', ['source', 'length'], (a, R, st) => TA.dev(st, num(a[0]), a[1]), { st: S });
def('ta.median', ['source', 'length'], (a, R, st) => TA.median(st, num(a[0]), a[1]), { st: S });
def('ta.percentrank', ['source', 'length'], (a, R, st) => TA.percentrank(st, num(a[0]), a[1]), { st: S });
def('ta.percentile_linear_interpolation', ['source', 'length', 'percentage'], (a, R, st) => TA.percentileLinear(st, num(a[0]), a[1], a[2]), { st: S });
def('ta.percentile_nearest_rank', ['source', 'length', 'percentage'], (a, R, st) => TA.percentileNearest(st, num(a[0]), a[1], a[2]), { st: S });
const hiLo = (isMax, bars) => (a, R, st) => {
  let v, len;
  if (a[1] === undefined) { v = isMax ? R.B.h : R.B.l; len = a[0]; } else { v = num(a[0]); len = a[1]; }
  const r = TA.extreme(st, v, len, isMax);
  return bars ? r[1] : r[0];
};
def('ta.highest', ['source', 'length'], hiLo(true, false), { st: S });
def('ta.lowest', ['source', 'length'], hiLo(false, false), { st: S });
def('ta.highestbars', ['source', 'length'], hiLo(true, true), { st: S });
def('ta.lowestbars', ['source', 'length'], hiLo(false, true), { st: S });
def('ta.range', ['source', 'length'], (a, R, st) => TA.extreme(st.h ??= {}, num(a[0]), a[1], true)[0] - TA.extreme(st.l ??= {}, num(a[0]), a[1], false)[0], { st: S });
def('ta.max', ['source'], (a, R, st) => { const v = num(a[0]); if (!isna(v) && !(st.m >= v)) st.m = v; return st.m ?? NaN; }, { st: S });
def('ta.min', ['source'], (a, R, st) => { const v = num(a[0]); if (!isna(v) && !(st.m <= v)) st.m = v; return st.m ?? NaN; }, { st: S });
def('ta.change', ['source', 'length'], (a, R, st) => TA.change(st, typeof a[0] === 'boolean' ? a[0] : num(a[0]), a[1] ?? 1), { st: S });
def('ta.mom', ['source', 'length'], (a, R, st) => TA.mom(st, num(a[0]), a[1]), { st: S });
def('ta.roc', ['source', 'length'], (a, R, st) => TA.roc(st, num(a[0]), a[1]), { st: S });
def('ta.cross', ['source1', 'source2'], (a, R, st) => TA.cross(st, num(a[0]), num(a[1]), 'any'), { st: S });
def('ta.crossover', ['source1', 'source2'], (a, R, st) => TA.cross(st, num(a[0]), num(a[1]), 'over'), { st: S });
def('ta.crossunder', ['source1', 'source2'], (a, R, st) => TA.cross(st, num(a[0]), num(a[1]), 'under'), { st: S });
def('ta.cum', ['source'], (a, R, st) => TA.cum(st, num(a[0])), { st: S });
def('ta.rising', ['source', 'length'], (a, R, st) => TA.rising(st, num(a[0]), a[1]), { st: S });
def('ta.falling', ['source', 'length'], (a, R, st) => TA.falling(st, num(a[0]), a[1]), { st: S });
def('ta.barssince', ['condition'], (a, R, st) => TA.barssince(st, !!a[0] && !isna(a[0])), { st: S });
def('ta.valuewhen', ['condition', 'source', 'occurrence'], (a, R, st) => TA.valuewhen(st, !!a[0] && !isna(a[0]), a[1], a[2] ?? 0), { st: S });
const piv = (isHigh) => (a, R, st) => {
  let v, l, r;
  if (a[2] === undefined) { v = isHigh ? R.B.h : R.B.l; l = a[0]; r = a[1]; } else { v = num(a[0]); l = a[1]; r = a[2]; }
  return TA.pivot(st, v, l, r, isHigh);
};
def('ta.pivothigh', ['source', 'leftbars', 'rightbars'], piv(true), { st: S });
def('ta.pivotlow', ['source', 'leftbars', 'rightbars'], piv(false), { st: S });
def('ta.tr', ['handle_na'], (a, R) => TA.trueRange(R.bars, R.bi, !!a[0]));
def('ta.atr', ['length'], (a, R, st) => TA.rma(st, TA.trueRange(R.bars, R.bi, true), a[0]), { st: S });
def('ta.rsi', ['source', 'length'], (a, R, st) => TA.rsi(st, num(a[0]), a[1]), { st: S });
def('ta.macd', ['source', 'fastlen', 'slowlen', 'siglen'], (a, R, st) => {
  const v = num(a[0]);
  const m = TA.ema(st.f ??= {}, v, a[1]) - TA.ema(st.s ??= {}, v, a[2]);
  const sg = TA.ema(st.g ??= {}, m, a[3]);
  return [m, sg, m - sg];
}, { st: S });
def('ta.stoch', ['source', 'high', 'low', 'length'], (a, R, st) => {
  const hh = TA.extreme(st.h ??= {}, num(a[1]), a[3], true)[0], ll = TA.extreme(st.l ??= {}, num(a[2]), a[3], false)[0];
  return hh === ll ? NaN : (100 * (num(a[0]) - ll)) / (hh - ll);
}, { st: S });
def('ta.cci', ['source', 'length'], (a, R, st) => {
  const v = num(a[0]);
  const ma = TA.sma(st.m ??= {}, v, a[1]), d = TA.dev(st.d ??= {}, v, a[1]);
  return d === 0 ? 0 : (v - ma) / (0.015 * d);
}, { st: S });
def('ta.mfi', ['series', 'length'], (a, R, st) => {
  const v = num(a[0]);
  const ch = TA.change(st.c ??= {}, v, 1);
  const up = TA.sum(st.u ??= {}, R.B.v * (ch <= 0 ? 0 : v), a[1]);
  const dn = TA.sum(st.d ??= {}, R.B.v * (ch >= 0 ? 0 : v), a[1]);
  if (isna(ch) && R.bi === 0) return NaN;
  return dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
}, { st: S });
def('ta.bb', ['series', 'length', 'mult'], (a, R, st) => {
  const v = num(a[0]);
  const m = TA.sma(st.m ??= {}, v, a[1]), d = a[2] * TA.stdev(st.d ??= {}, v, a[1]);
  return [m, m + d, m - d];
}, { st: S });
def('ta.bbw', ['series', 'length', 'mult'], (a, R, st) => {
  const v = num(a[0]);
  const m = TA.sma(st.m ??= {}, v, a[1]), d = a[2] * TA.stdev(st.d ??= {}, v, a[1]);
  return ((m + d - (m - d)) / m) * 100;
}, { st: S });
const kc = (a, R, st) => {
  const v = num(a[0]);
  const m = TA.ema(st.m ??= {}, v, a[1]);
  const rng = a[3] === false ? R.B.h - R.B.l : TA.trueRange(R.bars, R.bi, true);
  const r = TA.ema(st.r ??= {}, rng, a[1]);
  return [m, m + r * a[2], m - r * a[2]];
};
def('ta.kc', ['series', 'length', 'mult', 'useTrueRange'], kc, { st: S });
def('ta.kcw', ['series', 'length', 'mult', 'useTrueRange'], (a, R, st) => { const [m, u, l] = kc(a, R, st); return (u - l) / m; }, { st: S });
def('ta.wpr', ['length'], (a, R, st) => {
  const hh = TA.extreme(st.h ??= {}, R.B.h, a[0], true)[0], ll = TA.extreme(st.l ??= {}, R.B.l, a[0], false)[0];
  return hh === ll ? NaN : (100 * (R.B.c - hh)) / (hh - ll);
}, { st: S });
def('ta.cmo', ['series', 'length'], (a, R, st) => {
  const m = TA.change(st.c ??= {}, num(a[0]), 1);
  const s1 = TA.sum(st.u ??= {}, m >= 0 ? m : 0, a[1]), s2 = TA.sum(st.d ??= {}, m >= 0 ? 0 : -m, a[1]);
  return (100 * (s1 - s2)) / (s1 + s2);
}, { st: S });
def('ta.tsi', ['source', 'short_length', 'long_length'], (a, R, st) => {
  const pc = TA.change(st.c ??= {}, num(a[0]), 1);
  const ds = TA.ema(st.b ??= {}, TA.ema(st.a ??= {}, pc, a[2]), a[1]);
  const da = TA.ema(st.e ??= {}, TA.ema(st.d ??= {}, Math.abs(pc), a[2]), a[1]);
  return ds / da;
}, { st: S });
def('ta.cog', ['source', 'length'], (a, R, st) => TA.cog(st, num(a[0]), a[1]), { st: S });
def('ta.correlation', ['source1', 'source2', 'length'], (a, R, st) => TA.correlation(st, num(a[0]), num(a[1]), a[2]), { st: S });
def('ta.sar', ['start', 'inc', 'max'], (a, R, st) => TA.sar(st, R, a[0], a[1], a[2]), { st: S });
def('ta.supertrend', ['factor', 'atrPeriod'], (a, R, st) => TA.supertrend(st, R, a[0], a[1]), { st: S });
def('ta.dmi', ['diLength', 'adxSmoothing'], (a, R, st) => TA.dmi(st, R, a[0], a[1]), { st: S });
def('ta.vwap', ['source', 'anchor', 'stdev_mult'], (a, R, st) => {
  const r = vwapStep(st, R, a[0] === undefined ? (R.B.h + R.B.l + R.B.c) / 3 : num(a[0]), a[1], a[2]);
  return a[2] === undefined ? r[0] : r;
}, { st: S });
def('ta.obv', [], (a, R, st) => VARS.get('ta.obv').get(R, st), { st: S });
def('ta.mode', ['source', 'length'], (a, R, st) => {
  const b = (st.b ??= []); b.push(num(a[0]));
  if (b.length < a[1]) return NaN;
  const cnt = new Map(); let best = NaN, bc = 0;
  for (let k = b.length - a[1]; k < b.length; k++) { const c = (cnt.get(b[k]) ?? 0) + 1; cnt.set(b[k], c); if (c > bc || (c === bc && b[k] < best)) { bc = c; best = b[k]; } }
  return best;
}, { st: S });

// ---------- str ----------
function fmtPattern(x, pat) {
  if (isna(x)) return 'NaN';
  let pct = false;
  if (pat.endsWith('%')) { pct = true; x *= 100; pat = pat.slice(0, -1); }
  const [ip, dp = ''] = pat.split('.');
  const minD = (dp.match(/0/g) ?? []).length, maxD = dp.length;
  const group = ip.includes(',');
  let s = x.toLocaleString('en-US', { minimumFractionDigits: minD, maximumFractionDigits: maxD, useGrouping: group });
  if (!group) s = s.replace(/,/g, '');
  return s + (pct ? '%' : '');
}
function compact(x) {
  const a = Math.abs(x);
  const f = (v, u) => `${+v.toFixed(3)}${u}`;
  if (a >= 1e9) return f(x / 1e9, 'B');
  if (a >= 1e6) return f(x / 1e6, 'M');
  if (a >= 1e3) return f(x / 1e3, 'K');
  return f(x, '');
}
export function toStr(x, format, R) {
  if (x === null || x === undefined) return 'NaN';
  if (typeof x === 'boolean') return x ? 'true' : 'false';
  if (typeof x === 'string') return x;
  if (typeof x === 'object') return x._enumTitle ?? (Array.isArray(x) ? `[${x.map((v) => toStr(v, undefined, R)).join(', ')}]` : '[object]');
  if (Number.isNaN(x)) return 'NaN';
  if (format === undefined || format === null || format === 'inherit' || format === 'price') {
    if (Number.isInteger(x)) return String(x);
    const r = Math.round(x * 1e10) / 1e10;
    return String(r);
  }
  if (format === 'mintick') {
    const d = Math.max(0, Math.round(-Math.log10(R?.mintick ?? 0.01)));
    return (Math.round(x / (R?.mintick ?? 0.01)) * (R?.mintick ?? 0.01)).toFixed(d);
  }
  if (format === 'percent') return `${x.toFixed(2)}%`;
  if (format === 'volume') return compact(x);
  return fmtPattern(x, String(format));
}
def('str.tostring', ['value', 'format'], (a, R) => toStr(a[0], a[1], R));
def('tostring', ['value', 'format'], (a, R) => toStr(a[0], a[1], R));
def('str.tonumber', ['string'], (a) => { const v = parseFloat(a[0]); return Number.isNaN(v) ? NaN : v; });
def('str.format', [], (a, R) => {
  const f = String(a[0]);
  return f.replace(/\{(\d+)(?:,\s*(number|date|time)(?:,\s*([^}]*))?)?\}/g, (m, i, kind, pat) => {
    const v = a[Number(i) + 1];
    if (kind === 'number') {
      if (!pat) return toStr(typeof v === 'number' ? +v.toFixed(3) : v, undefined, R);
      if (pat === 'integer') return String(Math.round(v));
      if (pat === 'percent') return `${Math.round(v * 100)}%`;
      if (pat === 'currency') return `$${Number(v).toFixed(2)}`;
      return fmtPattern(v, pat.trim());
    }
    if (kind === 'date' || kind === 'time') return new Date(v).toISOString().slice(0, kind === 'date' ? 10 : 19).replace('T', ' ');
    return toStr(v, undefined, R);
  }).replace(/'([^']*)'/g, '$1');
}, { variadic: true });
def('str.format_time', ['time', 'format', 'timezone'], (a, R) => {
  const ms = a[0];
  if (isna(ms)) return null;
  const d = new Date(ms + tzOffset(ms, a[2] ?? R.tz) * 60e3);
  const p2 = (n) => String(n).padStart(2, '0');
  const fmt = a[1] ?? "yyyy-MM-dd'T'HH:mm:ssZ";
  return fmt.replace(/yyyy|yy|MM|dd|HH|hh|mm|ss|Z|a/g, (t) => ({
    yyyy: d.getUTCFullYear(), yy: String(d.getUTCFullYear()).slice(2), MM: p2(d.getUTCMonth() + 1), dd: p2(d.getUTCDate()),
    HH: p2(d.getUTCHours()), hh: p2(d.getUTCHours() % 12 || 12), mm: p2(d.getUTCMinutes()), ss: p2(d.getUTCSeconds()), Z: '', a: d.getUTCHours() < 12 ? 'AM' : 'PM',
  })[t]).replace(/'/g, '');
});
def('str.length', ['string'], (a) => (isna(a[0]) ? NaN : String(a[0]).length));
def('str.contains', ['source', 'str'], (a) => String(a[0] ?? '').includes(a[1]));
def('str.startswith', ['source', 'str'], (a) => String(a[0] ?? '').startsWith(a[1]));
def('str.endswith', ['source', 'str'], (a) => String(a[0] ?? '').endsWith(a[1]));
def('str.pos', ['source', 'str'], (a) => { const i = String(a[0] ?? '').indexOf(a[1]); return i < 0 ? NaN : i; });
def('str.lower', ['source'], (a) => String(a[0] ?? '').toLowerCase());
def('str.upper', ['source'], (a) => String(a[0] ?? '').toUpperCase());
def('str.trim', ['source'], (a) => String(a[0] ?? '').trim());
def('str.substring', ['source', 'begin_pos', 'end_pos'], (a) => String(a[0] ?? '').substring(a[1], a[2] === undefined ? undefined : a[2]));
def('str.replace_all', ['source', 'target', 'replacement'], (a) => String(a[0] ?? '').split(a[1]).join(a[2]));
def('str.replace', ['source', 'target', 'replacement', 'occurrence'], (a) => {
  const s = String(a[0] ?? ''), parts = s.split(a[1]), k = a[3] ?? 0;
  if (parts.length <= k + 1) return s;
  return parts.slice(0, k + 1).join(a[1]) + a[2] + parts.slice(k + 1).join(a[1]);
});
def('str.split', ['string', 'separator'], (a) => String(a[0] ?? '').split(a[1]));
def('str.repeat', ['source', 'repeat', 'separator'], (a) => Array(Math.max(0, a[1] | 0)).fill(a[0]).join(a[2] ?? ''));
def('str.match', ['source', 'regex'], (a) => { try { return String(a[0]).match(new RegExp(a[1]))?.[0] ?? ''; } catch { return ''; } });

// ---------- color ----------
def('color.new', ['color', 'transp'], (a) => withTransp(a[0], a[1]));
def('color.rgb', ['red', 'green', 'blue', 'transp'], (a) => rgb(a[0], a[1], a[2], a[3] ?? 0));
def('color.r', ['color'], (a) => parseColor(a[0])?.[0] ?? NaN);
def('color.g', ['color'], (a) => parseColor(a[0])?.[1] ?? NaN);
def('color.b', ['color'], (a) => parseColor(a[0])?.[2] ?? NaN);
def('color.t', ['color'], (a) => { const p = parseColor(a[0]); return p ? Math.round((1 - p[3]) * 100) : NaN; });
def('color.from_gradient', ['value', 'bottom_value', 'top_value', 'bottom_color', 'top_color'], (a) => gradient(a[0], a[1], a[2], a[3], a[4]));

// ---------- array ----------
const arr = (R, a) => { if (!Array.isArray(a)) fail(R, 'el array es na'); return a; };
const idx = (R, A, i) => {
  i = Math.trunc(i);
  if (i < 0) i += A.length;
  if (!(i >= 0 && i < A.length)) fail(R, `índice ${i} fuera de rango del array (tamaño ${A.length})`);
  return i;
};
const ARR_NEW = (fill) => (a) => { const n = Math.max(0, Math.trunc(nz(a[0], 0))); return new Array(n).fill(a[1] === undefined ? fill : a[1]); };
def('array.new', ['size', 'initial_value'], ARR_NEW(NaN));
for (const t of ['float', 'int']) def(`array.new_${t}`, ['size', 'initial_value'], ARR_NEW(NaN));
def('array.new_bool', ['size', 'initial_value'], ARR_NEW(false));
for (const t of ['string', 'color', 'line', 'label', 'box', 'table', 'linefill']) def(`array.new_${t}`, ['size', 'initial_value'], ARR_NEW(null));
def('array.from', [], (a) => [...a], { variadic: true });
def('array.copy', ['id'], (a, R) => [...arr(R, a[0])]);
def('array.size', ['id'], (a, R) => arr(R, a[0]).length);
def('array.get', ['id', 'index'], (a, R) => { const A = arr(R, a[0]); return A[idx(R, A, a[1])]; });
def('array.set', ['id', 'index', 'value'], (a, R) => { const A = arr(R, a[0]); A[idx(R, A, a[1])] = a[2]; return NaN; });
def('array.push', ['id', 'value'], (a, R) => { arr(R, a[0]).push(a[1]); return NaN; });
def('array.unshift', ['id', 'value'], (a, R) => { arr(R, a[0]).unshift(a[1]); return NaN; });
def('array.pop', ['id'], (a, R) => { const A = arr(R, a[0]); if (!A.length) fail(R, 'array.pop sobre un array vacío'); return A.pop(); });
def('array.shift', ['id'], (a, R) => { const A = arr(R, a[0]); if (!A.length) fail(R, 'array.shift sobre un array vacío'); return A.shift(); });
def('array.insert', ['id', 'index', 'value'], (a, R) => { const A = arr(R, a[0]); let i = Math.trunc(a[1]); if (i < 0) i += A.length; A.splice(i, 0, a[2]); return NaN; });
def('array.remove', ['id', 'index'], (a, R) => { const A = arr(R, a[0]); return A.splice(idx(R, A, a[1]), 1)[0]; });
def('array.clear', ['id'], (a, R) => { arr(R, a[0]).length = 0; return NaN; });
def('array.first', ['id'], (a, R) => { const A = arr(R, a[0]); if (!A.length) fail(R, 'array.first sobre un array vacío'); return A[0]; });
def('array.last', ['id'], (a, R) => { const A = arr(R, a[0]); if (!A.length) fail(R, 'array.last sobre un array vacío'); return A[A.length - 1]; });
def('array.includes', ['id', 'value'], (a, R) => arr(R, a[0]).includes(a[1]));
def('array.indexof', ['id', 'value'], (a, R) => arr(R, a[0]).indexOf(a[1]));
def('array.lastindexof', ['id', 'value'], (a, R) => arr(R, a[0]).lastIndexOf(a[1]));
const nums = (R, A) => arr(R, A).filter((x) => !isna(x));
def('array.sum', ['id'], (a, R) => nums(R, a[0]).reduce((x, y) => x + y, 0));
def('array.avg', ['id'], (a, R) => { const v = nums(R, a[0]); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : NaN; });
def('array.min', ['id', 'nth'], (a, R) => { const v = nums(R, a[0]).sort((x, y) => x - y); return v[a[1] ?? 0] ?? NaN; });
def('array.max', ['id', 'nth'], (a, R) => { const v = nums(R, a[0]).sort((x, y) => y - x); return v[a[1] ?? 0] ?? NaN; });
def('array.range', ['id'], (a, R) => { const v = nums(R, a[0]); return v.length ? Math.max(...v) - Math.min(...v) : NaN; });
def('array.median', ['id'], (a, R) => { const v = nums(R, a[0]).sort((x, y) => x - y); if (!v.length) return NaN; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; });
def('array.mode', ['id'], (a, R) => { const c = new Map(); let best = NaN, bc = 0; for (const x of nums(R, a[0])) { const k = (c.get(x) ?? 0) + 1; c.set(x, k); if (k > bc || (k === bc && x < best)) { bc = k; best = x; } } return best; });
const variance = (v, biased = true) => { if (!v.length) return NaN; const m = v.reduce((x, y) => x + y, 0) / v.length; return v.reduce((s, x) => s + (x - m) ** 2, 0) / (biased ? v.length : v.length - 1); };
def('array.variance', ['id', 'biased'], (a, R) => variance(nums(R, a[0]), a[1] ?? true));
def('array.stdev', ['id', 'biased'], (a, R) => Math.sqrt(variance(nums(R, a[0]), a[1] ?? true)));
def('array.covariance', ['id1', 'id2', 'biased'], (a, R) => {
  const A = arr(R, a[0]), B = arr(R, a[1]); const n = Math.min(A.length, B.length); if (!n) return NaN;
  const ma = A.slice(0, n).reduce((x, y) => x + y, 0) / n, mb = B.slice(0, n).reduce((x, y) => x + y, 0) / n;
  let s = 0; for (let i = 0; i < n; i++) s += (A[i] - ma) * (B[i] - mb); return s / ((a[2] ?? true) ? n : n - 1);
});
def('array.sort', ['id', 'order'], (a, R) => { const A = arr(R, a[0]); const d = a[1] === 'descending' ? -1 : 1; A.sort((x, y) => (typeof x === 'string' ? x.localeCompare(y) : x - y) * d); return NaN; });
def('array.sort_indices', ['id', 'order'], (a, R) => { const A = arr(R, a[0]); const d = a[1] === 'descending' ? -1 : 1; return A.map((_, i) => i).sort((i, j) => (A[i] - A[j]) * d); });
def('array.reverse', ['id'], (a, R) => { arr(R, a[0]).reverse(); return NaN; });
def('array.slice', ['id', 'index_from', 'index_to'], (a, R) => arr(R, a[0]).slice(a[1], a[2]));
def('array.concat', ['id1', 'id2'], (a, R) => { const A = arr(R, a[0]); A.push(...arr(R, a[1])); return A; });
def('array.fill', ['id', 'value', 'index_from', 'index_to'], (a, R) => { arr(R, a[0]).fill(a[1], a[2] ?? 0, a[3]); return NaN; });
def('array.join', ['id', 'separator'], (a, R) => arr(R, a[0]).map((x) => toStr(x, undefined, R)).join(a[1] ?? ''));
def('array.abs', ['id'], (a, R) => arr(R, a[0]).map(Math.abs));
def('array.every', ['id'], (a, R) => arr(R, a[0]).every((x) => !!x));
def('array.some', ['id'], (a, R) => arr(R, a[0]).some((x) => !!x));
def('array.binary_search', ['id', 'val'], (a, R) => { const A = arr(R, a[0]); let lo = 0, hi = A.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (A[m] === a[1]) return m; if (A[m] < a[1]) lo = m + 1; else hi = m - 1; } return -1; });
def('array.binary_search_leftmost', ['id', 'val'], (a, R) => { const A = arr(R, a[0]); let lo = 0, hi = A.length; while (lo < hi) { const m = (lo + hi) >> 1; if (A[m] < a[1]) lo = m + 1; else hi = m; } return A[lo] === a[1] ? lo : lo - 1; });
def('array.binary_search_rightmost', ['id', 'val'], (a, R) => { const A = arr(R, a[0]); let lo = 0, hi = A.length; while (lo < hi) { const m = (lo + hi) >> 1; if (A[m] <= a[1]) lo = m + 1; else hi = m; } return A[lo - 1] === a[1] ? lo - 1 : lo; });
def('array.percentrank', ['id', 'index'], (a, R) => { const A = arr(R, a[0]); const v = A[idx(R, A, a[1])]; return (A.filter((x) => x <= v).length - 1) / (A.length - 1) * 100; });
def('array.percentile_linear_interpolation', ['id', 'percentage'], (a, R) => { const v = nums(R, a[0]).sort((x, y) => x - y); if (!v.length) return NaN; const r = (a[1] / 100) * (v.length - 1); const lo = Math.floor(r), hi = Math.ceil(r); return v[lo] + (v[hi] - v[lo]) * (r - lo); });
def('array.percentile_nearest_rank', ['id', 'percentage'], (a, R) => { const v = nums(R, a[0]).sort((x, y) => x - y); if (!v.length) return NaN; return v[Math.max(0, Math.ceil((a[1] / 100) * v.length) - 1)]; });
def('array.standardize', ['id'], (a, R) => { const v = arr(R, a[0]); const m = v.reduce((x, y) => x + y, 0) / v.length; const sd = Math.sqrt(variance(v)); return v.map((x) => (x - m) / sd); });

// ---------- map ----------
const mp = (R, m) => { if (!(m instanceof Map)) fail(R, 'el map es na'); return m; };
def('map.new', [], () => new Map());
def('map.put', ['id', 'key', 'value'], (a, R) => { const M = mp(R, a[0]); const old = M.get(a[1]); M.set(a[1], a[2]); return old ?? NaN; });
def('map.get', ['id', 'key'], (a, R) => { const v = mp(R, a[0]).get(a[1]); return v === undefined ? NaN : v; });
def('map.contains', ['id', 'key'], (a, R) => mp(R, a[0]).has(a[1]));
def('map.remove', ['id', 'key'], (a, R) => { const M = mp(R, a[0]); const v = M.get(a[1]); M.delete(a[1]); return v ?? NaN; });
def('map.keys', ['id'], (a, R) => [...mp(R, a[0]).keys()]);
def('map.values', ['id'], (a, R) => [...mp(R, a[0]).values()]);
def('map.size', ['id'], (a, R) => mp(R, a[0]).size);
def('map.clear', ['id'], (a, R) => { mp(R, a[0]).clear(); return NaN; });
def('map.copy', ['id'], (a, R) => new Map(mp(R, a[0])));
def('map.put_all', ['id', 'id2'], (a, R) => { for (const [k, v] of mp(R, a[1])) mp(R, a[0]).set(k, v); return NaN; });

// ---------- dibujos ----------
export class Pool {
  constructor(max) { this.max = max; this.items = []; this.live = 0; this.head = 0; }
  add(o) {
    o.alive = true;
    this.items.push(o);
    this.live++;
    while (this.live > this.max && this.head < this.items.length) {
      const old = this.items[this.head++];
      if (old.alive) { old.alive = false; this.live--; }
    }
    if (this.head > 4096 && this.head > this.items.length / 2) { this.items = this.items.slice(this.head); this.head = 0; }
    return o;
  }
  del(o) { if (o && o.alive) { o.alive = false; this.live--; } }
  list() { const out = []; for (let i = this.head; i < this.items.length; i++) if (this.items[i].alive) out.push(this.items[i]); return out; }
}
const track = (R, kind, o) => { if (R.mode === 'main') R.pools[kind].add(o); return o; };
const isPoint = (x) => x && typeof x === 'object' && x._k === 'point';
const ptX = (p, xloc) => (xloc === 'bar_time' ? (isna(p.time) ? NaN : p.time) : isna(p.index) ? NaN : p.index);
const optColor = (c, d) => (c === undefined ? d : c);

def('chart.point.new', ['time', 'index', 'price'], (a) => ({ _k: 'point', time: a[0], index: a[1], price: a[2] }));
def('chart.point.from_index', ['index', 'price'], (a) => ({ _k: 'point', time: NaN, index: a[0], price: a[1] }));
def('chart.point.from_time', ['time', 'price'], (a) => ({ _k: 'point', time: a[0], index: NaN, price: a[1] }));
def('chart.point.now', ['price'], (a, R) => ({ _k: 'point', time: R.B.t, index: R.bi, price: a[0] ?? R.B.c }));
def('chart.point.copy', ['id'], (a) => (a[0] ? { ...a[0] } : null));

const LINE_P = ['x1', 'y1', 'x2', 'y2', 'xloc', 'extend', 'color', 'style', 'width', 'force_overlay'];
def('line.new', LINE_P, (a, R) => {
  let o;
  if (isPoint(a[0])) {
    const xloc = a[2] ?? 'bar_index';
    o = { x1: ptX(a[0], xloc), y1: a[0].price, x2: ptX(a[1], xloc), y2: a[1].price, xloc, extend: a[3] ?? 'none', color: optColor(a[4], norm('#2962FF')), style: a[5] ?? 'style_solid', width: a[6] ?? 1 };
  } else {
    o = { x1: a[0], y1: a[1], x2: a[2], y2: a[3], xloc: a[4] ?? 'bar_index', extend: a[5] ?? 'none', color: optColor(a[6], norm('#2962FF')), style: a[7] ?? 'style_solid', width: a[8] ?? 1 };
  }
  o._k = 'line';
  return track(R, 'line', o);
}, { named: { first_point: 0, second_point: 1 } });
const L = (R, o) => (o && o._k === 'line' ? o : null);
const setter = (kind, fields) => (a, R) => { const o = a[0]; if (!o) return NaN; fields(o, a, R); return NaN; };
def('line.set_x1', ['id', 'x'], setter('line', (o, a) => { o.x1 = a[1]; }));
def('line.set_x2', ['id', 'x'], setter('line', (o, a) => { o.x2 = a[1]; }));
def('line.set_y1', ['id', 'y'], setter('line', (o, a) => { o.y1 = a[1]; }));
def('line.set_y2', ['id', 'y'], setter('line', (o, a) => { o.y2 = a[1]; }));
def('line.set_xy1', ['id', 'x', 'y'], setter('line', (o, a) => { o.x1 = a[1]; o.y1 = a[2]; }));
def('line.set_xy2', ['id', 'x', 'y'], setter('line', (o, a) => { o.x2 = a[1]; o.y2 = a[2]; }));
def('line.set_first_point', ['id', 'point'], setter('line', (o, a) => { o.x1 = ptX(a[1], o.xloc); o.y1 = a[1].price; }));
def('line.set_second_point', ['id', 'point'], setter('line', (o, a) => { o.x2 = ptX(a[1], o.xloc); o.y2 = a[1].price; }));
def('line.set_xloc', ['id', 'x1', 'x2', 'xloc'], setter('line', (o, a) => { o.x1 = a[1]; o.x2 = a[2]; o.xloc = a[3]; }));
def('line.set_color', ['id', 'color'], setter('line', (o, a) => { o.color = a[1]; }));
def('line.set_width', ['id', 'width'], setter('line', (o, a) => { o.width = a[1]; }));
def('line.set_style', ['id', 'style'], setter('line', (o, a) => { o.style = a[1]; }));
def('line.set_extend', ['id', 'extend'], setter('line', (o, a) => { o.extend = a[1]; }));
def('line.get_x1', ['id'], (a) => a[0]?.x1 ?? NaN);
def('line.get_x2', ['id'], (a) => a[0]?.x2 ?? NaN);
def('line.get_y1', ['id'], (a) => a[0]?.y1 ?? NaN);
def('line.get_y2', ['id'], (a) => a[0]?.y2 ?? NaN);
def('line.get_price', ['id', 'x'], (a) => { const o = a[0]; if (!o) return NaN; return o.x2 === o.x1 ? o.y1 : o.y1 + ((o.y2 - o.y1) * (a[1] - o.x1)) / (o.x2 - o.x1); });
def('line.delete', ['id'], (a, R) => { if (a[0]) R.pools.line.del(a[0]); return NaN; });
def('line.copy', ['id'], (a, R) => (a[0] ? track(R, 'line', { ...a[0] }) : null));
def('line.all', [], (a, R) => R.pools.line.list());

const LABEL_P = ['x', 'y', 'text', 'xloc', 'yloc', 'color', 'style', 'textcolor', 'size', 'textalign', 'tooltip', 'text_font_family', 'force_overlay', 'text_formatting'];
def('label.new', LABEL_P, (a, R) => {
  let o;
  if (isPoint(a[0])) {
    const xloc = a[2] ?? 'bar_index';
    o = { x: ptX(a[0], xloc), y: a[0].price, text: a[1] ?? '', xloc, yloc: a[3] ?? 'price', color: optColor(a[4], norm('#2962FF')), style: a[5] ?? 'style_label_down', textcolor: optColor(a[6], norm('#000000')), size: a[7] ?? 'normal', textalign: a[8] ?? 'align_center', tooltip: a[9] };
  } else {
    o = { x: a[0], y: a[1], text: a[2] ?? '', xloc: a[3] ?? 'bar_index', yloc: a[4] ?? 'price', color: optColor(a[5], norm('#2962FF')), style: a[6] ?? 'style_label_down', textcolor: optColor(a[7], norm('#000000')), size: a[8] ?? 'normal', textalign: a[9] ?? 'align_center', tooltip: a[10] };
  }
  o._k = 'label';
  return track(R, 'label', o);
}, { named: { point: 0 } });
def('label.set_x', ['id', 'x'], setter('label', (o, a) => { o.x = a[1]; }));
def('label.set_y', ['id', 'y'], setter('label', (o, a) => { o.y = a[1]; }));
def('label.set_xy', ['id', 'x', 'y'], setter('label', (o, a) => { o.x = a[1]; o.y = a[2]; }));
def('label.set_point', ['id', 'point'], setter('label', (o, a) => { o.x = ptX(a[1], o.xloc); o.y = a[1].price; }));
def('label.set_xloc', ['id', 'x', 'xloc'], setter('label', (o, a) => { o.x = a[1]; o.xloc = a[2]; }));
def('label.set_yloc', ['id', 'yloc'], setter('label', (o, a) => { o.yloc = a[1]; }));
def('label.set_text', ['id', 'text'], setter('label', (o, a) => { o.text = a[1]; }));
def('label.set_color', ['id', 'color'], setter('label', (o, a) => { o.color = a[1]; }));
def('label.set_textcolor', ['id', 'textcolor'], setter('label', (o, a) => { o.textcolor = a[1]; }));
def('label.set_style', ['id', 'style'], setter('label', (o, a) => { o.style = a[1]; }));
def('label.set_size', ['id', 'size'], setter('label', (o, a) => { o.size = a[1]; }));
def('label.set_textalign', ['id', 'textalign'], setter('label', (o, a) => { o.textalign = a[1]; }));
def('label.set_tooltip', ['id', 'tooltip'], setter('label', (o, a) => { o.tooltip = a[1]; }));
def('label.set_text_font_family', ['id', 'text_font_family'], () => NaN);
def('label.get_x', ['id'], (a) => a[0]?.x ?? NaN);
def('label.get_y', ['id'], (a) => a[0]?.y ?? NaN);
def('label.get_text', ['id'], (a) => a[0]?.text ?? null);
def('label.delete', ['id'], (a, R) => { if (a[0]) R.pools.label.del(a[0]); return NaN; });
def('label.copy', ['id'], (a, R) => (a[0] ? track(R, 'label', { ...a[0] }) : null));
def('label.all', [], (a, R) => R.pools.label.list());

const BOX_P = ['left', 'top', 'right', 'bottom', 'border_color', 'border_width', 'border_style', 'extend', 'xloc', 'bgcolor', 'text', 'text_size', 'text_color', 'text_halign', 'text_valign', 'text_wrap', 'text_font_family', 'force_overlay', 'text_formatting'];
def('box.new', BOX_P, (a, R) => {
  let o;
  if (isPoint(a[0])) {
    const xloc = a[6] ?? 'bar_index';
    o = { left: ptX(a[0], xloc), top: a[0].price, right: ptX(a[1], xloc), bottom: a[1].price, border_color: optColor(a[2], norm('#2962FF')), border_width: a[3] ?? 1, border_style: a[4] ?? 'style_solid', extend: a[5] ?? 'none', xloc, bgcolor: optColor(a[7], norm('#2962FF33')), text: a[8] ?? '', text_size: a[9] ?? 'auto', text_color: optColor(a[10], norm('#000000')), text_halign: a[11] ?? 'align_center', text_valign: a[12] ?? 'align_center' };
  } else {
    o = { left: a[0], top: a[1], right: a[2], bottom: a[3], border_color: optColor(a[4], norm('#2962FF')), border_width: a[5] ?? 1, border_style: a[6] ?? 'style_solid', extend: a[7] ?? 'none', xloc: a[8] ?? 'bar_index', bgcolor: optColor(a[9], norm('#2962FF33')), text: a[10] ?? '', text_size: a[11] ?? 'auto', text_color: optColor(a[12], norm('#000000')), text_halign: a[13] ?? 'align_center', text_valign: a[14] ?? 'align_center' };
  }
  o._k = 'box';
  return track(R, 'box', o);
}, { named: { top_left: 0, bottom_right: 1 } });
const boxSet = { left: 'left', right: 'right', top: 'top', bottom: 'bottom', border_color: 'border_color', border_width: 'border_width', border_style: 'border_style',
  bgcolor: 'bgcolor', extend: 'extend', text: 'text', text_color: 'text_color', text_size: 'text_size', text_halign: 'text_halign', text_valign: 'text_valign' };
for (const [k, f] of Object.entries(boxSet)) def(`box.set_${k}`, ['id', k], setter('box', (o, a) => { o[f] = a[1]; }));
def('box.set_lefttop', ['id', 'left', 'top'], setter('box', (o, a) => { o.left = a[1]; o.top = a[2]; }));
def('box.set_rightbottom', ['id', 'right', 'bottom'], setter('box', (o, a) => { o.right = a[1]; o.bottom = a[2]; }));
def('box.set_top_left_point', ['id', 'point'], setter('box', (o, a) => { o.left = ptX(a[1], o.xloc); o.top = a[1].price; }));
def('box.set_bottom_right_point', ['id', 'point'], setter('box', (o, a) => { o.right = ptX(a[1], o.xloc); o.bottom = a[1].price; }));
def('box.set_xloc', ['id', 'left', 'right', 'xloc'], setter('box', (o, a) => { o.left = a[1]; o.right = a[2]; o.xloc = a[3]; }));
def('box.set_text_wrap', ['id', 'text_wrap'], () => NaN);
def('box.set_text_font_family', ['id', 'text_font_family'], () => NaN);
for (const k of ['left', 'right', 'top', 'bottom']) def(`box.get_${k}`, ['id'], (a) => a[0]?.[k] ?? NaN);
def('box.delete', ['id'], (a, R) => { if (a[0]) R.pools.box.del(a[0]); return NaN; });
def('box.copy', ['id'], (a, R) => (a[0] ? track(R, 'box', { ...a[0] }) : null));
def('box.all', [], (a, R) => R.pools.box.list());

def('linefill.new', ['line1', 'line2', 'color'], (a, R) => track(R, 'linefill', { _k: 'linefill', l1: a[0], l2: a[1], color: a[2] }));
def('linefill.set_color', ['id', 'color'], setter('linefill', (o, a) => { o.color = a[1]; }));
def('linefill.get_line1', ['id'], (a) => a[0]?.l1 ?? null);
def('linefill.get_line2', ['id'], (a) => a[0]?.l2 ?? null);
def('linefill.delete', ['id'], (a, R) => { if (a[0]) R.pools.linefill.del(a[0]); return NaN; });
def('linefill.all', [], (a, R) => R.pools.linefill.list());

def('polyline.new', ['points', 'curved', 'closed', 'xloc', 'line_color', 'fill_color', 'line_style', 'line_width', 'force_overlay'], (a, R) => track(R, 'polyline', {
  _k: 'polyline', points: [...(a[0] ?? [])], closed: !!a[2], xloc: a[3] ?? 'bar_index', color: optColor(a[4], norm('#2962FF')), fill: a[5] ?? null, style: a[6] ?? 'style_solid', width: a[7] ?? 1,
}));
def('polyline.delete', ['id'], (a, R) => { if (a[0]) R.pools.polyline.del(a[0]); return NaN; });
def('polyline.all', [], (a, R) => R.pools.polyline.list());

def('table.new', ['position', 'columns', 'rows', 'bgcolor', 'frame_color', 'frame_width', 'border_color', 'border_width', 'force_overlay'], (a, R) => {
  const o = { _k: 'table', position: a[0], columns: a[1], rows: a[2], bgcolor: a[3] ?? null, frame_color: a[4] ?? null, frame_width: a[5] ?? 0, border_color: a[6] ?? null, border_width: a[7] ?? 0, cells: [] };
  if (R.mode === 'main') R.pools.table.add(o);
  return o;
});
const cell = (o, c, r) => { const row = (o.cells[r] ??= []); return (row[c] ??= { text: '', bg: null, color: norm('#000000'), size: 'auto' }); };
def('table.cell', ['table_id', 'column', 'row', 'text', 'width', 'height', 'text_color', 'text_halign', 'text_valign', 'text_size', 'bgcolor', 'tooltip', 'text_font_family', 'text_formatting'], (a, R) => {
  const o = a[0];
  if (!o || R.mode !== 'main') return NaN;
  const c = cell(o, a[1], a[2]);
  c.text = a[3] ?? '';
  if (a[6] !== undefined) c.color = a[6];
  if (a[9] !== undefined) c.size = a[9];
  if (a[10] !== undefined) c.bg = a[10];
  c.halign = a[7];
  return NaN;
});
const cellSet = (f) => (a, R) => { if (a[0] && R.mode === 'main') f(cell(a[0], a[1], a[2]), a[3]); return NaN; };
def('table.cell_set_text', ['table_id', 'column', 'row', 'text'], cellSet((c, v) => { c.text = v; }));
def('table.cell_set_bgcolor', ['table_id', 'column', 'row', 'bgcolor'], cellSet((c, v) => { c.bg = v; }));
def('table.cell_set_text_color', ['table_id', 'column', 'row', 'text_color'], cellSet((c, v) => { c.color = v; }));
def('table.cell_set_text_size', ['table_id', 'column', 'row', 'text_size'], cellSet((c, v) => { c.size = v; }));
for (const k of ['cell_set_width', 'cell_set_height', 'cell_set_text_halign', 'cell_set_text_valign', 'cell_set_tooltip', 'cell_set_text_font_family', 'cell_set_text_formatting', 'merge_cells',
  'set_frame_color', 'set_frame_width', 'set_border_color', 'set_border_width']) def(`table.${k}`, ['table_id'], () => NaN, { variadic: true });
def('table.set_position', ['table_id', 'position'], (a) => { if (a[0]) a[0].position = a[1]; return NaN; });
def('table.set_bgcolor', ['table_id', 'bgcolor'], (a) => { if (a[0]) a[0].bgcolor = a[1]; return NaN; });
def('table.clear', ['table_id', 'start_column', 'start_row', 'end_column', 'end_row'], (a) => {
  const o = a[0]; if (!o) return NaN;
  const c0 = a[1] ?? 0, r0 = a[2] ?? 0, c1 = a[3] ?? o.columns - 1, r1 = a[4] ?? o.rows - 1;
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (o.cells[r]) o.cells[r][c] = undefined;
  return NaN;
});
def('table.delete', ['table_id'], (a, R) => { if (a[0]) R.pools.table.del(a[0]); return NaN; });
def('table.all', [], (a, R) => R.pools.table.list());

// ---------- strategy (sin simulación de órdenes: no hacen nada) ----------
for (const k of ['entry', 'exit', 'close', 'close_all', 'order', 'cancel', 'cancel_all', 'risk.allow_entry_in', 'risk.max_drawdown', 'risk.max_position_size'])
  def(`strategy.${k}`, [], () => NaN, { variadic: true });

// ---------- ticker ----------
def('ticker.new', ['prefix', 'ticker', 'session', 'adjustment'], (a) => `${a[0]}:${a[1]}`);
def('ticker.modify', ['tickerid', 'session', 'adjustment'], (a) => a[0]);
def('ticker.standard', ['symbol'], (a, R) => a[0] ?? R.tickerid);
def('ticker.heikinashi', ['symbol'], (a) => a[0]);
def('ticker.inherit', ['from_tickerid', 'symbol'], (a) => a[1]);

/** Alias de Pine v4 y anteriores (funciones sin espacio de nombres). */
export const V4_ALIASES = new Map();
for (const k of ['sma', 'ema', 'rma', 'wma', 'vwma', 'swma', 'hma', 'alma', 'linreg', 'stdev', 'variance', 'dev', 'median', 'percentrank', 'highest', 'lowest',
  'highestbars', 'lowestbars', 'change', 'mom', 'roc', 'cross', 'crossover', 'crossunder', 'cum', 'rising', 'falling', 'barssince', 'valuewhen', 'pivothigh',
  'pivotlow', 'atr', 'rsi', 'macd', 'stoch', 'cci', 'mfi', 'supertrend', 'dmi', 'bb', 'bbw', 'kc', 'kcw', 'wpr', 'cmo', 'tsi', 'cog', 'sar', 'correlation',
  'percentile_linear_interpolation', 'percentile_nearest_rank', 'vwap', 'tr']) V4_ALIASES.set(k, `ta.${k}`);
for (const k of ['abs', 'acos', 'asin', 'atan', 'avg', 'ceil', 'cos', 'exp', 'floor', 'log', 'log10', 'max', 'min', 'pow', 'round', 'sign', 'sin', 'sqrt', 'tan', 'sum', 'todegrees', 'toradians'])
  V4_ALIASES.set(k, `math.${k}`);
V4_ALIASES.set('tonumber', 'str.tonumber');
V4_ALIASES.set('security', 'request.security');
V4_ALIASES.set('study', 'indicator');
V4_ALIASES.set('offset', '__offset');
/** Variables v4: tr, obv, vwap, accdist… */
export const V4_VARS = new Map([['tr', 'ta.tr'], ['obv', 'ta.obv'], ['vwap', 'ta.vwap'], ['accdist', 'ta.accdist'], ['pvt', 'ta.pvt'], ['iii', 'ta.iii'], ['wvad', 'ta.wvad']]);
/** Constantes v4 que cambiaron de nombre. */
export const V4_CONSTS = new Map([['input.integer', 'int'], ['input.float', 'float'], ['input.bool', 'bool'], ['input.string', 'string'], ['input.source', 'source'],
  ['input.resolution', 'timeframe'], ['input.session', 'session'], ['input.symbol', 'symbol'], ['input.color', 'color'], ['input.time', 'time'], ['input.price', 'price']]);
for (const [k, v] of Object.entries({ red: 'red', green: 'green', blue: 'blue', black: 'black', white: 'white', gray: 'gray', orange: 'orange', yellow: 'yellow', purple: 'purple', aqua: 'aqua', lime: 'lime', maroon: 'maroon', navy: 'navy', olive: 'olive', silver: 'silver', teal: 'teal', fuchsia: 'fuchsia' }))
  V4_VARS.set(k, `color.${v}`);
