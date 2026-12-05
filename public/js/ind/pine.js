// Mini-runtime de Pine Script en JS: lo justo para portar indicadores de forma literal.
// Convenciones: "na" = NaN (números) / null (objetos). Las series son arrays por vela.
// Este módulo no toca el DOM: también corre en Node para verificar contra TradingView.

export const na = NaN;
export const isna = (x) => x === null || x === undefined || Number.isNaN(x);
export const nz = (x, r = 0) => (isna(x) ? r : x);

// ---------- ta.* (series completas) ----------
export function sma(src, len) {
  const n = src.length;
  const out = new Float64Array(n).fill(NaN);
  for (let i = len - 1; i < n; i++) {
    let s = 0;
    let ok = true;
    for (let k = i - len + 1; k <= i; k++) {
      const v = src[k];
      if (Number.isNaN(v)) { ok = false; break; }
      s += v;
    }
    if (ok) out[i] = s / len;
  }
  return out;
}

// pine_ema / pine_rma: sum := na(sum[1]) ? sma(src, len) : alpha*src + (1-alpha)*nz(sum[1])
function expAvg(src, len, alpha) {
  const n = src.length;
  const out = new Float64Array(n).fill(NaN);
  let prev = NaN;
  for (let i = 0; i < n; i++) {
    let v;
    if (Number.isNaN(prev)) {
      // semilla: ta.sma(src, len) en esta vela (solo se calcula cuando hace falta)
      v = NaN;
      if (i >= len - 1) {
        let s = 0;
        for (let k = i - len + 1; k <= i; k++) s += src[k];
        v = s / len; // NaN si alguna es NaN
      }
    } else v = alpha * src[i] + (1 - alpha) * prev;
    out[i] = v;
    prev = v;
  }
  return out;
}
export const ema = (src, len) => expAvg(src, len, 2 / (len + 1));
export const rma = (src, len) => expAvg(src, len, 1 / len);

export function tr(bars) {
  const n = bars.length;
  const out = new Float64Array(n).fill(NaN);
  for (let i = 1; i < n; i++) {
    const b = bars[i];
    const pc = bars[i - 1].c;
    out[i] = Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
  }
  return out;
}
export const atr = (bars, len) => rma(tr(bars), len);

// Ventanas deslizantes O(n) con deque monótona. En empate gana la vela más reciente.
function windowExt(src, len, isMax) {
  const n = src.length;
  const val = new Float64Array(n).fill(NaN);
  const idx = new Float64Array(n).fill(NaN);
  const dq = new Int32Array(n);
  let h = 0, t = 0;
  for (let i = 0; i < n; i++) {
    const v = src[i];
    while (t > h && (isMax ? src[dq[t - 1]] <= v : src[dq[t - 1]] >= v)) t--;
    dq[t++] = i;
    if (dq[h] <= i - len) h++;
    if (i >= len - 1) { val[i] = src[dq[h]]; idx[i] = dq[h]; }
  }
  return { val, idx };
}
export const highest = (src, len) => windowExt(src, len, true).val;
export const lowest = (src, len) => windowExt(src, len, false).val;
/** ta.highestbars: desplazamiento (<= 0) hasta el máximo; en empate, el más reciente. */
export const highestbars = (src, len) => windowExt(src, len, true).idx.map((j, i) => j - i);
export const lowestbars = (src, len) => windowExt(src, len, false).idx.map((j, i) => j - i);

/**
 * ta.pivothigh / ta.pivotlow: en la vela i devuelve el valor de la vela i-right si es pivot.
 * Empates: un valor igual a la IZQUIERDA lo invalida, uno igual a la DERECHA no
 * (con dos máximos iguales, el pivot es el primero). PIVOT_TIES permite invertirlo.
 */
export const PIVOT_TIES = { leftStrict: true };
function pivot(src, left, right, isHigh) {
  const n = src.length;
  const out = new Float64Array(n).fill(NaN);
  const L = PIVOT_TIES.leftStrict;
  for (let i = left + right; i < n; i++) {
    const c = i - right;
    const v = src[c];
    if (Number.isNaN(v)) continue;
    let ok = true;
    for (let k = c - left; k < c && ok; k++) {
      const w = src[k];
      if (isHigh ? (L ? w >= v : w > v) : (L ? w <= v : w < v)) ok = false;
    }
    for (let k = c + 1; k <= i && ok; k++) {
      const w = src[k];
      if (isHigh ? (L ? w > v : w >= v) : (L ? w < v : w <= v)) ok = false;
    }
    if (ok) out[i] = v;
  }
  return out;
}
export const pivothigh = (src, l, r) => pivot(src, l, r, true);
export const pivotlow = (src, l, r) => pivot(src, l, r, false);

// ---------- Temporalidades ----------
const TF_MS = {
  '1m': 60e3, '3m': 180e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '2h': 7200e3,
  '4h': 14400e3, '6h': 21600e3, '12h': 43200e3, '1d': 86400e3, '1w': 604800e3,
};
export const tfMs = (tf) => TF_MS[tf];

/** "60" → "1h", "240" → "4h", "D" → "1d", "15" → "15m", "" → chartTf */
export function pineTfToOurs(p, chartTf) {
  if (!p) return chartTf;
  if (/^\d+$/.test(p)) {
    const m = Number(p);
    if (m % 60 === 0 && m >= 60) return `${m / 60}h`;
    return `${m}m`;
  }
  const m = /^(\d*)([DW])$/i.exec(p);
  if (m) return `${m[1] || 1}${m[2].toLowerCase()}`;
  return null;
}
/** "15m" → "15", "1h" → "60", "4h" → "240", "1d" → "D", "1w" → "W" (timeframe.period de Pine) */
export function oursToPineTf(tf) {
  const n = parseInt(tf, 10);
  const u = tf.slice(-1);
  if (u === 'm') return String(n);
  if (u === 'h') return String(n * 60);
  if (u === 'd') return n === 1 ? 'D' : `${n}D`;
  if (u === 'w') return n === 1 ? 'W' : `${n}W`;
  return tf;
}

/**
 * request.security(..., lookahead_off): índice de la vela del otro TF que ve cada vela del chart.
 * Velas cerradas → la última vela del otro TF ya cerrada al cierre de la del chart.
 * Última vela del chart (en formación) → la última disponible (valor en desarrollo, como en tiempo real).
 */
export function securityMap(chartBars, chartTfMs, otherBars, otherTfMs) {
  const n = chartBars.length;
  const map = new Int32Array(n).fill(-1);
  let j = -1;
  for (let i = 0; i < n; i++) {
    const close = chartBars[i].t + chartTfMs;
    while (j + 1 < otherBars.length && otherBars[j + 1].t + otherTfMs <= close) j++;
    map[i] = j;
  }
  if (n && otherBars.length) map[n - 1] = otherBars.length - 1;
  return map;
}
/** Proyecta una serie del otro TF sobre las velas del chart. */
export function project(series, map, fill = NaN) {
  const out = new Array(map.length);
  for (let i = 0; i < map.length; i++) out[i] = map[i] < 0 ? fill : series[map[i]];
  return out;
}

// ---------- Tiempo / sesiones ----------
const tzFmt = new Map();
const tzHours = new Map();
/** hour(time, tz) — cacheado por hora UTC */
export function hourIn(ms, tz) {
  let cache = tzHours.get(tz);
  if (!cache) {
    cache = new Map();
    tzHours.set(tz, cache);
    tzFmt.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }));
  }
  const key = Math.floor(ms / 3600e3);
  let h = cache.get(key);
  if (h === undefined) {
    h = Number(tzFmt.get(tz).format(new Date(ms)));
    cache.set(key, h);
  }
  return h;
}
export const hourUTC = (ms) => new Date(ms).getUTCHours();

/** time(timeframe.period, "HHMM-HHMM", "UTC±N") no es na ⇔ la vela abre dentro de la sesión. */
const sessCache = new Map();
export function inSessionStr(ms, sess, offsetHours) {
  let se = sessCache.get(sess);
  if (!se) {
    const m = /^(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(sess);
    se = m ? [+m[1] * 60 + +m[2], +m[3] * 60 + +m[4]] : [-1, -1];
    sessCache.set(sess, se);
  }
  const [start, end] = se;
  if (start < 0) return false;
  const local = ms + offsetHours * 3600e3;
  const mins = Math.floor((((local % 86400e3) + 86400e3) % 86400e3) / 60e3);
  if (start === end) return true;
  return start < end ? mins >= start && mins < end : mins >= start || mins < end;
}

// ---------- Colores ----------
const NAMED = {
  'color.green': '#4CAF50', 'color.red': '#F23645', 'color.white': '#FFFFFF', 'color.black': '#363A45',
  'color.yellow': '#FDD835', 'color.blue': '#2962FF', 'color.orange': '#FF9800', 'color.gray': '#787B86',
  'color.teal': '#089981', 'color.silver': '#B2B5BE', 'color.aqua': '#00BCD4', 'color.lime': '#00E676',
};
function parseColor(c) {
  if (typeof c !== 'string') return [0, 0, 0, 0];
  if (NAMED[c]) c = NAMED[c];
  let m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c);
  if (m) {
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255, m[2] ? parseInt(m[2], 16) / 255 : 1];
  }
  m = /^rgba?\(([^)]+)\)$/.exec(c);
  if (m) {
    const p = m[1].split(',').map((s) => parseFloat(s));
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  }
  return [0, 0, 0, 1];
}
const rgba = ([r, g, b, a]) => `rgba(${r},${g},${b},${+a.toFixed(4)})`;
/** color.new(c, transp) */
const colorMemo = new Map();
export function colorNew(c, transp) {
  const k = c + '|' + transp;
  let v = colorMemo.get(k);
  if (v === undefined) { const p = parseColor(c); p[3] = (100 - transp) / 100; v = rgba(p); colorMemo.set(k, v); }
  return v;
}
export function colorCss(c) {
  let v = colorMemo.get(c);
  if (v === undefined) { v = rgba(parseColor(c)); colorMemo.set(c, v); }
  return v;
}
/** color.rgb(r,g,b,transp) */
export const colorRgb = (r, g, b, transp = 0) => rgba([r, g, b, (100 - transp) / 100]);
export const BLACK = '#363A45';

// ---------- Dibujos (line/label/box) con límites como Pine ----------
// Pine borra los objetos más viejos cuando se supera max_lines_count / max_labels_count / max_boxes_count.
class Pool {
  constructor(max) { this.max = max; this.items = []; this.live = 0; this.head = 0; }
  add(o) {
    o.alive = true;
    this.items.push(o);
    this.live++;
    while (this.live > this.max) {
      const old = this.items[this.head++];
      if (old.alive) { old.alive = false; this.live--; }
    }
    return o;
  }
  del(o) { if (o && o.alive) { o.alive = false; this.live--; } }
  list() { return this.items.filter((o) => o.alive); }
}

export class Drawings {
  constructor({ lines = 50, labels = 50, boxes = 50 } = {}) {
    this.lines = new Pool(lines);
    this.labels = new Pool(labels);
    this.boxes = new Pool(boxes);
  }
  line(x1, y1, x2, y2, opt = {}) {
    return this.lines.add({ x1, y1, x2, y2, color: opt.color ?? '#2962FF', width: opt.width ?? 1, style: opt.style ?? 'solid' });
  }
  label(x, y, text, opt = {}) {
    return this.labels.add({
      x, y, text,
      yloc: opt.yloc ?? 'price', style: opt.style ?? 'label_down', color: opt.color ?? '#2962FF',
      textcolor: opt.textcolor ?? '#FFFFFF', size: opt.size ?? 'normal', textalign: opt.textalign ?? 'center',
    });
  }
  box(left, top, right, bottom, opt = {}) {
    return this.boxes.add({
      left, top, right, bottom, bgcolor: opt.bgcolor ?? 'rgba(33,150,243,0.2)',
      border_color: opt.border_color ?? '#2962FF', border_width: opt.border_width ?? 1, extend: opt.extend ?? 'none',
    });
  }
  delLine(o) { this.lines.del(o); }
  delLabel(o) { this.labels.del(o); }
  delBox(o) { this.boxes.del(o); }
  result() { return { lines: this.lines.list(), labels: this.labels.list(), boxes: this.boxes.list() }; }
}

/** Array de Pine con shift/remove sobre objetos de dibujo (helpers de legibilidad). */
export const last = (a) => a[a.length - 1];
