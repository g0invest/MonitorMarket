// Funciones ta.* de Pine, incrementales: cada llamada procesa una vela y guarda su estado en `s`
// (un estado por sitio de llamada y por instancia de función, como en Pine).
const isna = (x) => x === null || x === undefined || Number.isNaN(x);
const nz = (x, r = 0) => (isna(x) ? r : x);

/** Guarda el valor en el historial del estado y devuelve el array. */
function push(s, v) { (s.b ??= []).push(v); return s.b; }
/** Valor k llamadas atrás (0 = actual). */
const back = (b, k) => { const j = b.length - 1 - k; return j >= 0 ? b[j] : NaN; };

export function sma(s, v, len) {
  const b = push(s, v);
  len = Math.floor(len);
  if (!(len > 0) || b.length < len) return NaN;
  let sum = 0;
  for (let k = b.length - len; k < b.length; k++) sum += b[k];
  return sum / len;
}

export function sum(s, v, len) {
  const b = push(s, v);
  len = Math.floor(len);
  if (!(len > 0) || b.length < len) return NaN;
  let t = 0;
  for (let k = b.length - len; k < b.length; k++) t += b[k];
  return t;
}

function expAvg(s, v, len, alpha) {
  const b = push(s, v);
  let out;
  if (isna(s.prev)) {
    out = NaN;
    if (len > 0 && b.length >= len) {
      let t = 0;
      for (let k = b.length - len; k < b.length; k++) t += b[k];
      out = t / len;
    }
  } else out = alpha * v + (1 - alpha) * s.prev;
  s.prev = out;
  return out;
}
export const ema = (s, v, len) => expAvg(s, v, Math.floor(len), 2 / (Math.floor(len) + 1));
export const rma = (s, v, len) => expAvg(s, v, Math.floor(len), 1 / Math.floor(len));

export function wma(s, v, len) {
  const b = push(s, v);
  len = Math.floor(len);
  if (!(len > 0) || b.length < len) return NaN;
  let num = 0, den = 0;
  for (let k = 0; k < len; k++) { const w = len - k; num += b[b.length - 1 - k] * w; den += w; }
  return num / den;
}

export function vwma(s, v, vol, len) {
  const a = sma(s.a ??= {}, v * vol, len), b = sma(s.v ??= {}, vol, len);
  return b === 0 ? NaN : a / b;
}

export function swma(s, v) {
  const b = push(s, v);
  if (b.length < 4) return NaN;
  const n = b.length;
  return b[n - 4] / 6 + (b[n - 3] * 2) / 6 + (b[n - 2] * 2) / 6 + b[n - 1] / 6;
}

export function hma(s, v, len) {
  const a = wma(s.a ??= {}, v, Math.floor(len / 2));
  const b = wma(s.b2 ??= {}, v, len);
  return wma(s.c ??= {}, 2 * a - b, Math.floor(Math.sqrt(len)));
}

export function alma(s, v, len, offset, sigma, floorOff = false) {
  const b = push(s, v);
  len = Math.floor(len);
  if (b.length < len) return NaN;
  const m = floorOff ? Math.floor(offset * (len - 1)) : offset * (len - 1);
  const sg = len / sigma;
  let norm = 0, t = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.exp(-((i - m) ** 2) / (2 * sg * sg));
    norm += w;
    t += w * b[b.length - len + i];
  }
  return t / norm;
}

export function stdev(s, v, len, biased = true) {
  const b = push(s, v);
  len = Math.floor(len);
  if (b.length < len || !(len > 0)) return NaN;
  let m = 0;
  for (let k = b.length - len; k < b.length; k++) m += b[k];
  m /= len;
  let q = 0;
  for (let k = b.length - len; k < b.length; k++) q += (b[k] - m) ** 2;
  return Math.sqrt(q / (biased ? len : len - 1));
}
export function variance(s, v, len, biased = true) { const d = stdev(s, v, len, biased); return d * d; }

export function dev(s, v, len) {
  const b = push(s, v);
  len = Math.floor(len);
  if (b.length < len) return NaN;
  let m = 0;
  for (let k = b.length - len; k < b.length; k++) m += b[k];
  m /= len;
  let d = 0;
  for (let k = b.length - len; k < b.length; k++) d += Math.abs(b[k] - m);
  return d / len;
}

function windowVals(s, v, len) {
  const b = push(s, v);
  len = Math.floor(len);
  if (!(len > 0) || b.length < len) return null;
  return b.slice(b.length - len);
}
export function median(s, v, len) {
  const w = windowVals(s, v, len);
  if (!w || w.some(isna)) return NaN;
  w.sort((x, y) => x - y);
  const m = w.length >> 1;
  return w.length % 2 ? w[m] : (w[m - 1] + w[m]) / 2;
}
export function percentrank(s, v, len) {
  const b = push(s, v);
  len = Math.floor(len);
  if (b.length < len + 1) return NaN;
  let c = 0;
  for (let k = 1; k <= len; k++) if (b[b.length - 1 - k] <= v) c++;
  return (c / len) * 100;
}
export function percentileLinear(s, v, len, pct) {
  const w = windowVals(s, v, len);
  if (!w) return NaN;
  w.sort((x, y) => x - y);
  const r = (pct / 100) * (w.length - 1);
  const lo = Math.floor(r), hi = Math.ceil(r);
  return w[lo] + (w[hi] - w[lo]) * (r - lo);
}
export function percentileNearest(s, v, len, pct) {
  const w = windowVals(s, v, len);
  if (!w) return NaN;
  w.sort((x, y) => x - y);
  const k = Math.max(0, Math.ceil((pct / 100) * w.length) - 1);
  return w[k];
}

/** ta.highest / lowest: en empate gana la más reciente (para highestbars). */
export function extreme(s, v, len, isMax) {
  const b = push(s, v);
  len = Math.floor(len);
  if (!(len > 0) || b.length < len) return [NaN, NaN];
  let best = NaN, at = NaN;
  for (let k = 0; k < len; k++) {
    const x = b[b.length - 1 - k];
    if (isna(x)) continue;
    if (isna(best) || (isMax ? x > best : x < best)) { best = x; at = -k; }
  }
  return [best, at];
}

export function change(s, v, len = 1) {
  const b = push(s, v);
  const p = back(b, Math.floor(len));
  if (typeof v === 'boolean') return b.length > len ? v !== p : false;
  return v - p;
}
export function mom(s, v, len) { const b = push(s, v); return v - back(b, Math.floor(len)); }
export function roc(s, v, len) { const b = push(s, v); const p = back(b, Math.floor(len)); return p === 0 ? NaN : (100 * (v - p)) / p; }

export function cross(s, a, b, kind) {
  const pa = s.pa, pb = s.pb;
  s.pa = a; s.pb = b;
  if (pa === undefined) return false;
  if (kind === 'over') return a > b && pa <= pb;
  if (kind === 'under') return a < b && pa >= pb;
  return (a > b && pa <= pb) || (a < b && pa >= pb);
}

export function cum(s, v) { s.t = (s.t ?? 0) + nz(v); return s.t; }

export function rising(s, v, len) {
  const b = push(s, v);
  len = Math.floor(len);
  if (b.length <= len) return false;
  for (let k = 1; k <= len; k++) if (!(v > b[b.length - 1 - k])) return false;
  return true;
}
export function falling(s, v, len) {
  const b = push(s, v);
  len = Math.floor(len);
  if (b.length <= len) return false;
  for (let k = 1; k <= len; k++) if (!(v < b[b.length - 1 - k])) return false;
  return true;
}

export function barssince(s, cond) {
  s.k = (s.k ?? -1) + 1;
  if (cond) s.last = s.k;
  return s.last === undefined ? NaN : s.k - s.last;
}

export function valuewhen(s, cond, v, occ) {
  if (cond) (s.vals ??= []).push(v);
  const a = s.vals;
  if (!a) return NaN;
  const j = a.length - 1 - Math.floor(occ);
  return j >= 0 ? a[j] : NaN;
}

export const PIVOT_TIES = { leftStrict: true };
export function pivot(s, v, left, right, isHigh) {
  const b = push(s, v);
  left = Math.floor(left); right = Math.floor(right);
  if (b.length < left + right + 1) return NaN;
  const c = b.length - 1 - right;
  const x = b[c];
  if (isna(x)) return NaN;
  const L = PIVOT_TIES.leftStrict;
  for (let k = c - left; k < c; k++) {
    const w = b[k];
    if (isHigh ? (L ? w >= x : w > x) : (L ? w <= x : w < x)) return NaN;
  }
  for (let k = c + 1; k < b.length; k++) {
    const w = b[k];
    if (isHigh ? (L ? w > x : w >= x) : (L ? w < x : w <= x)) return NaN;
  }
  return x;
}

export function linreg(s, v, len, offset) {
  const b = push(s, v);
  len = Math.floor(len);
  if (b.length < len) return NaN;
  let sx = 0, sy = 0, sxy = 0, sxx = 0;
  for (let i = 0; i < len; i++) {
    const y = b[b.length - len + i];
    sx += i; sy += y; sxy += i * y; sxx += i * i;
  }
  const slope = (len * sxy - sx * sy) / (len * sxx - sx * sx || 1);
  const icpt = (sy - slope * sx) / len;
  return icpt + slope * (len - 1 - offset);
}

export function correlation(s, a, b, len) {
  const A = push(s.a ??= {}, a), B = push(s.c ??= {}, b);
  len = Math.floor(len);
  if (A.length < len) return NaN;
  let ma = 0, mb = 0;
  for (let k = A.length - len; k < A.length; k++) { ma += A[k]; mb += B[k]; }
  ma /= len; mb /= len;
  let cov = 0, va = 0, vb = 0;
  for (let k = A.length - len; k < A.length; k++) { const x = A[k] - ma, y = B[k] - mb; cov += x * y; va += x * x; vb += y * y; }
  return va && vb ? cov / Math.sqrt(va * vb) : NaN;
}

export function cog(s, v, len) {
  const b = push(s, v);
  len = Math.floor(len);
  if (b.length < len) return NaN;
  let num = 0, den = 0;
  for (let i = 0; i < len; i++) { const x = b[b.length - 1 - i]; num += x * (i + 1); den += x; }
  return den ? -num / den : NaN;
}

/** Rango verdadero de la vela actual (handleNa: en la primera vela, máximo − mínimo). */
export function trueRange(bars, i, handleNa) {
  const b = bars[i];
  if (i === 0 || !bars[i - 1]) return handleNa ? b.h - b.l : NaN;
  const pc = bars[i - 1].c;
  return Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
}

export function rsi(s, v, len) {
  const b = push(s, v);
  const p = back(b, 1);
  const ch = v - p;
  const u = isna(ch) ? NaN : Math.max(ch, 0), d = isna(ch) ? NaN : Math.max(-ch, 0);
  const ru = rma(s.u ??= {}, u, len), rd = rma(s.d ??= {}, d, len);
  if (isna(ru) || isna(rd)) return NaN;
  if (rd === 0) return ru === 0 ? 50 : 100;
  if (ru === 0) return 0;
  return 100 - 100 / (1 + ru / rd);
}

export function sar(s, R, start, inc, max) {
  const bars = R.bars, i = R.bi, B = bars[i];
  if (i === 0 || !bars[i - 1]) { s.init = false; return NaN; }
  const P = bars[i - 1];
  if (!s.init) {
    s.init = true;
    s.up = B.c > P.c;
    s.ep = s.up ? B.h : B.l;
    s.sar = s.up ? P.l : P.h;
    s.af = start;
    return s.sar;
  }
  let sarv = s.sar + s.af * (s.ep - s.sar);
  if (s.up) {
    sarv = Math.min(sarv, P.l, (bars[i - 2] ?? P).l);
    if (B.l < sarv) { s.up = false; sarv = s.ep; s.ep = B.l; s.af = start; }
    else if (B.h > s.ep) { s.ep = B.h; s.af = Math.min(s.af + inc, max); }
  } else {
    sarv = Math.max(sarv, P.h, (bars[i - 2] ?? P).h);
    if (B.h > sarv) { s.up = true; sarv = s.ep; s.ep = B.h; s.af = start; }
    else if (B.l < s.ep) { s.ep = B.l; s.af = Math.min(s.af + inc, max); }
  }
  s.sar = sarv;
  return sarv;
}

export function supertrend(s, R, factor, period) {
  const B = R.bars[R.bi];
  const src = (B.h + B.l) / 2;
  const tr = trueRange(R.bars, R.bi, true);
  const atr = rma(s.atr ??= {}, tr, period);
  let up = src + factor * atr, lo = src - factor * atr;
  const pLo = nz(s.lo), pUp = nz(s.up);
  const pc = R.bi > 0 ? R.bars[R.bi - 1].c : NaN;
  lo = lo > pLo || pc < pLo ? lo : pLo;
  up = up < pUp || pc > pUp ? up : pUp;
  let dir;
  if (isna(s.prevAtr)) dir = 1;
  else if (s.st === s.up) dir = B.c > up ? -1 : 1;
  else dir = B.c < lo ? 1 : -1;
  const st = dir === -1 ? lo : up;
  s.prevAtr = atr; s.lo = lo; s.up = up; s.st = st;
  return [st, dir];
}

export function dmi(s, R, len, smooth) {
  const bars = R.bars, i = R.bi, B = bars[i], P = bars[i - 1];
  const up = P ? B.h - P.h : NaN, down = P ? -(B.l - P.l) : NaN;
  const pdm = isna(up) ? NaN : up > down && up > 0 ? up : 0;
  const mdm = isna(down) ? NaN : down > up && down > 0 ? down : 0;
  const trur = rma(s.t ??= {}, trueRange(bars, i, false), len);
  let plus = (100 * rma(s.p ??= {}, pdm, len)) / trur;
  let minus = (100 * rma(s.m ??= {}, mdm, len)) / trur;
  if (isna(plus)) plus = s.lp ?? NaN; else s.lp = plus;
  if (isna(minus)) minus = s.lm ?? NaN; else s.lm = minus;
  const sm = plus + minus;
  const adx = 100 * rma(s.a ??= {}, Math.abs(plus - minus) / (sm === 0 ? 1 : sm), smooth);
  return [plus, minus, adx];
}
