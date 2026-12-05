// Dibuja la salida de un indicador (bgcolor, box, line, label, plotshape) sobre Lightweight Charts
// con un "series primitive", y la tabla como overlay HTML.

import { logicalX } from '../time.js';

const FONT = "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif";
const LABEL_PX = { tiny: 9, small: 11, normal: 12, large: 15, huge: 20 };
const TABLE_PX = { Tiny: 10, Small: 11, Normal: 13 };
const DASH = { solid: [], dashed: [6, 4], dotted: [1, 3] };
const GAP = 6; // separación vertical de yloc.abovebar / belowbar

export class IndicatorPrimitive {
  constructor(getBars, opts = {}) {
    this.getBars = getBars;
    this.opts = opts;
    this.out = null;
    this.visible = true;
    const self = this;
    this.view = {
      zOrder: () => 'normal',
      renderer: () => ({
        drawBackground: (target) => self.drawBg(target),
        draw: (target) => self.drawFg(target),
      }),
    };
  }

  attached({ chart, series, requestUpdate }) { this.chart = chart; this.series = series; this.requestUpdate = requestUpdate; }
  detached() { this.chart = null; }
  updateAllViews() {}
  paneViews() { return [this.view]; }

  /** Pine en panel propio: la escala incluye líneas, cajas, etiquetas y hline (como TradingView). */
  autoscaleInfo(start, end) {
    if (!this.opts.autoscale || !this.visible || !this.out) return null;
    const o = this.out;
    let lo = Infinity, hi = -Infinity;
    const add = (v) => { if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } };
    for (const h of o.hlines ?? []) add(h.price);
    for (const l of o.lines ?? []) if (Math.max(l.x1, l.x2) >= start && Math.min(l.x1, l.x2) <= end) { add(l.y1); add(l.y2); }
    for (const b of o.boxes ?? []) if (Math.max(b.left, b.right) >= start && Math.min(b.left, b.right) <= end) { add(b.top); add(b.bottom); }
    for (const lb of o.labels ?? []) if (lb.yloc === 'price' && lb.x >= start && lb.x <= end) add(lb.y);
    for (const s of o.shapes ?? []) if (s.loc === 'absolute' && s.x >= start && s.x <= end) add(s.y);
    const from = Math.max(0, Math.floor(start)), to = Math.ceil(end);
    for (const f of o.fills ?? []) for (const arr of [f.a, f.b]) {
      if (typeof arr === 'number') add(arr);
      else if (arr) for (let i = from; i <= to && i < arr.length; i++) add(arr[i]);
    }
    if (o.pane?.candles) for (let i = from; i <= to && i < o.pane.candles.length; i++) { add(o.pane.candles[i]?.h); add(o.pane.candles[i]?.l); }
    if (lo === Infinity) return null;
    return { priceRange: { minValue: lo, maxValue: hi } };
  }

  set(out) { this.out = out; this.requestUpdate?.(); }
  setVisible(v) { this.visible = v; this.requestUpdate?.(); }

  // ---------- helpers de coordenadas ----------
  ctx() {
    const ts = this.chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    if (!range) return null;
    const x0 = ts.logicalToCoordinate(0), x1 = ts.logicalToCoordinate(1);
    return {
      ts, from: Math.floor(range.from) - 2, to: Math.ceil(range.to) + 2,
      spacing: x0 === null || x1 === null ? 6 : x1 - x0,
      x: (i) => logicalX(ts, i),
      y: (p) => this.series.priceToCoordinate(p),
    };
  }

  drawBg(target) {
    if (!this.visible || !this.out || !this.chart) return;
    const c = this.ctx();
    if (!c) return;
    if (this.out.fills?.length || this.out.linefills?.length) target.useMediaCoordinateSpace(({ context: g, mediaSize }) => this.drawFills(g, c, mediaSize));
    if (!this.out.bg) return;
    const bg = this.out.bg;
    const layers = this.out.bgLayers ?? 2;
    target.useMediaCoordinateSpace(({ context: g, mediaSize }) => {
      const from = Math.max(0, c.from), to = Math.min(bg.length - 1, c.to);
      // por capa (Pine dibuja cada bgcolor() encima del anterior)
      for (let layer = 0; layer < layers; layer++) {
        let runStart = -1, runColor = null;
        const flush = (end) => {
          if (runColor === null) return;
          const xa = c.x(runStart) - c.spacing / 2, xb = c.x(end) + c.spacing / 2;
          g.fillStyle = runColor;
          g.fillRect(Math.round(xa), 0, Math.round(xb) - Math.round(xa), mediaSize.height);
        };
        for (let i = from; i <= to; i++) {
          const col = bg[i]?.[layer] ?? null;
          if (col !== runColor) { flush(i - 1); runStart = i; runColor = col; }
        }
        flush(to);
      }
    });
  }

  /** fill() entre dos plots / hline, y linefill entre dos líneas. */
  drawFills(g, c, mediaSize) {
    const o = this.out;
    for (const f of o.fills ?? []) {
      const A = f.a, B = f.b;
      const va = (i) => (typeof A === 'number' ? A : A[i]), vb = (i) => (typeof B === 'number' ? B : B[i]);
      const n = typeof A === 'number' ? (typeof B === 'number' ? o.n ?? 0 : B.length) : A.length;
      const from = Math.max(0, c.from), to = Math.min(n - 1, c.to);
      let i = from;
      while (i <= to) {
        const col = f.colors?.[i];
        if (!col || !Number.isFinite(va(i)) || !Number.isFinite(vb(i))) { i++; continue; }
        // tramo continuo del mismo color
        let j = i;
        while (j + 1 <= to && f.colors[j + 1] === col && Number.isFinite(va(j + 1)) && Number.isFinite(vb(j + 1))) j++;
        // se une con la vela anterior si también era válida (sin huecos entre tramos de distinto color)
        const s = i > 0 && Number.isFinite(va(i - 1)) && Number.isFinite(vb(i - 1)) && f.colors[i - 1] ? i - 1 : i;
        g.beginPath();
        for (let k = s; k <= j; k++) { const x = c.x(k), y = c.y(va(k)); if (x === null || y === null) continue; if (k === s) g.moveTo(x, y); else g.lineTo(x, y); }
        for (let k = j; k >= s; k--) { const x = c.x(k), y = c.y(vb(k)); if (x === null || y === null) continue; g.lineTo(x, y); }
        g.closePath();
        g.fillStyle = col;
        if (s === j) { const x = c.x(s), ya = c.y(va(s)), yb = c.y(vb(s)); if (x !== null && ya !== null && yb !== null) g.fillRect(x - c.spacing / 2, Math.min(ya, yb), c.spacing, Math.abs(yb - ya)); }
        else g.fill();
        i = j + 1;
      }
    }
    for (const lf of o.linefills ?? []) {
      const p1 = this.lineEnds(c, lf.l1, mediaSize), p2 = this.lineEnds(c, lf.l2, mediaSize);
      if (!p1 || !p2) continue;
      g.beginPath();
      g.moveTo(p1[0], p1[1]); g.lineTo(p1[2], p1[3]); g.lineTo(p2[2], p2[3]); g.lineTo(p2[0], p2[1]);
      g.closePath();
      g.fillStyle = lf.color;
      g.fill();
    }
  }

  /** Extremos de una línea en píxeles, con su extensión (extend.left/right/both). */
  lineEnds(c, l, mediaSize) {
    let xa = c.x(l.x1), xb = c.x(l.x2);
    const ya = c.y(l.y1), yb = c.y(l.y2);
    if ([xa, xb, ya, yb].some((v) => v === null)) return null;
    let y1 = ya, y2 = yb;
    const ext = l.extend ?? 'none';
    if (ext !== 'none' && xa !== xb) {
      const m = (yb - ya) / (xb - xa);
      const L = Math.min(xa, xb) === xa;
      if (ext === 'right' || ext === 'both') { if (L) { y2 = yb + m * (mediaSize.width - xb); xb = mediaSize.width; } else { y1 = ya + m * (mediaSize.width - xa); xa = mediaSize.width; } }
      if (ext === 'left' || ext === 'both') { if (L) { y1 = ya + m * (0 - xa); xa = 0; } else { y2 = yb + m * (0 - xb); xb = 0; } }
    } else if (ext !== 'none') {
      // vertical
      if (ext === 'right' || ext === 'both') y2 = 0;
      if (ext === 'left' || ext === 'both') y1 = mediaSize.height;
    }
    return [xa, y1, xb, y2];
  }

  drawFg(target) {
    if (!this.visible || !this.out || !this.chart) return;
    const c = this.ctx();
    if (!c) return;
    const bars = this.getBars();
    const o = this.out;
    target.useMediaCoordinateSpace(({ context: g, mediaSize }) => {
      g.save();
      // cajas
      for (const b of o.boxes ?? []) {
        const extR = b.extend === 'right' || b.extend === 'both', extL = b.extend === 'left' || b.extend === 'both';
        if ((!extR && Math.max(b.left, b.right) < c.from) || (!extL && Math.min(b.left, b.right) > c.to)) continue;
        let xa = c.x(b.left), xb = c.x(b.right);
        const ya = c.y(b.top), yb = c.y(b.bottom);
        if ([xa, xb, ya, yb].some((v) => v === null)) continue;
        if (extR) xb = mediaSize.width;
        if (extL) xa = 0;
        const x = Math.min(xa, xb), w = Math.abs(xb - xa), y = Math.min(ya, yb), h = Math.abs(yb - ya);
        g.fillStyle = b.bgcolor;
        g.fillRect(x, y, w, h);
        if (b.border_width > 0) {
          g.strokeStyle = b.border_color;
          g.lineWidth = b.border_width;
          g.setLineDash(DASH[b.border_style] ?? []);
          g.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w), Math.round(h));
          g.setLineDash([]);
        }
        if (b.text) {
          const px = b.text_size && b.text_size !== 'auto' ? LABEL_PX[b.text_size] ?? 12 : Math.max(9, Math.min(14, h * 0.5));
          g.font = `${px}px ${FONT}`;
          g.fillStyle = b.text_color ?? '#000';
          g.textAlign = b.text_halign === 'left' ? 'left' : b.text_halign === 'right' ? 'right' : 'center';
          g.textBaseline = b.text_valign === 'top' ? 'top' : b.text_valign === 'bottom' ? 'bottom' : 'middle';
          const tx = g.textAlign === 'left' ? x + 4 : g.textAlign === 'right' ? x + w - 4 : x + w / 2;
          const ty = g.textBaseline === 'top' ? y + 3 : g.textBaseline === 'bottom' ? y + h - 3 : y + h / 2;
          g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
          String(b.text).split('\n').forEach((line, k, arr) => g.fillText(line, tx, ty + (k - (arr.length - 1) / 2) * px * 1.2));
          g.restore();
        }
      }
      // líneas
      for (const l of o.lines ?? []) {
        const ext = l.extend && l.extend !== 'none';
        if (!ext && (Math.max(l.x1, l.x2) < c.from || Math.min(l.x1, l.x2) > c.to)) continue;
        const e = ext ? this.lineEnds(c, l, mediaSize) : null;
        const xa = e ? e[0] : c.x(l.x1), xb = e ? e[2] : c.x(l.x2), ya = e ? e[1] : c.y(l.y1), yb = e ? e[3] : c.y(l.y2);
        if ([xa, xb, ya, yb].some((v) => v === null)) continue;
        g.strokeStyle = l.color;
        g.lineWidth = l.width;
        g.setLineDash(DASH[l.style] ?? []);
        g.beginPath();
        const off = l.width % 2 && ya === yb ? 0.5 : 0;
        g.moveTo(xa, ya === yb ? Math.round(ya) + off : ya);
        g.lineTo(xb, ya === yb ? Math.round(yb) + off : yb);
        g.stroke();
        if (l.arrow) {
          g.setLineDash([]);
          const head = (x0, y0, x1, y1) => { const a = Math.atan2(y1 - y0, x1 - x0), s = 6 + l.width * 2; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x1 - s * Math.cos(a - 0.45), y1 - s * Math.sin(a - 0.45)); g.lineTo(x1 - s * Math.cos(a + 0.45), y1 - s * Math.sin(a + 0.45)); g.closePath(); g.fillStyle = l.color; g.fill(); };
          if (l.arrow === 'right' || l.arrow === 'both') head(xa, ya, xb, yb);
          if (l.arrow === 'left' || l.arrow === 'both') head(xb, yb, xa, ya);
        }
      }
      g.setLineDash([]);
      // plotshape
      for (const s of o.shapes ?? []) {
        if (s.x < c.from || s.x > c.to) continue;
        const x = c.x(s.x);
        const big = { small: 1.4, normal: 1.8, large: 2.4, huge: 3.2 }[s.size] ?? 1;
        const w = Math.max(4, Math.min(8, c.spacing * 0.7)) * big, h = w * 0.8;
        let y, below;
        if (s.loc === 'absolute') { y = c.y(s.y); below = false; if (y === null) continue; }
        else if (s.loc === 'top') { y = GAP + h / 2; below = true; }
        else if (s.loc === 'bottom') { y = mediaSize.height - GAP - h / 2; below = false; }
        else if (!bars[s.x]) continue;
        else if (s.loc === 'abovebar') { y = c.y(bars[s.x].h) - GAP - h / 2; below = false; }
        else { y = c.y(bars[s.x].l) + GAP + h / 2; below = true; }
        if (s.shape === 'char') {
          g.font = `${Math.round(w * 1.5)}px ${FONT}`;
          g.fillStyle = s.color;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(s.char ?? '•', x, y);
        } else drawShape(g, s.shape, x, y, w, h, s.color);
        if (s.text) {
          g.font = `${s.size === 'tiny' ? 9 : 10}px ${FONT}`;
          g.fillStyle = s.textcolor ?? s.color;
          g.textAlign = 'center';
          g.textBaseline = below ? 'top' : 'bottom';
          g.fillText(s.text, x, below ? y + h / 2 + 2 : y - h / 2 - 2);
        }
      }
      // etiquetas
      for (const lb of o.labels ?? []) {
        if (lb.x < c.from - 30 || lb.x > c.to + 30) continue;
        this.drawLabel(g, c, bars, lb);
      }
      g.restore();
    });
  }

  drawLabel(g, c, bars, lb) {
    const x = c.x(lb.x);
    if (x === null) return;
    let y;
    const bar = bars[Math.min(lb.x, bars.length - 1)];
    if (lb.yloc === 'abovebar') y = bar ? c.y(bar.h) - GAP : null;
    else if (lb.yloc === 'belowbar') y = bar ? c.y(bar.l) + GAP : null;
    else y = c.y(lb.y);
    if (y === null || y === undefined) return;

    const px = LABEL_PX[lb.size] ?? 12;
    if (typeof lb.style === 'string' && lb.style.startsWith('shape:')) {
      // label.style_circle, _triangleup, _xcross…: la forma en el punto y el texto encima
      const w = px * 0.9;
      drawShape(g, lb.style.slice(6), x, y, w, w * 0.8, lb.color);
      if (lb.text) {
        g.font = `${px}px ${FONT}`;
        g.fillStyle = lb.textcolor;
        g.textAlign = 'center';
        g.textBaseline = 'bottom';
        String(lb.text).split('\n').reverse().forEach((s, k) => g.fillText(s, x, y - w / 2 - 2 - k * px * 1.2));
      }
      return;
    }
    g.font = `${px}px ${FONT}`;
    const lines = String(lb.text).split('\n');
    const lh = Math.round(px * 1.3);
    const tw = Math.max(...lines.map((s) => g.measureText(s).width));
    const padX = 5, padY = 3, arrow = 5;
    const w = tw + padX * 2, h = lines.length * lh + padY * 2;
    const transparent = isTransparent(lb.color);

    // caja (x,y = esquina sup. izquierda)
    let bx, by;
    switch (lb.style) {
      case 'label_left': bx = x; by = y - h / 2; break;
      case 'label_right': bx = x - w; by = y - h / 2; break;
      case 'label_up': bx = x - w / 2; by = y + arrow; break;
      case 'label_down': bx = x - w / 2; by = y - arrow - h; break;
      default: bx = x - w / 2; by = y - h / 2; // center / none
    }
    if (!transparent && lb.style !== 'none') {
      g.fillStyle = lb.color;
      roundRect(g, bx, by, w, h, 3);
      g.fill();
      g.beginPath();
      if (lb.style === 'label_up') { g.moveTo(x, y); g.lineTo(x - arrow, by + 0.5); g.lineTo(x + arrow, by + 0.5); }
      else if (lb.style === 'label_down') { g.moveTo(x, y); g.lineTo(x - arrow, by + h - 0.5); g.lineTo(x + arrow, by + h - 0.5); }
      else if (lb.style === 'label_left') { g.moveTo(x - arrow, y); g.lineTo(x + 0.5, y - arrow); g.lineTo(x + 0.5, y + arrow); }
      g.closePath();
      g.fill();
    }
    g.fillStyle = lb.textcolor;
    g.textBaseline = 'middle';
    const align = lb.textalign === 'left' ? 'left' : lb.textalign === 'right' ? 'right' : 'center';
    g.textAlign = lb.style === 'label_left' ? 'left' : lb.style === 'label_right' ? 'right' : align;
    const tx = g.textAlign === 'left' ? bx + padX : g.textAlign === 'right' ? bx + w - padX : bx + w / 2;
    lines.forEach((s, k) => g.fillText(s, tx, by + padY + lh * k + lh / 2));
  }
}

function drawShape(g, shape, x, y, w, h, color) {
  g.fillStyle = color;
  g.strokeStyle = color;
  g.beginPath();
  switch (shape) {
    case 'triangleup': g.moveTo(x, y - h / 2); g.lineTo(x - w / 2, y + h / 2); g.lineTo(x + w / 2, y + h / 2); break;
    case 'triangledown': g.moveTo(x, y + h / 2); g.lineTo(x - w / 2, y - h / 2); g.lineTo(x + w / 2, y - h / 2); break;
    case 'circle': g.arc(x, y, w / 2.4, 0, Math.PI * 2); break;
    case 'diamond': g.moveTo(x, y - w / 2); g.lineTo(x + w / 2, y); g.lineTo(x, y + w / 2); g.lineTo(x - w / 2, y); break;
    case 'square': g.rect(x - w / 2.6, y - w / 2.6, w / 1.3, w / 1.3); break;
    case 'arrowup': g.moveTo(x, y - h); g.lineTo(x - w / 2, y); g.lineTo(x - w / 5, y); g.lineTo(x - w / 5, y + h / 1.5); g.lineTo(x + w / 5, y + h / 1.5); g.lineTo(x + w / 5, y); g.lineTo(x + w / 2, y); break;
    case 'arrowdown': g.moveTo(x, y + h); g.lineTo(x - w / 2, y); g.lineTo(x - w / 5, y); g.lineTo(x - w / 5, y - h / 1.5); g.lineTo(x + w / 5, y - h / 1.5); g.lineTo(x + w / 5, y); g.lineTo(x + w / 2, y); break;
    case 'flag': g.rect(x - w / 2, y - h / 2, 1.5, h); g.moveTo(x - w / 2 + 1.5, y - h / 2); g.lineTo(x + w / 2, y - h / 4); g.lineTo(x - w / 2 + 1.5, y); break;
    case 'cross': {
      const r = w / 2.2;
      g.lineWidth = 1.6;
      g.moveTo(x - r, y); g.lineTo(x + r, y); g.moveTo(x, y - r); g.lineTo(x, y + r);
      g.stroke();
      return;
    }
    case 'xcross': {
      const r = w / 2.4;
      g.lineWidth = 1.6;
      g.moveTo(x - r, y - r); g.lineTo(x + r, y + r); g.moveTo(x + r, y - r); g.lineTo(x - r, y + r);
      g.stroke();
      return;
    }
    default: g.arc(x, y, w / 2.4, 0, Math.PI * 2);
  }
  g.closePath();
  g.fill();
}

function isTransparent(col) {
  if (!col) return true;
  const m = /rgba\([^)]*,\s*([\d.]+)\)$/.exec(col);
  return m ? Number(m[1]) === 0 : false;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Tabla de Pine (table.new) como HTML sobre el panel. */
export function renderTable(el, table, rightOffset) {
  if (!table) { el.hidden = true; return; }
  el.hidden = false;
  const pos = table.position.toLowerCase();
  el.style.top = pos.includes('top') ? '6px' : '';
  el.style.bottom = pos.includes('bottom') ? '30px' : '';
  el.style.right = pos.includes('right') ? `${rightOffset + 8}px` : '';
  el.style.left = pos.includes('left') ? '8px' : '';
  el.style.fontSize = `${TABLE_PX[table.size] ?? 13}px`;
  el.style.setProperty('--tb-border', table.border);
  el.innerHTML = `<table>${table.rows
    .map((r) => `<tr>${r.map((c) => `<td style="color:${c.color};${c.bg ? `background:${c.bg}` : ''}">${escapeHtml(c.text)}</td>`).join('')}</tr>`)
    .join('')}</table>`;
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
