// Colores de Pine: se guardan como "rgba(r,g,b,a)" (na = null).

export const NAMED = {
  aqua: '#00BCD4', black: '#363A45', blue: '#2962FF', fuchsia: '#E040FB', gray: '#787B86', green: '#4CAF50',
  lime: '#00E676', maroon: '#880E4F', navy: '#311B92', olive: '#808000', orange: '#FF9800', purple: '#9C27B0',
  red: '#F23645', silver: '#B2B5BE', teal: '#089981', white: '#FFFFFF', yellow: '#FDD835',
};

const parsed = new Map();
/** [r,g,b,a] o null */
export function parseColor(c) {
  if (c === null || c === undefined || (typeof c === 'number')) return null;
  let p = parsed.get(c);
  if (p !== undefined) return p;
  p = null;
  const s = String(c).trim();
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) { const h = m[1]; p = [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16), 1]; }
  m = m ? null : /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s);
  if (m) { const v = parseInt(m[1], 16); p = [(v >> 16) & 255, (v >> 8) & 255, v & 255, m[2] ? parseInt(m[2], 16) / 255 : 1]; }
  m = p ? null : /^rgba?\(([^)]+)\)$/i.exec(s);
  if (m) { const q = m[1].split(',').map((x) => parseFloat(x)); p = [q[0], q[1], q[2], q.length > 3 ? q[3] : 1]; }
  if (!p && /^[a-z]+$/i.test(s) && NAMED[s.toLowerCase()]) p = parseColor(NAMED[s.toLowerCase()]);
  if (parsed.size > 20000) parsed.clear();
  parsed.set(c, p);
  return p;
}

const r4 = (x) => Math.round(x * 10000) / 10000;
export function rgbaStr(r, g, b, a) {
  return `rgba(${Math.round(Math.max(0, Math.min(255, r)))},${Math.round(Math.max(0, Math.min(255, g)))},${Math.round(Math.max(0, Math.min(255, b)))},${r4(Math.max(0, Math.min(1, a)))})`;
}

/** Normaliza cualquier color a rgba(); na → null */
const nMemo = new Map();
export function norm(c) {
  if (typeof c !== 'string') return null;
  let v = nMemo.get(c);
  if (v === undefined) { if (nMemo.size > 20000) nMemo.clear(); v = normRaw(c); nMemo.set(c, v); }
  return v;
}
function normRaw(c) {
  const p = parseColor(c);
  return p ? rgbaStr(p[0], p[1], p[2], p[3]) : null;
}

/** color.new(c, transp 0–100) */
const tMemo = new Map();
export function withTransp(c, transp) {
  if (typeof c === 'string' && typeof transp === 'number') {
    let m = tMemo.get(c);
    if (!m) { if (tMemo.size > 5000) tMemo.clear(); m = new Map(); tMemo.set(c, m); }
    let v = m.get(transp);
    if (v === undefined) { v = withTranspRaw(c, transp); m.set(transp, v); }
    return v;
  }
  return withTranspRaw(c, transp);
}
function withTranspRaw(c, transp) {
  const p = parseColor(c);
  if (!p) return null;
  if (transp === undefined || transp === null || Number.isNaN(transp)) return rgbaStr(p[0], p[1], p[2], p[3]);
  return rgbaStr(p[0], p[1], p[2], (100 - transp) / 100);
}

export function rgb(r, g, b, transp = 0) {
  if ([r, g, b].some((x) => Number.isNaN(x))) return null;
  return rgbaStr(r, g, b, (100 - (Number.isNaN(transp) ? 0 : transp)) / 100);
}

export function gradient(value, bottom, top, c1, c2) {
  const a = parseColor(c1), b = parseColor(c2);
  if (!a || !b || Number.isNaN(value)) return null;
  let t = top === bottom ? 0 : (value - bottom) / (top - bottom);
  t = Math.max(0, Math.min(1, t));
  return rgbaStr(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t);
}

export const isTransparent = (c) => { const p = parseColor(c); return !p || p[3] === 0; };
