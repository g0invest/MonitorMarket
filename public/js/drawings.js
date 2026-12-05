// Herramientas de dibujo: almacén por símbolo (servidor) + capa interactiva por panel.
// Tipos: hline, hray, vline, trend, arrow, rect, brush (pincel: trazo libre), fib (retroceso de Fibonacci) y medición: pricerange, daterange,
// datepricerange (se guardan) y measure (regla temporal: desaparece con el siguiente clic, como en TradingView).
// Estilos por defecto importados de la configuración de TradingView del usuario (2026-12-03).
// Predeterminados propios → data/state/drawdefaults.json · Plantillas con nombre → data/state/drawtemplates.json
import { t as tr } from './i18n.js';
import { TF_MS, toChartTime, fromChartTime, crosshairLabel, logicalX } from './time.js';
import { openSettings, popMenu, colorPicker } from './settings.js';
import { ask, confirmBox } from './dialog.js';

const FONT = "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif";
const HIT = 6;
const HANDLE = 5;
const MAGNET_PX = 14;
const DASH = { solid: [], dashed: [6, 4], dotted: [1, 3] };
const STYLE_OPTS = [['solid', '────  Sólida'], ['dashed', '– – –  Discontinua'], ['dotted', '·······  Punteada']];
const WIDTH_OPTS = [1, 2, 3, 4].map((w) => [w, `${w} px`]);
const H_OPTS = [['left', 'Izquierda'], ['center', 'Centro'], ['right', 'Derecha']];
const V_OPTS = [['top', 'Arriba'], ['middle', 'Medio'], ['bottom', 'Abajo']];
const pick = (opts, v, d) => (opts.some(([k]) => k === v) ? v : d);

// Niveles de Fibonacci que el usuario tenía en TradingView: se guardan como plantilla «Mis niveles» (ya no son el predeterminado).
const FIB_LEVELS_TV = [
  [0, true, 'rgba(255,255,255,0.6)'], [0.236, false, 'rgba(242,54,69,0.5)'], [0.382, false, 'rgba(0,255,10,1)'],
  [0.5, true, 'rgba(255,229,0,1)'], [0.618, true, 'rgba(0,255,10,1)'], [0.705, true, 'rgba(0,255,10,1)'],
  [1, true, 'rgba(255,255,255,0.6)'], [0.786, false, 'rgba(255,0,0,1)'], [0.66, true, 'rgba(0,68,255,1)'],
  [1.618, false, 'rgba(156,39,176,0.5)'], [1.66, false, 'rgba(156,39,176,0.5)'], [1.272, false, '#FF9800'],
  [1.414, false, '#F23645'], [2.272, false, '#FF9800'], [2.414, false, '#4caf50'], [2, false, '#089981'],
  [3, false, '#00bcd4'], [3.272, false, '#787B86'], [3.414, false, '#2962FF'], [4, false, '#F23645'],
  [4.272, false, '#9c27b0'], [4.414, false, '#e91e63'], [4.618, false, '#FF9800'], [4.764, false, '#089981'],
].map(([coeff, visible, color]) => ({ coeff, visible, color }));
const FIB_TV = {
  levels: FIB_LEVELS_TV, showCoeffs: true, showPrices: false, coeffsAsPercents: false, fillOn: false, fillOpacity: 6, extendRight: false, extendLeft: false,
  reverse: false, labelsLeft: false, labelFontSize: 10, trendVisible: true, trendColor: '#787B86', trendWidth: 1, trendStyle: 'dashed', width: 1, style: 'dashed',
};

/** Predeterminado = un dibujo en blanco: color blanco, sin texto, sin adornos. Los estilos propios van en plantillas. */
const W = 'rgba(255,255,255,1)';
const TXT = { textColor: W, fontSize: 12, bold: false, italic: false };
const FIB_STD = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618].map((coeff) => ({ coeff, visible: coeff <= 1, color: W }));
const BUILTIN = {
  hline: { name: 'Línea horizontal', points: 1, color: W, width: 1, style: 'solid', showPrice: true, ...TXT, textH: 'right', textV: 'middle' },
  hray: { name: 'Rayo horizontal', points: 1, color: W, width: 1, style: 'solid', showPrice: true, ...TXT, textH: 'right', textV: 'middle' },
  vline: { name: 'Línea vertical', points: 1, color: W, width: 1, style: 'solid', ...TXT, textH: 'right', textV: 'top' },
  trend: { name: 'Línea de tendencia', points: 2, color: W, width: 1, style: 'solid', extend: false, ...TXT, textH: 'center', textV: 'top' },
  rect: { name: 'Rectángulo', points: 2, color: W, width: 1, style: 'solid', fillOn: true, fill: 'rgba(255,255,255,0.1)', midLine: false, midColor: W, extend: false, ...TXT, textH: 'center', textV: 'top' },
  fib: {
    name: 'Retroceso de Fibonacci', points: 2, levels: FIB_STD, showCoeffs: true, showPrices: true, coeffsAsPercents: false,
    fillOn: false, fillOpacity: 6, extendRight: false, extendLeft: false, reverse: false, labelsLeft: false, labelFontSize: 10,
    trendVisible: true, trendColor: W, trendWidth: 1, trendStyle: 'dashed', width: 1, style: 'solid',
  },
};
const RANGE_STYLE = { points: 2, color: W, width: 1, style: 'solid', fillOn: true, fill: 'rgba(255,255,255,0.1)' };
Object.assign(BUILTIN, {
  arrow: { name: 'Flecha', points: 2, color: W, width: 1, style: 'solid', ...TXT, textH: 'center', textV: 'top' },
  brush: { name: 'Pincel', points: 0, color: W, width: 2, style: 'solid' },
  // flecha de secuencia (como «Trayectoria» de TradingView): clic en cada punto, doble clic / Enter / clic derecho termina
  path: { name: 'Flecha de secuencia', points: 2, multi: true, color: W, width: 1, style: 'solid', arrowEnd: true },
  triangle: { name: 'Triángulo', points: 3, color: W, width: 1, style: 'solid', fillOn: true, fill: 'rgba(255,255,255,0.1)' },
  // canal paralelo: 1.º y 2.º punto = línea base; el 3.º fija la paralela
  channel: { name: 'Canal paralelo', points: 3, color: W, width: 1, style: 'solid', fillOn: true, fill: 'rgba(255,255,255,0.1)', midLine: true, midColor: 'rgba(255,255,255,0.5)', extendLeft: false, extendRight: false },
  pricerange: { name: 'Rango de precios', ...RANGE_STYLE },
  daterange: { name: 'Rango de velas', ...RANGE_STYLE },
  datepricerange: { name: 'Rango de fechas y precios', ...RANGE_STYLE },
  measure: { name: 'Regla', ...RANGE_STYLE },
});
// Posición larga / corta (como TradingView): puntos = entrada (inicio), objetivo y stop (los dos en el borde derecho).
// Un clic la crea con R/B 2:1; la cantidad sale del tamaño de la cuenta y del % de riesgo.
const POS_STYLE = { points: 1, color: 'rgba(120,123,134,1)', width: 1, style: 'solid', profitFill: 'rgba(8,153,129,0.22)', lossFill: 'rgba(242,54,69,0.22)', account: 1000, riskPct: 1, showStats: true, posTarget: true, posStop: true, posRR: true, posState: true, posHover: false };
Object.assign(BUILTIN, {
  long: { name: 'Posición larga', position: 1, ...POS_STYLE },
  short: { name: 'Posición corta', position: -1, ...POS_STYLE },
});
export const POSITIONS = new Set(['long', 'short']);
const POS_KEYS = ['profitFill', 'lossFill', 'account', 'riskPct', 'posTarget', 'posStop', 'posRR', 'posState', 'posHover'];
/** Etiquetas de la posición (las antiguas con «showStats: false» las tenían todas ocultas). */
const posLabels = (d) => {
  const on = (k) => d.showStats !== false && d[k] !== false;
  return { target: on('posTarget'), stop: on('posStop'), rr: on('posRR'), state: on('posState'), hover: d.posHover === true };
};
/** Herramientas que se sueltan solas al colocarlas (para poner otra hay que volver a elegirla). */
export const ONE_SHOT = new Set(['long', 'short', 'channel', 'rect', 'triangle', 'fib', 'pricerange', 'daterange', 'datepricerange']);
/** Dibujos de medición (caja con Δ precio / velas / tiempo). */
export const RANGES = new Set(['pricerange', 'daterange', 'datepricerange', 'measure']);
export const TOOLS = structuredClone(BUILTIN);
const styleOf = (d) => { const { id, type, points, name, locked, multi, position, ...rest } = d; return structuredClone(rest); };
/** Dibujos que admiten alertas en el servidor (server/alerts.js · drawingLevel). */
export const ALERTABLE = new Set(['hline', 'hray', 'vline', 'trend', 'arrow', 'rect', 'fib', 'channel', 'pricerange', 'daterange', 'datepricerange']);
const alertOp = (t) => (t === 'rect' || t === 'channel' || RANGES.has(t) ? 'enter' : t === 'vline' ? 'time' : 'cross');

// Predeterminado de cada herramienta: el del sistema (dibujo en blanco) o el que guarde el usuario (data/state/drawdefaults.json,
// solo estilo: el texto va en las plantillas con nombre). Los dibujos nuevos salen con él.
let userDefaults = {};
fetch('/api/state/drawdefaults').then((r) => r.json()).then((saved) => {
  // formato v2 {_v:2, tipos…}; uno antiguo (sin _v) se ignora: era el estilo de TradingView, ya no el predeterminado
  if (saved && typeof saved === 'object' && saved._v === 2) {
    userDefaults = saved;
    for (const [k, v] of Object.entries(saved)) if (TOOLS[k] && v && typeof v === 'object') Object.assign(TOOLS[k], structuredClone(v));
  }
}).catch(() => {});
export const hasUserDefault = (type) => !!userDefaults[type];
function saveDefault(type, style) {
  style = structuredClone(style);
  delete style.text; delete style.locked;
  userDefaults = { ...userDefaults, _v: 2, [type]: style };
  TOOLS[type] = { ...structuredClone(BUILTIN[type]), ...structuredClone(style) };
  putState('drawdefaults', userDefaults);
}
function resetDefault(type) {
  const { [type]: _, ...rest } = userDefaults;
  userDefaults = { ...rest, _v: 2 };
  TOOLS[type] = structuredClone(BUILTIN[type]);
  putState('drawdefaults', userDefaults);
}

// Plantillas con nombre del usuario
let templates = {}; // type -> {nombre: estilo}
const putState = (key, body) => fetch(`/api/state/${key}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
export const templatesLoaded = fetch('/api/state/drawtemplates').then((r) => r.json()).then((t) => {
  if (t && typeof t === 'object') templates = t;
  // v2: el predeterminado pasa a ser en blanco → los niveles de Fibonacci de TradingView se conservan como plantilla
  if (!templates._v) {
    templates._v = 2;
    if (!templates.fib?.['Mis niveles']) templates.fib = { ...(templates.fib ?? {}), 'Mis niveles': structuredClone(FIB_TV) };
    putState('drawtemplates', templates);
  }
}).catch(() => {});
function saveTemplate(type, name, style) {
  delete style.locked;
  templates[type] = { ...(templates[type] ?? {}), [name]: style };
  putState('drawtemplates', templates);
}
function deleteTemplate(type, name) {
  if (!templates[type]) return;
  delete templates[type][name];
  if (activeTpl[type] === name) setActiveTemplate(type, null);
  putState('drawtemplates', templates);
}

// Plantilla con la que se crean los dibujos nuevos de cada herramienta (clic derecho en la barra izquierda)
const activeTpl = JSON.parse(localStorage.getItem('cm.activeTpl') || '{}');
export const templateNames = (type) => Object.keys(templates[type] ?? {});
export const templateStyle = (type, name) => templates[type]?.[name] ?? null;
export const activeTemplate = (type) => (templates[type]?.[activeTpl[type]] ? activeTpl[type] : null);
export function setActiveTemplate(type, name) {
  if (name) activeTpl[type] = name; else delete activeTpl[type];
  localStorage.setItem('cm.activeTpl', JSON.stringify(activeTpl));
}
/** Estilo (y texto) de un dibujo nuevo: la plantilla activa de esa herramienta o el predeterminado. */
const newStyle = (type, tpl) => {
  const name = tpl !== undefined ? tpl : activeTemplate(type); // tpl: plantilla elegida en la barra de favoritos
  return { text: '', ...clone(styleOf(TOOLS[type])), ...(name && templates[type]?.[name] ? clone(templates[type][name]) : {}) };
};

// ═══════════ Almacén (compartido por todos los paneles) ═══════════
const cache = new Map();
const loading = new Map();
const subs = new Map();
const timers = new Map();
const undoStack = new Map();
const redoStack = new Map();
const anySubs = new Set();

// Cuándo se hizo cada paso: el historial de cada gráfico (vista, activo, indicadores…) y el de los dibujos se mezclan
// por orden. `tick()` es un reloj que siempre avanza (dos pasos en el mismo milisegundo no empatan).
let clock = 0;
export const tick = () => (clock = Math.max(clock + 1, Date.now()));
const undoTimes = new Map();
const redoTimes = new Map();
const editSubs = new Set();
function pushUndo(symbol, json, at = tick()) {
  const u = undoStack.get(symbol) ?? [];
  const t = undoTimes.get(symbol) ?? [];
  u.push(json);
  t.push(at);
  if (u.length > 100) { u.shift(); t.shift(); }
  undoStack.set(symbol, u);
  undoTimes.set(symbol, t);
}

export const DrawingStore = {
  load(symbol) {
    if (cache.has(symbol)) return Promise.resolve(cache.get(symbol));
    if (!loading.has(symbol)) {
      loading.set(symbol, fetch(`/api/drawings?symbol=${encodeURIComponent(symbol)}`).then((r) => r.json()).then((list) => {
        cache.set(symbol, Array.isArray(list) ? list : []);
        loading.delete(symbol);
        notify(symbol);
        return cache.get(symbol);
      }).catch(() => { cache.set(symbol, []); loading.delete(symbol); return []; }));
    }
    return loading.get(symbol);
  },
  list: (symbol) => cache.get(symbol) ?? [],
  subscribe(symbol, fn) {
    if (!subs.has(symbol)) subs.set(symbol, new Set());
    subs.get(symbol).add(fn);
    return () => subs.get(symbol)?.delete(fn);
  },
  /** Reemplaza la lista. `beforeJson`: foto previa para deshacer (por defecto, la actual). null = sin foto. */
  replace(symbol, list, beforeJson = JSON.stringify(cache.get(symbol) ?? [])) {
    if (beforeJson !== null) pushUndo(symbol, beforeJson);
    redoStack.delete(symbol); // un cambio nuevo invalida lo que se podía rehacer
    redoTimes.delete(symbol);
    editSubs.forEach((fn) => fn(symbol));
    cache.set(symbol, list);
    notify(symbol);
    save(symbol);
  },
  /** Aviso en vivo a los demás paneles del mismo símbolo (arrastre), sin guardar. */
  touch: (symbol) => notify(symbol),
  undo(symbol) {
    const u = undoStack.get(symbol);
    if (!u?.length) return false;
    const r = redoStack.get(symbol) ?? [];
    r.push(JSON.stringify(cache.get(symbol) ?? []));
    redoStack.set(symbol, r);
    undoTimes.get(symbol)?.pop();
    redoTimes.set(symbol, [...(redoTimes.get(symbol) ?? []), tick()]);
    cache.set(symbol, JSON.parse(u.pop()));
    notify(symbol);
    save(symbol);
    return true;
  },
  redo(symbol) {
    const r = redoStack.get(symbol);
    if (!r?.length) return false;
    pushUndo(symbol, JSON.stringify(cache.get(symbol) ?? []));
    redoTimes.get(symbol)?.pop();
    cache.set(symbol, JSON.parse(r.pop()));
    notify(symbol);
    save(symbol);
    return true;
  },
  canUndo: (symbol) => !!undoStack.get(symbol)?.length,
  canRedo: (symbol) => !!redoStack.get(symbol)?.length,
  /** Momento del último paso que se puede deshacer / rehacer (0 si no hay). */
  undoAt: (symbol) => undoTimes.get(symbol)?.at(-1) ?? 0,
  redoAt: (symbol) => redoTimes.get(symbol)?.at(-1) ?? 0,
  /** Otra acción del gráfico (mover, zoom, activo…): lo deshecho de los dibujos ya no se puede rehacer. */
  clearRedo(symbol) { if (!redoStack.get(symbol)?.length) return; redoStack.delete(symbol); redoTimes.delete(symbol); notify(symbol); },
  /** Aviso de cada cambio NUEVO en los dibujos (no deshacer / rehacer). */
  onEdit(fn) { editSubs.add(fn); return () => editSubs.delete(fn); },
  /** Aviso de cualquier cambio en cualquier símbolo (botones Deshacer / Rehacer). */
  onAny(fn) { anySubs.add(fn); return () => anySubs.delete(fn); },
};
function notify(symbol) { subs.get(symbol)?.forEach((fn) => fn()); anySubs.forEach((fn) => fn(symbol)); }
function save(symbol) {
  clearTimeout(timers.get(symbol));
  timers.set(symbol, setTimeout(() => {
    fetch(`/api/drawings?symbol=${encodeURIComponent(symbol)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cache.get(symbol) ?? []) })
      .catch((e) => console.warn('dibujos:', e));
  }, 300));
}
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const clone = (o) => JSON.parse(JSON.stringify(o));
const fmtCache = new Map();
const priceFmt = (prec) => {
  if (!fmtCache.has(prec)) fmtCache.set(prec, new Intl.NumberFormat((globalThis.CM_LOCALE || 'es-CO'), { minimumFractionDigits: prec, maximumFractionDigits: prec }));
  return fmtCache.get(prec);
};

// ═══════════ Capa de dibujo de un panel ═══════════
export class DrawingLayer {
  /** @param {any} pane  @param {{getTool:()=>string, setTool:(t:string)=>void, magnet:()=>boolean, hidden:()=>boolean, keep:()=>boolean}} app */
  constructor(pane, app) {
    this.pane = pane;
    this.app = app;
    this.selected = null;
    this.draft = null;
    this.drag = null;
    this.hoverId = null;
    this.mouse = null;
    const self = this;
    this.primitive = {
      attached: ({ requestUpdate }) => { self.requestUpdate = requestUpdate; },
      detached: () => {},
      updateAllViews: () => {},
      paneViews: () => [{ zOrder: () => 'top', renderer: () => ({ draw: (t) => self.draw(t) }) }],
      priceAxisViews: () => self.axisViews(),
      timeAxisViews: () => self.timeViews(),
    };
    pane.candles.attachPrimitive(this.primitive);

    const el = pane.$('.chart');
    this.el = el;
    const opts = { capture: true };
    el.addEventListener('pointerdown', (e) => this.onDown(e), opts);
    el.addEventListener('mousedown', (e) => { if (this.swallow) { e.stopPropagation(); e.preventDefault(); } }, opts);
    el.addEventListener('pointermove', (e) => this.onMove(e), opts);
    el.addEventListener('pointerup', (e) => this.onUp(e), opts);
    el.addEventListener('dblclick', (e) => this.onDbl(e), opts);
    el.addEventListener('contextmenu', (e) => this.onContext(e), opts);
    el.addEventListener('pointerleave', () => { this.mouse = null; if (this.hoverId) { this.hoverId = null; this.refresh(); } });

    // Barra flotante del dibujo seleccionado (como TradingView)
    this.float = document.createElement('div');
    this.float.className = 'draw-float';
    this.float.hidden = true;
    pane.el.append(this.float);
    this.float.addEventListener('pointerdown', (e) => { e.stopPropagation(); if (this.app.getTool() !== 'cursor') this.app.setTool('cursor'); });
    this.placeFloat();
  }

  /** Posición guardada de la barra flotante (fracción del panel, común a todos los gráficos). */
  placeFloat() {
    const pos = JSON.parse(localStorage.getItem('chartlab.floatPos') || 'null');
    if (!pos) return;
    this.float.style.transform = 'none';
    this.float.style.left = `${(pos.x * 100).toFixed(2)}%`;
    this.float.style.top = `${(pos.y * 100).toFixed(2)}%`;
  }
  dragFloat(e) {
    e.preventDefault();
    const box = this.pane.el.getBoundingClientRect();
    const fb = this.float.getBoundingClientRect();
    const dx = e.clientX - fb.left, dy = e.clientY - fb.top;
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const x = Math.min(Math.max(ev.clientX - box.left - dx, 0), box.width - fb.width);
      const y = Math.min(Math.max(ev.clientY - box.top - dy, 0), box.height - fb.height);
      this.float.style.transform = 'none';
      this.float.style.left = `${x}px`;
      this.float.style.top = `${y}px`;
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      const b = this.float.getBoundingClientRect();
      localStorage.setItem('chartlab.floatPos', JSON.stringify({ x: (b.left - box.left) / box.width, y: (b.top - box.top) / box.height }));
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
  }

  setSymbol(symbol) {
    this.unsub?.();
    this.symbol = symbol.replace(/^\w+:/, '').replace(/\.P$/, ''); // los dibujos se comparten entre exchanges (y spot/perpetuo) del mismo ticker
    this.selected = null;
    this.draft = null;
    this.ruler = null;
    this.unsub = DrawingStore.subscribe(this.symbol, () => { this.requestUpdate?.(); this.syncFloat(true); });
    DrawingStore.load(this.symbol);
  }
  destroy() { this.unsub?.(); this.float.remove(); }

  get list() { return DrawingStore.list(this.symbol); }
  refresh() { this.requestUpdate?.(); this.syncFloat(); }

  /** Muestra / actualiza la barra flotante según el dibujo seleccionado. */
  syncFloat(force = false) {
    const d = this.app.hidden() || this.draft ? null : this.list.find((x) => x.id === this.selected);
    if (!d) { this.float.hidden = true; this.float.dataset.id = ''; return; }
    this.float.hidden = false;
    if (!force && this.float.dataset.id === d.id) return;
    this.float.dataset.id = d.id;
    const id = d.id;
    const update = (fn) => DrawingStore.replace(this.symbol, this.list.map((q) => (q.id === id ? fn(clone(q)) : q)));
    const isFib = d.type === 'fib';
    this.float.innerHTML = `
      <span class="df-grip" title="Arrastra para mover la barra · ${TOOLS[d.type].name}">⋮⋮</span>
      ${isFib ? '' : `<button class="df-color" title="Color de la línea"><i style="background:${d.color}"></i></button>`}
      <select class="df-width" title="Grosor">${[1, 2, 3, 4].map((w) => `<option value="${w}" ${w === d.width ? 'selected' : ''}>${w}px</option>`).join('')}</select>
      <select class="df-style" title="Tipo de línea">${Object.entries({ solid: '———', dashed: '- - -', dotted: '·····' }).map(([k, v]) => `<option value="${k}" ${k === d.style ? 'selected' : ''}>${v}</option>`).join('')}</select>
      ${isFib || RANGES.has(d.type) ? '' : '<button class="df-text" title="Texto">T</button>'}
      <span class="df-sep"></span>
      <button class="df-tpl" title="Plantillas"><svg viewBox="0 0 18 18"><rect x="3" y="3" width="5" height="5" rx="1"/><rect x="10" y="3" width="5" height="5" rx="1"/><rect x="3" y="10" width="5" height="5" rx="1"/><path d="M12.5 10v5M10 12.5h5"/></svg><svg class="chev" viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3"/></svg></button>
      <button class="df-cfg" title="Configuración"><svg viewBox="0 0 18 18"><circle cx="9" cy="9" r="2.4"/><path d="M9 1.8v2.1M9 14.1v2.1M1.8 9h2.1M14.1 9h2.1M3.9 3.9l1.5 1.5M12.6 12.6l1.5 1.5M3.9 14.1l1.5-1.5M12.6 5.4l1.5-1.5"/></svg></button>
      ${!ALERTABLE.has(d.type) ? '' : '<button class="df-alert" title="Añadir alerta"><svg viewBox="0 0 18 18"><circle cx="9" cy="10" r="5.3"/><path d="M9 7v3.2H6.8M2.6 5.4l2.6-2.5M15.4 5.4l-2.6-2.5"/></svg></button>'}
      <button class="df-lock ${d.locked ? 'on' : ''}" title="${d.locked ? 'Desbloquear' : 'Bloquear'}">${d.locked ? '<svg viewBox="0 0 18 18"><rect x="4" y="8" width="10" height="7.5" rx="1.3"/><path d="M6.2 8V5.8a2.8 2.8 0 0 1 5.6 0V8"/></svg>' : '<svg viewBox="0 0 18 18"><rect x="4" y="8" width="10" height="7.5" rx="1.3"/><path d="M6.2 8V5.8a2.8 2.8 0 0 1 5.4-1"/></svg>'}</button>
      <button class="df-clone" title="Clonar"><svg viewBox="0 0 18 18"><rect x="6" y="6" width="9" height="9" rx="1.3"/><path d="M12 6V4.3A1.3 1.3 0 0 0 10.7 3H4.3A1.3 1.3 0 0 0 3 4.3v6.4A1.3 1.3 0 0 0 4.3 12H6"/></svg></button>
      <button class="df-del" title="Eliminar (Supr)"><svg viewBox="0 0 18 18"><path d="M3 5h12M7.2 5V3.4h3.6V5M4.6 5l.8 10h7.2l.8-10M7.6 7.6v5M10.4 7.6v5"/></svg></button>`;
    const $ = (s) => this.float.querySelector(s);
    this.placeFloat();
    $('.df-grip').onpointerdown = (e) => this.dragFloat(e);
    $('.df-grip').ondblclick = () => { localStorage.removeItem('chartlab.floatPos'); this.float.style.cssText = ''; };
    if (!isFib) {
      $('.df-color').onclick = (e) => {
        let first = true;
        colorPicker(e.currentTarget, this.list.find((q) => q.id === id)?.color ?? '#fff', (c) => {
          $('.df-color i').style.background = c;
          DrawingStore.replace(this.symbol, this.list.map((q) => (q.id === id ? { ...q, color: c } : q)), first ? JSON.stringify(this.list) : null);
          first = false;
        });
      };
      if ($('.df-text')) $('.df-text').onclick = () => { const cur = this.list.find((q) => q.id === id); ask('Texto del dibujo', { value: cur?.text ?? '', placeholder: 'p. ej. FLOOR' }).then((t) => { if (t !== null) update((q) => ({ ...q, text: t })); }); };
    }
    $('.df-width').onchange = (e) => update((q) => ({ ...q, width: Number(e.target.value) }));
    $('.df-style').onchange = (e) => update((q) => ({ ...q, style: e.target.value }));
    $('.df-cfg').onclick = () => this.openStyle(id);
    if ($('.df-alert')) $('.df-alert').onclick = () => this.app.alert?.({ kind: 'drawing', drawingId: id, symbol: this.pane.symbol, tf: this.pane.tf, op: alertOp(d.type), fibLevel: d.type === 'fib' ? 0.5 : undefined });
    $('.df-lock').onclick = () => update((q) => ({ ...q, locked: !q.locked }));
    $('.df-clone').onclick = () => { const c = { ...clone(this.list.find((q) => q.id === id)), id: uid(), locked: false }; c.points = c.points.map((q) => ({ ...q, t: this.shiftT(c, q.t, 3) })); this.selected = c.id; DrawingStore.replace(this.symbol, [...this.list, c]); };
    $('.df-del').onclick = () => { this.selected = id; this.deleteSelected(); this.refresh(); };
    $('.df-tpl').onclick = (e) => {
      const cur = () => this.list.find((q) => q.id === id);
      this.templateMenu(e.currentTarget, d.type, () => styleOf(cur()), (style) => update((q) => ({ ...q, ...clone(style) })));
    };
  }

  /**
   * Menú de plantillas (igual en la barra flotante y en el diálogo, como en TradingView):
   * guardar como… · aplicar predeterminado (dibujo en blanco) · plantillas guardadas con ✕ para borrarlas.
   */
  templateMenu(anchor, type, getStyle, applyStyle) {
    const r = anchor.getBoundingClientRect();
    const names = templateNames(type);
    popMenu(r.left, r.bottom + 4, [
      { label: 'Guardar plantilla como…', onClick: async () => {
        const style = getStyle();
        const n = (await ask('Guardar plantilla', { label: `Nombre (${TOOLS[type].name})`, ok: 'Guardar', placeholder: 'p. ej. FLOOR' }))?.trim();
        if (!n) return;
        if (templates[type]?.[n] && !(await confirmBox(`Ya existe la plantilla «${n}». ¿Reemplazarla?`, { title: 'Guardar plantilla', ok: 'Reemplazar' }))) return;
        saveTemplate(type, n, style);
        this.app.templatesChanged?.();
      } },
      '-',
      { label: `Aplicar predeterminado <span class="muted">${hasUserDefault(type) ? 'el tuyo' : 'del sistema'}</span>`, onClick: () => applyStyle({ text: '', ...styleOf(TOOLS[type]) }) },
      { label: 'Guardar como predeterminado', onClick: () => {
        saveDefault(type, getStyle());
        this.app.templatesChanged?.();
        this.app.toast?.('Predeterminado guardado', `Los nuevos «${TOOLS[type].name}» saldrán con este estilo (el texto no se incluye: para eso, las plantillas).`);
      } },
      { label: 'Restablecer predeterminado del sistema', disabled: !hasUserDefault(type), onClick: () => {
        resetDefault(type);
        applyStyle({ text: '', ...styleOf(TOOLS[type]) });
        this.app.templatesChanged?.();
      } },
      ...(names.length ? ['-', ...names.map((n) => ({
        label: escapeHtml(n), cls: 'tpl-it', onClick: () => applyStyle(clone(templates[type][n])), delTitle: 'Borrar la plantilla',
        del: async () => { if (await confirmBox(`¿Borrar la plantilla «${n}»?`, { title: 'Borrar plantilla', ok: 'Borrar', danger: true })) { deleteTemplate(type, n); this.app.templatesChanged?.(); } },
      }))] : []),
    ]);
  }

  // ---------- coordenadas ----------
  tfMs() { return TF_MS[this.pane.tf]; }
  tToL(t) {
    const b = this.pane.bars, n = b.length, ms = this.tfMs();
    if (!n) return null;
    if (t >= b[n - 1].t) return n - 1 + (t - b[n - 1].t) / ms;
    if (t < b[0].t) return (t - b[0].t) / ms;
    let lo = 0, hi = n - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (b[m].t <= t) lo = m; else hi = m - 1; }
    return lo + Math.min(0.999, (t - b[lo].t) / ms);
  }
  lToT(l) {
    const b = this.pane.bars, n = b.length, ms = this.tfMs();
    const k = Math.round(l);
    if (k >= n - 1) return b[n - 1].t + (k - (n - 1)) * ms;
    if (k < 0) return b[0].t + k * ms;
    return b[k].t;
  }
  /** Como lToT pero conserva la fracción de vela (trazos del pincel). */
  lToTf(l) {
    const b = this.pane.bars, n = b.length, ms = this.tfMs();
    if (l >= n - 1 || l < 0) return Math.round(l >= n - 1 ? b[n - 1].t + (l - (n - 1)) * ms : b[0].t + l * ms);
    const k = Math.floor(l);
    return Math.round(b[k].t + (l - k) * ms);
  }
  /** Desplaza un punto dl velas (el pincel conserva la forma exacta). */
  shiftT(d, t, dl) {
    if (!dl) return t;
    if (d.type === 'brush') return this.lToTf(this.tToL(t) + dl);
    const k = Math.floor(this.tToL(t) + 1e-9);
    return this.lToT(k + dl) + (t - this.lToT(k));
  }
  /** Punto libre bajo el ratón (sin imán ni redondeo a la vela). */
  freePoint(x, y) {
    const l = this.pane.chart.timeScale().coordinateToLogical(x), p = this.pane.candles.coordinateToPrice(y);
    return l === null || p === null ? null : { t: this.lToTf(l), p: Number(p.toPrecision(10)) };
  }
  xOf(t) { return logicalX(this.pane.chart.timeScale(), this.tToL(t)); }
  yOf(p) { return this.pane.candles.priceToCoordinate(p); }
  pointAt(x, y, useMagnet = this.app.magnet()) {
    const l = this.pane.chart.timeScale().coordinateToLogical(x);
    if (l === null) return null;
    const k = Math.round(l);
    let p = this.pane.candles.coordinateToPrice(y);
    if (p === null) return null;
    const bar = this.pane.bars[k];
    if (useMagnet && bar) {
      let best = null, bd = Infinity;
      for (const v of [bar.o, bar.h, bar.l, bar.c]) { const d = Math.abs(this.yOf(v) - y); if (d < bd) { bd = d; best = v; } }
      if (bd <= MAGNET_PX) p = best;
    }
    return { t: this.lToT(k), p: roundPrice(p, this.pane.precision ?? 2) };
  }
  local(e) {
    const r = this.el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  inMainArea({ x, y }) {
    const w = this.el.clientWidth - this.pane.chart.priceScale('right').width();
    const h = this.pane.chart.panes()[0].getHeight();
    return x >= 0 && x < w && y >= 0 && y < h;
  }

  // ---------- eventos ----------
  onDown(e) {
    if (e.button !== 0 || e.altKey) return;
    const m = this.local(e);
    if (!this.inMainArea(m)) return;
    document.querySelectorAll('.menu.pop-menu').forEach((x) => x.remove());
    // la regla se quita con el siguiente clic (como en TradingView)
    if (this.ruler && !this.draft) { this.ruler = null; this.stop(e); this.refresh(); if (this.app.getTool() === 'measure') this.app.setTool('cursor'); return; }
    let tool = this.app.getTool();
    // Mayús + clic en una zona vacía = regla
    if (tool === 'cursor' && e.shiftKey && !this.draft && !(this.app.hidden() ? null : this.hitTest(m.x, m.y))) tool = 'measure';
    if (tool !== 'cursor') {
      const pt = this.pointAt(m.x, m.y);
      if (!pt) return;
      this.stop(e);
      if (this.draft) { this.draftClick(pt, m, e.shiftKey); return; }
      if (tool === 'brush') {
        const fp = this.freePoint(m.x, m.y);
        if (!fp) return;
        this.draft = { id: uid(), type: 'brush', points: [fp], ...newStyle('brush', this.app.tplOverride?.('brush')) };
        this.draftStart = m;
        this.brushLast = m;
        this.el.setPointerCapture(e.pointerId);
        this.refresh();
        return;
      }
      const d = { id: uid(), type: tool, points: [pt], ...newStyle(tool, this.app.tplOverride?.(tool)) };
      if (POSITIONS.has(tool)) d.points = this.positionPoints(pt, TOOLS[tool].position);
      if (TOOLS[tool].points === 1) { this.add(d); return; } // la herramienta sigue activa: clic derecho la cancela
      d.points.push({ ...pt });
      this.draft = d;
      this.draftStart = m;
      this.el.setPointerCapture(e.pointerId);
      this.refresh();
      return;
    }
    if (this.app.hidden()) return;
    const hit = this.hitTest(m.x, m.y);
    if (!hit) {
      if (this.selected) { this.selected = null; this.refresh(); }
      return;
    }
    this.stop(e);
    let target = hit.d;
    const before = JSON.stringify(this.list);
    // Ctrl + arrastrar = clonar (como TradingView)
    if ((e.ctrlKey || e.metaKey) && hit.handle < 0) {
      target = { ...clone(hit.d), id: uid(), locked: false };
      DrawingStore.replace(this.symbol, [...this.list, target], null);
    }
    this.selected = target.id;
    this.syncFloat(true);
    if (target.locked) { this.refresh(); return; }
    const pt = this.pointAt(m.x, m.y, false);
    this.drag = { id: target.id, handle: target === hit.d ? hit.handle : -1, start: pt, startL: this.pane.chart.timeScale().coordinateToLogical(m.x), orig: clone(target), before, moved: target !== hit.d, m0: m };
    this.el.setPointerCapture(e.pointerId);
    this.refresh();
  }

  /** Puntos iniciales de una posición: riesgo = 6 % del rango visible, objetivo al doble, 20 velas de ancho. */
  positionPoints(pt, dir) {
    const prec = this.pane.precision ?? 2;
    const h = this.pane.chart.panes()[0].getHeight();
    const span = Math.abs((this.pane.candles.coordinateToPrice(0) ?? pt.p) - (this.pane.candles.coordinateToPrice(h) ?? pt.p)) || pt.p * 0.02;
    const risk = span * 0.06;
    const t1 = this.lToT(this.tToL(pt.t) + 20);
    return [{ t: pt.t, p: pt.p }, { t: t1, p: roundPrice(pt.p + dir * risk * 2, prec) }, { t: t1, p: roundPrice(pt.p - dir * risk, prec) }];
  }

  /** Arrastre de un asa de la posición: el objetivo y el stop no cruzan la entrada; el borde derecho es común. */
  dragPosition(d, k, pt) {
    const dir = TOOLS[d.type].position;
    const tick = 10 ** -(this.pane.precision ?? 2);
    const [E, T, S] = d.points;
    if (k === 0) {
      const p = dir > 0 ? Math.min(Math.max(pt.p, S.p + tick), T.p - tick) : Math.max(Math.min(pt.p, S.p - tick), T.p + tick);
      d.points[0] = { t: pt.t < T.t ? pt.t : E.t, p };
      return;
    }
    const t1 = pt.t > E.t ? pt.t : T.t;
    if (k === 1) d.points[1] = { t: t1, p: dir > 0 ? Math.max(pt.p, E.p + tick) : Math.min(pt.p, E.p - tick) };
    else d.points[2] = { t: t1, p: dir > 0 ? Math.min(pt.p, E.p - tick) : Math.max(pt.p, E.p + tick) };
    d.points[k === 1 ? 2 : 1].t = t1;
  }

  /** Índice de la primera vela con tiempo ≥ t (búsqueda binaria). */
  barIndexAt(t) {
    const B = this.pane.bars;
    let lo = 0, hi = B.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (B[m].t < t) lo = m + 1; else hi = m; }
    return lo;
  }

  /** Números de la posición: R/B, cantidad, montos y qué pasó con el precio dentro de su ventana de tiempo. */
  positionStats(d) {
    const dir = TOOLS[d.type].position;
    const [E, T, S] = d.points;
    const risk = Math.abs(E.p - S.p), reward = Math.abs(T.p - E.p);
    const riskAmt = (Number(d.account) || 0) * (Number(d.riskPct) || 0) / 100;
    const qty = risk ? riskAmt / risk : 0;
    const out = { dir, risk, reward, rr: risk ? reward / risk : 0, riskAmt, rewardAmt: qty * reward, qty, tpPct: E.p ? (reward / E.p) * 100 : 0, slPct: E.p ? (risk / E.p) * 100 : 0, status: 'pending' };
    const B = this.pane.bars;
    if (!B.length) return out;
    const end = Math.min(B.length - 1, this.barIndexAt(T.t + 1) - 1);
    let i = this.barIndexAt(E.t);
    for (; i <= end; i++) if (B[i].l <= E.p && B[i].h >= E.p) break; // se activa cuando el precio toca la entrada
    if (i > end) return out;
    out.entryIdx = i;
    for (let j = i; j <= end; j++) {
      const b = B[j];
      const hitS = dir > 0 ? b.l <= S.p : b.h >= S.p, hitT = dir > 0 ? b.h >= T.p : b.l <= T.p;
      if (hitS || hitT) { // las dos en la misma vela: se cuenta el stop (lo prudente)
        Object.assign(out, hitS ? { status: 'loss', exitPrice: S.p, pnl: -riskAmt } : { status: 'win', exitPrice: T.p, pnl: out.rewardAmt });
        out.exitIdx = j;
        return out;
      }
    }
    const last = B[end];
    Object.assign(out, { status: end === B.length - 1 ? 'open' : 'closed', exitIdx: end, exitPrice: last.c, pnl: (last.c - E.p) * dir * qty });
    return out;
  }

  drawPosition(g, d, P, nf, active = false) {
    const [e, t, s] = P;
    const x0 = Math.min(e.x, t.x), x1 = Math.max(e.x, t.x), w = Math.max(1, x1 - x0);
    const st = this.positionStats(d);
    g.setLineDash([]);
    g.fillStyle = d.profitFill; g.fillRect(x0, Math.min(e.y, t.y), w, Math.abs(t.y - e.y));
    g.fillStyle = d.lossFill; g.fillRect(x0, Math.min(e.y, s.y), w, Math.abs(s.y - e.y));
    // recorrido del precio desde la entrada hasta la salida (o la última vela)
    if (st.entryIdx !== undefined) {
      const xa = this.pane.chart.timeScale().logicalToCoordinate(st.entryIdx), xb = this.pane.chart.timeScale().logicalToCoordinate(st.exitIdx);
      const yb = this.yOf(st.exitPrice);
      if (xa !== null && xb !== null && yb !== null) {
        const good = (st.exitPrice - d.points[0].p) * st.dir >= 0;
        g.fillStyle = good ? withAlpha(d.profitFill, Math.min(1, alphaOf(d.profitFill) + 0.18)) : withAlpha(d.lossFill, Math.min(1, alphaOf(d.lossFill) + 0.18));
        g.fillRect(Math.max(x0, xa), Math.min(e.y, yb), Math.max(1, Math.min(x1, xb) - Math.max(x0, xa)), Math.abs(yb - e.y));
        g.beginPath(); g.strokeStyle = 'rgba(178,181,190,0.9)'; g.lineWidth = 1; g.setLineDash([4, 3]);
        g.moveTo(Math.max(x0, xa), e.y); g.lineTo(Math.min(x1, xb), yb); g.stroke(); g.setLineDash([]);
      }
    }
    g.beginPath(); g.strokeStyle = d.color; g.lineWidth = d.width; g.setLineDash(DASH[d.style] ?? []);
    g.moveTo(x0, e.y); g.lineTo(x1, e.y); g.stroke(); g.setLineDash([]);
    const L = posLabels(d);
    if (L.hover && !active) return; // «solo al seleccionar o pasar el ratón»
    const sg = (v) => (v > 0 ? '+' : v < 0 ? '−' : '');
    const amt = (v) => `${sg(v)}${compactAmt(Math.abs(v))}`;
    const qtyTxt = st.qty >= 100 ? locNum(Math.round(st.qty), 0) : new Intl.NumberFormat(globalThis.CM_LOCALE || 'es-CO', { maximumSignificantDigits: 4 }).format(st.qty);
    // etiquetas compactas: una línea, letra pequeña y fondo translúcido (el color ya dice si es objetivo o stop)
    const label = (y, text, bg, above) => {
      g.font = `10.5px ${FONT}`;
      const tw = g.measureText(text).width + 10, th = 16;
      const xm = x0 + w / 2, ly = above ? y - 3 - th : y + 3;
      g.fillStyle = bg; g.beginPath(); (g.roundRect ? g.roundRect(xm - tw / 2, ly, tw, th, 3) : g.rect(xm - tw / 2, ly, tw, th)); g.fill();
      g.fillStyle = textOn(bg); g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(text, xm, ly + th / 2 + 0.5);
    };
    const up = st.dir > 0;
    if (L.target) label(t.y, `${nf.format(d.points[1].p)} · +${locNum(st.tpPct)}% · ${amt(st.rewardAmt)}`, 'rgba(8,153,129,0.78)', up);
    if (L.stop) label(s.y, `${nf.format(d.points[2].p)} · −${locNum(st.slPct)}% · ${amt(-st.riskAmt)}`, 'rgba(242,54,69,0.78)', !up);
    const parts = [];
    if (L.rr) parts.push(`${tr('R/B')} ${locNum(st.rr)} · ${tr('Cant.')} ${qtyTxt}`);
    // el estado solo cuando aporta algo (pendiente = nada que contar)
    if (L.state && st.status !== 'pending') parts.push({ open: `${tr('Abierta')} ${amt(st.pnl)}`, closed: `${tr('Cerrada al final')} ${amt(st.pnl)}`, win: `✓ ${amt(st.pnl)}`, loss: `✗ ${amt(st.pnl)}` }[st.status]);
    if (!parts.length) return;
    const bg = st.status === 'win' ? 'rgba(8,153,129,0.78)' : st.status === 'loss' ? 'rgba(242,54,69,0.78)' : 'rgba(30,30,30,0.82)';
    // la etiqueta central va del lado del stop para no tapar el objetivo
    label(e.y, parts.join(' · '), bg, !up);
  }

  /** Mayús: tendencia / Fibonacci horizontales (el punto toma el precio del otro). */
  constrain(d, k, pt, shift) {
    if (!shift || (d.type !== 'trend' && d.type !== 'fib' && d.type !== 'arrow') || d.points.length < 2) return pt;
    return { ...pt, p: d.points[1 - k].p };
  }

  onMove(e) {
    const m = this.local(e);
    this.mouse = m;
    if (this.draft?.type === 'brush') {
      if (Math.hypot(m.x - this.brushLast.x, m.y - this.brushLast.y) < 2) return;
      const fp = this.freePoint(m.x, m.y);
      if (fp) { this.draft.points.push(fp); this.brushLast = m; this.refresh(); }
      return;
    }
    if (this.draft) {
      const pt = this.pointAt(m.x, m.y);
      const k = this.draft.points.length - 1;
      if (pt) { this.draft.points[k] = k === 1 ? this.constrain(this.draft, 1, pt, e.shiftKey) : pt; this.refresh(); }
      return;
    }
    if (this.drag) {
      e.stopPropagation();
      if (!this.drag.moved && Math.hypot(m.x - this.drag.m0.x, m.y - this.drag.m0.y) < 3) return;
      this.lastMove = { m, shift: e.shiftKey };
      if (this.raf) return; // un cálculo por cuadro, con la última posición
      this.raf = requestAnimationFrame(() => {
        this.raf = null;
        const { m, shift } = this.lastMove;
        const dr = this.drag;
        if (!dr) return;
        const d = this.list.find((x) => x.id === dr.id);
        if (!d) return;
        if (dr.handle >= 0) {
          const pt = this.pointAt(m.x, m.y);
          if (pt && POSITIONS.has(d.type)) this.dragPosition(d, dr.handle, pt);
          else if (pt) d.points[dr.handle] = this.constrain(d, dr.handle, pt, shift);
        } else {
          const dl = Math.round(this.pane.chart.timeScale().coordinateToLogical(m.x) - dr.startL);
          const dp = this.pane.candles.coordinateToPrice(m.y) - dr.start.p;
          d.points = dr.orig.points.map((q) => ({ t: this.shiftT(d, q.t, dl), p: d.type === 'brush' ? Number((q.p + dp).toPrecision(10)) : roundPrice(q.p + dp, this.pane.precision ?? 2) }));
        }
        dr.moved = true;
        DrawingStore.touch(this.symbol);
      });
      return;
    }
    if (e.buttons) return; // el gráfico se está desplazando
    const tool = this.app.getTool();
    if (tool === 'cursor' && !this.app.hidden() && this.inMainArea(m)) {
      const hit = this.hitTest(m.x, m.y);
      const hid = hit ? hit.d.id : null;
      this.el.style.cursor = hit ? (hit.d.locked ? 'default' : hit.handle >= 0 ? 'grab' : 'pointer') : '';
      if (hid !== this.hoverId) { this.hoverId = hid; this.refresh(); }
    } else if (tool !== 'cursor') {
      this.el.style.cursor = 'crosshair';
    }
  }

  onUp(e) {
    if (e.button !== 0) return; // soltar el botón derecho no termina el trazo (lo cancela el menú contextual)
    if (this.draft?.type === 'brush') {
      const d = this.draft;
      this.draft = null;
      this.swallow = false;
      d.points = this.simplify(d.points);
      if (d.points.length > 1) this.add(d); else this.refresh();
      return;
    }
    if (this.draft) {
      const m = this.local(e);
      if (Math.hypot(m.x - this.draftStart.x, m.y - this.draftStart.y) > 6) {
        const pt = this.pointAt(m.x, m.y);
        if (pt) this.draftClick(pt, m, e.shiftKey);
      }
      return;
    }
    if (this.drag) {
      cancelAnimationFrame(this.raf); this.raf = null;
      const dr = this.drag;
      this.drag = null;
      this.swallow = false;
      if (dr.moved) DrawingStore.replace(this.symbol, this.list, dr.before);
    }
  }

  onDbl(e) {
    if (this.draft && TOOLS[this.draft.type]?.multi) { this.stop(e); this.finishPath(); return; }
    const m = this.local(e);
    if (!this.inMainArea(m) || this.app.hidden()) return;
    const hit = this.hitTest(m.x, m.y);
    if (!hit) return;
    this.stop(e);
    this.openStyle(hit.d.id);
  }

  /** Clic derecho: cancela la herramienta / el dibujo en curso; sobre un dibujo, su menú. */
  onContext(e) {
    const m = this.local(e);
    if (!this.inMainArea(m)) return;
    // repetición: el clic derecho cancela la elección de la vela de inicio
    if (this.pane.replaySelecting) { e.preventDefault(); e.stopPropagation(); this.pane.cancelReplaySelect(); this.app.syncToolbar?.(); return; }
    // clic derecho = cancelar la herramienta (la flecha de secuencia en curso, si ya tiene 2 puntos, se conserva)
    if (this.draft || this.app.getTool() !== 'cursor') {
      e.preventDefault(); e.stopPropagation();
      if (this.draft && TOOLS[this.draft.type]?.multi && this.draft.points.length > 2) this.finishPath();
      this.draft = null;
      this.swallow = false;
      this.app.setTool('cursor');
      this.el.style.cursor = '';
      this.refresh();
      return;
    }
    const hit = this.app.hidden() ? null : this.hitTest(m.x, m.y);
    e.preventDefault(); e.stopPropagation();
    // repetición en curso: clic derecho en el gráfico (fuera de un dibujo) sale y vuelve al tiempo real
    if (this.pane.replay && !hit) { this.pane.stopReplay(); this.app.syncToolbar?.(); return; }
    const prec = this.pane.precision ?? 2;
    const price = this.pane.candles.coordinateToPrice(m.y);
    const exact = Number.isFinite(price) ? price.toFixed(prec) : null;
    if (!hit) {
      if (this.selected) { this.selected = null; this.refresh(); }
      this.chartMenu(exact, e.clientX, e.clientY);
      return;
    }
    this.selected = hit.d.id;
    this.refresh();
    this.contextMenu(hit.d, e.clientX, e.clientY, exact);
  }

  /** Menú del clic derecho sobre el gráfico (sin dibujo debajo). */
  chartMenu(exact, x, y) {
    const nf = priceFmt(this.pane.precision ?? 2);
    const items = [];
    if (exact !== null) {
      items.push(
        { label: `📋 Copiar precio <b>${nf.format(Number(exact))}</b>`, onClick: () => copyText(exact, x, y) },
        { label: `🔔 Añadir alerta en ${nf.format(Number(exact))} <span class="muted">Alt+A</span>`, onClick: () => this.app.alert?.({ kind: 'price', value: Number(exact), symbol: this.pane.symbol, tf: this.pane.tf }) },
        { label: `➖ Línea horizontal en ${nf.format(Number(exact))} <span class="muted">Alt+H</span>`, onClick: () => this.add({ id: uid(), type: 'hline', points: [{ t: this.lToT(this.pane.bars.length - 1), p: Number(exact) }], text: '', ...clone(styleOf(TOOLS.hline)) }) },
        ...(this.app.trade && this.pane.ctx.meta(this.pane.symbol)?.kind !== 'context' ? [
          { label: `<span class="up">▲</span> Comprar límite en ${nf.format(Number(exact))}`, onClick: () => this.app.trade('buy', Number(exact), this.pane.symbol) },
          { label: `<span class="down">▼</span> Vender límite en ${nf.format(Number(exact))}`, onClick: () => this.app.trade('sell', Number(exact), this.pane.symbol) },
        ] : []),
        '-',
      );
    }
    const last = this.pane.bars.at(-1);
    if (last) items.push({ label: `📋 Copiar último precio <b>${nf.format(last.c)}</b>`, onClick: () => copyText(String(last.c), x, y) });
    items.push(
      { label: '↺ Restablecer la vista <span class="muted">Alt+R</span>', onClick: () => this.pane.resetView() },
      { label: `${this.app.hidden() ? '👁 Mostrar' : '◌ Ocultar'} dibujos <span class="muted">Ctrl+Alt+H</span>`, onClick: () => this.app.toggleHide?.() },
    );
    popMenu(x, y, items);
  }

  contextMenu(d, x, y, exact = null) {
    const id = d.id;
    const byId = () => this.list.find((q) => q.id === id);
    const update = (fn) => DrawingStore.replace(this.symbol, this.list.map((q) => (q.id === id ? fn(clone(q)) : q)));
    const nf = priceFmt(this.pane.precision ?? 2);
    popMenu(x, y, [
      ...(exact !== null ? [{ label: `Copiar precio <b>${nf.format(Number(exact))}</b>`, onClick: () => copyText(exact, x, y) }] : []),
      ...((d.type === 'hline' || d.type === 'hray') ? [{ label: `Copiar precio de la línea <b>${nf.format(d.points[0].p)}</b>`, onClick: () => copyText(String(d.points[0].p), x, y) }] : []),
      '-',
      { label: `Configuración… <span class="muted">${TOOLS[d.type].name}</span>`, onClick: () => this.openStyle(id) },
      ...(!ALERTABLE.has(d.type) ? [] : [{ label: 'Añadir alerta… <span class="muted">Alt+A</span>', onClick: () => this.app.alert?.({ kind: 'drawing', drawingId: id, symbol: this.pane.symbol, tf: this.pane.tf, op: alertOp(d.type), fibLevel: d.type === 'fib' ? 0.5 : undefined }) }]),
      '-',
      { label: 'Clonar', onClick: () => { const c = { ...clone(byId()), id: uid(), locked: false }; c.points = c.points.map((q) => ({ ...q, t: this.shiftT(c, q.t, 3) })); this.selected = c.id; DrawingStore.replace(this.symbol, [...this.list, c]); } },
      { label: d.locked ? 'Desbloquear' : 'Bloquear', onClick: () => update((q) => ({ ...q, locked: !q.locked })) },
      { label: 'Traer al frente', onClick: () => { const q = byId(); DrawingStore.replace(this.symbol, [...this.list.filter((z) => z.id !== id), q]); } },
      { label: 'Enviar al fondo', onClick: () => { const q = byId(); DrawingStore.replace(this.symbol, [q, ...this.list.filter((z) => z.id !== id)]); } },
      '-',
      { label: 'Eliminar <span class="muted">Supr</span>', danger: true, onClick: () => { this.selected = id; this.deleteSelected(); } },
    ]);
  }

  stop(e) {
    e.stopPropagation();
    e.preventDefault();
    this.swallow = true;
    setTimeout(() => { if (!this.drag && !this.draft) this.swallow = false; }, 0);
  }

  /** Clic durante un dibujo en curso: fija el punto y pide el siguiente, o termina si ya están todos. */
  draftClick(pt, m, shift) {
    const d = this.draft, k = d.points.length - 1;
    d.points[k] = k === 1 ? this.constrain(d, 1, pt, shift) : pt;
    const need = TOOLS[d.type]?.multi ? Infinity : TOOLS[d.type]?.points ?? 2;
    if (d.points.length >= need) { this.finishDraft(); return; }
    d.points.push({ ...d.points[k] });
    this.draftStart = m;
    this.refresh();
  }
  /** Termina la flecha de secuencia (doble clic, Enter o clic derecho). Devuelve true si había una en curso. */
  finishPath() {
    const d = this.draft;
    if (!d || !TOOLS[d.type]?.multi) return false;
    const pts = d.points.slice(0, -1).filter((q, k, a) => !k || q.t !== a[k - 1].t || q.p !== a[k - 1].p);
    this.draft = null;
    this.swallow = false;
    if (pts.length < 2) { this.refresh(); return true; }
    d.points = pts;
    this.add(d);
    return true;
  }

  finishDraft(pt) {
    const d = this.draft;
    if (pt) d.points[d.points.length - 1] = pt;
    this.draft = null;
    this.swallow = false;
    if (d.points.every((q) => q.t === d.points[0].t && q.p === d.points[0].p)) { this.refresh(); return; }
    if (d.type === 'measure') { this.ruler = d; if (this.app.getTool() === 'measure') this.app.setTool('cursor'); this.refresh(); return; }
    this.add(d);
  }

  /** Ramer–Douglas–Peucker en píxeles: el trazo guarda solo los puntos que cambian la forma. */
  simplify(pts) {
    const P = pts.map((q) => ({ q, x: this.xOf(q.t), y: this.yOf(q.p) }));
    if (P.length < 3 || P.some((z) => z.x === null || z.y === null)) return pts;
    const keep = new Uint8Array(P.length);
    keep[0] = keep[P.length - 1] = 1;
    const stack = [[0, P.length - 1]];
    while (stack.length) {
      const [i, j] = stack.pop();
      let best = -1, bd = 0.7;
      for (let k = i + 1; k < j; k++) { const dd = segDist(P[k].x, P[k].y, P[i], P[j]); if (dd > bd) { bd = dd; best = k; } }
      if (best > 0) { keep[best] = 1; stack.push([i, best], [best, j]); }
    }
    return P.filter((_, k) => keep[k]).map((z) => z.q);
  }

  add(d) {
    this.selected = d.id;
    DrawingStore.replace(this.symbol, [...this.list, d]);
    if (ONE_SHOT.has(d.type) && this.app.getTool() === d.type) this.app.setTool('cursor');
  }

  /** Coloca una línea al instante en la posición del ratón (Alt+H / Alt+V / Alt+J). */
  quick(type) {
    if (!this.mouse || !this.inMainArea(this.mouse)) return false;
    const pt = this.pointAt(this.mouse.x, this.mouse.y);
    if (!pt) return false;
    this.add({ id: uid(), type, points: [pt], ...newStyle(type, this.app.tplOverride?.(type)) });
    return true;
  }

  deleteSelected() {
    if (!this.selected) return false;
    DrawingStore.replace(this.symbol, this.list.filter((x) => x.id !== this.selected));
    this.selected = null;
    return true;
  }
  cancel() {
    if (this.draft) { this.draft = null; this.swallow = false; this.refresh(); return true; }
    if (this.ruler) { this.ruler = null; this.refresh(); return true; }
    if (this.selected) { this.selected = null; this.refresh(); return true; }
    return false;
  }
  clearAll() { DrawingStore.replace(this.symbol, []); this.selected = null; }
  /** Otra acción en la app: termina lo que se estaba dibujando y quita la selección. */
  release() {
    let changed = false;
    if (this.draft) {
      if (TOOLS[this.draft.type]?.multi && this.draft.points.length > 2) this.finishPath();
      else { this.draft = null; this.swallow = false; }
      changed = true;
    }
    if (this.ruler) { this.ruler = null; changed = true; }
    if (this.selected) { this.selected = null; changed = true; }
    if (changed) this.refresh();
  }

  // ---------- diálogo de estilo (pestañas Estilo / Texto / Coordenadas, como TradingView) ----------
  /** opts: {orig, tab} cuando se reabre tras aplicar una plantilla que cambia los niveles del Fibonacci. */
  openStyle(id, opts = {}) {
    const d = this.list.find((x) => x.id === id);
    if (!d) return;
    if (this.app.getTool() !== 'cursor') this.app.setTool('cursor');
    this.draft = null;
    const orig = opts.orig ?? clone(d);
    const prec = this.pane.precision ?? 2;
    const step = 10 ** -prec;
    const inputs = [];
    const line = (prefix, label) => inputs.push(
      { id: prefix + 'color', type: 'color', label, inline: prefix + 'l' },
      { id: prefix + 'width', type: 'string', options: WIDTH_OPTS, numeric: true, label: '', inline: prefix + 'l' },
      { id: prefix + 'style', type: 'string', options: STYLE_OPTS, label: '', inline: prefix + 'l' },
    );
    const hasText = !RANGES.has(d.type) && !POSITIONS.has(d.type) && !['brush', 'fib', 'path', 'triangle', 'channel'].includes(d.type);
    inputs.push({ tab: 'Estilo' });
    if (d.type === 'fib') {
      inputs.push({ id: 'trendVisible', type: 'bool', label: 'Línea de tendencia', inline: 'tv' });
      line('t', '');
      inputs.at(-3).inline = 'tv'; inputs.at(-2).inline = 'tv'; inputs.at(-1).inline = 'tv';
      line('', 'Líneas de los niveles');
      inputs.splice(inputs.length - 3, 1); // el color va en cada nivel
      inputs.at(-2).label = 'Líneas de los niveles';
      inputs.push({ group: 'Niveles' });
      d.levels.forEach((lv, k) => inputs.push(
        { id: `lv${k}`, type: 'bool', label: '', inline: `lv${k}` }, { id: `lc${k}`, type: 'float', step: 0.001, label: '', inline: `lv${k}` }, { id: `lk${k}`, type: 'color', label: '', inline: `lv${k}` },
      ));
      inputs.push(
        { group: 'Opciones' },
        { id: 'extendLeft', type: 'bool', label: 'Extender a la izquierda' },
        { id: 'extendRight', type: 'bool', label: 'Extender a la derecha' },
        { id: 'reverse', type: 'bool', label: 'Invertir' },
        { id: 'fillOn', type: 'bool', label: 'Fondo (opacidad %)', inline: 'fo' },
        { id: 'fillOpacity', type: 'int', min: 0, max: 100, label: '', inline: 'fo' },
        { id: 'showPrices', type: 'bool', label: 'Precios' },
        { id: 'showCoeffs', type: 'bool', label: 'Niveles', inline: 'sc' },
        { id: 'coeffsAsPercents', type: 'bool', label: 'en %', inline: 'sc' },
        { id: 'labelsLeft', type: 'bool', label: 'Etiquetas a la izquierda' },
        { id: 'labelFontSize', type: 'int', min: 7, max: 20, label: 'Tamaño de las etiquetas' },
      );
    } else if (POSITIONS.has(d.type)) {
      line('', 'Línea de entrada');
      inputs.push(
        { id: 'profitFill', type: 'color', label: 'Zona de objetivo' },
        { id: 'lossFill', type: 'color', label: 'Zona de stop' },
        { group: 'Etiquetas' },
        { id: 'posTarget', type: 'bool', label: 'Objetivo', inline: 'pl' },
        { id: 'posStop', type: 'bool', label: 'Stop', inline: 'pl' },
        { id: 'posRR', type: 'bool', label: 'R/B y cantidad', inline: 'pl' },
        { id: 'posState', type: 'bool', label: 'Resultado', inline: 'pl', tooltip: 'Abierta / objetivo o stop alcanzado, con su ganancia o pérdida' },
        { id: 'posHover', type: 'bool', label: 'Solo al seleccionar o pasar el ratón' },
        { group: 'Cuenta y riesgo' },
        { id: 'account', type: 'float', min: 0, step: 1, label: 'Tamaño de la cuenta' },
        { id: 'riskPct', type: 'float', min: 0, max: 100, step: 0.1, label: 'Riesgo por operación (%)' },
      );
    } else {
      line('', 'Línea');
      if (d.type === 'rect' || d.type === 'triangle' || d.type === 'channel' || RANGES.has(d.type)) inputs.push({ id: 'fillOn', type: 'bool', label: 'Fondo', inline: 'fill' }, { id: 'fill', type: 'color', label: '', inline: 'fill' });
      if (d.type === 'rect' || d.type === 'channel') inputs.push({ id: 'midLine', type: 'bool', label: 'Línea media', inline: 'mid' }, { id: 'midColor', type: 'color', label: '', inline: 'mid' });
      if (d.type === 'channel') inputs.push({ id: 'extendLeft', type: 'bool', label: 'Extender a la izquierda' }, { id: 'extendRight', type: 'bool', label: 'Extender a la derecha' });
      if (d.type === 'path') inputs.push({ id: 'arrowEnd', type: 'bool', label: 'Punta de flecha al final' });
      if (d.type === 'trend' || d.type === 'rect') inputs.push({ id: 'extend', type: 'bool', label: 'Extender a la derecha' });
      if (d.type === 'hline' || d.type === 'hray') inputs.push({ id: 'showPrice', type: 'bool', label: 'Etiqueta de precio en la escala' });
    }
    if (hasText) inputs.push({ tab: 'Texto' },
      { id: 'text', type: 'text', label: 'Texto' },
      { id: 'textColor', type: 'color', label: 'Color y tamaño', inline: 'tx' }, { id: 'fontSize', type: 'int', min: 6, max: 30, label: '', inline: 'tx' },
      { id: 'bold', type: 'bool', label: 'Negrita', inline: 'tb' }, { id: 'italic', type: 'bool', label: 'Cursiva', inline: 'tb' },
      { id: 'textH', type: 'string', options: H_OPTS, label: 'Posición', inline: 'tp' }, { id: 'textV', type: 'string', options: V_OPTS, label: '', inline: 'tp' });
    inputs.push({ tab: 'Coordenadas' });
    if (d.type !== 'brush') {
      // como en TradingView: cada punto con su precio y su fecha/hora (hora del gráfico); la línea horizontal solo precio, la vertical solo fecha
      const names = POSITIONS.has(d.type) ? ['Entrada', 'Objetivo', 'Stop'] : null;
      d.points.slice(0, 12).forEach((_, k) => {
        const label = names ? names[k] : d.points.length > 1 ? `Punto ${k + 1}` : 'Punto';
        if (d.type !== 'vline') inputs.push({ id: `p${k}`, type: 'float', step, label, inline: `pt${k}`, cls: 'px' });
        const hasTime = d.type !== 'hline' && !(POSITIONS.has(d.type) && k === 2); // objetivo y stop comparten el borde derecho
        if (hasTime) inputs.push({ id: `t${k}`, type: 'datetime', label: d.type === 'vline' ? 'Fecha y hora' : label, inline: `pt${k}`, tooltip: 'Fecha y hora (zona horaria del gráfico)' });
      });
    }
    inputs.push({ id: 'locked', type: 'bool', label: 'Bloquear (no se puede mover)' });
    const values = valuesOf(d);
    for (const x of inputs) if (x.id && x.def === undefined) x.def = values[x.id];

    let first = !opts.orig;
    const apply = (v) => {
      const list = clone(this.list).map((x) => (x.id === id ? applyValues(x, v) : x));
      DrawingStore.replace(this.symbol, list, first ? JSON.stringify(this.list) : null);
      first = false;
    };
    const cancel = () => {
      if (!this.list.some((x) => x.id === id) || JSON.stringify(this.list.find((x) => x.id === id)) === JSON.stringify(orig)) return;
      DrawingStore.replace(this.symbol, this.list.map((x) => (x.id === id ? clone(orig) : x)), null);
    };
    const api = openSettings({ shortTitle: TOOLS[d.type].name, inputs }, values, apply, values, {
      cls: 'draw-dlg', noReset: true, tab: opts.tab, onCancel: cancel,
      onClose: () => { if (this.selected === id) { this.selected = null; this.refresh(); } },
      buttons: [{
        label: 'Plantilla ▾',
        onClick: (v, api, btn) => {
          const curDrawing = () => applyValues(clone(this.list.find((x) => x.id === id)), api.values());
          this.templateMenu(btn, d.type, () => styleOf(curDrawing()), (style) => {
            const next = { ...curDrawing(), ...clone(style) };
            if (d.type === 'fib' && next.levels.length !== d.levels.length) {
              // otro número de niveles: se aplica y se vuelve a abrir el diálogo con sus filas
              DrawingStore.replace(this.symbol, this.list.map((x) => (x.id === id ? next : x)), first ? JSON.stringify(this.list) : null);
              first = false;
              api.close();
              this.openStyle(id, { orig, tab: api.tab() });
            } else api.setValues(valuesOf(next));
          });
          return 'menu';
        },
      }],
    });
  }

  // ---------- selección ----------
  hitTest(x, y) {
    const list = this.list;
    const sel = list.find((d) => d.id === this.selected);
    const order = sel ? [sel, ...list.filter((d) => d !== sel).reverse()] : [...list].reverse();
    for (const d of order) {
      const g = this.geom(d);
      if (!g) continue;
      if (d.id === this.selected && !d.locked && d.type !== 'brush') {
        for (let k = 0; k < g.pts.length; k++) if (Math.hypot(g.pts[k].x - x, g.pts[k].y - y) <= HANDLE + 3) return { d, handle: k };
      }
      if (this.hitGeom(d, g, x, y)) return { d, handle: -1 };
    }
    return null;
  }

  geom(d) {
    const pts = d.points.map((q) => ({ x: this.xOf(q.t), y: this.yOf(q.p) }));
    if (pts.some((q) => q.x === null || q.y === null || q.y === undefined)) return null;
    return { pts };
  }

  fibLevels(d) {
    // nivel 0 en el punto 2, nivel 1 en el punto 1 (como TradingView); "invertir" lo da vuelta
    const p0 = d.points[0].p, p1 = d.points[1].p;
    const [from, to] = d.reverse ? [p1, p0] : [p0, p1];
    return d.levels.filter((l) => l.visible).map((l) => {
      const price = to + (from - to) * l.coeff;
      return { ...l, price, y: this.yOf(price) };
    }).filter((l) => l.y !== null).sort((u, v) => u.coeff - v.coeff);
  }

  hitGeom(d, g, x, y) {
    const [a, b] = g.pts;
    switch (d.type) {
      case 'hline': return Math.abs(y - a.y) <= HIT;
      case 'hray': return x >= a.x - HIT && Math.abs(y - a.y) <= HIT;
      case 'vline': return Math.abs(x - a.x) <= HIT;
      case 'arrow': return segDist(x, y, a, b) <= HIT;
      case 'path': { const P = g.pts; for (let k = 1; k < P.length; k++) if (segDist(x, y, P[k - 1], P[k]) <= HIT) return true; return false; }
      case 'triangle': {
        const P = g.pts;
        if (P.length < 3) return segDist(x, y, a, b) <= HIT;
        if (d.fillOn && inPoly(x, y, P)) return true;
        return [0, 1, 2].some((k) => segDist(x, y, P[k], P[(k + 1) % 3]) <= HIT);
      }
      case 'channel': {
        const c = channelGeom(d, g.pts, this.el.clientWidth);
        if (!c) return segDist(x, y, a, b) <= HIT;
        if (d.fillOn && inPoly(x, y, c.poly)) return true;
        return segDist(x, y, ...c.l1) <= HIT || segDist(x, y, ...c.l2) <= HIT || (d.midLine && segDist(x, y, ...c.mid) <= HIT);
      }
      case 'brush': {
        const P = g.pts, tol = HIT + (d.width ?? 1) / 2;
        for (let k = 1; k < P.length; k++) if (segDist(x, y, P[k - 1], P[k]) <= tol) return true;
        return P.length === 1 && Math.hypot(x - a.x, y - a.y) <= tol;
      }
      case 'long': case 'short': {
        const c = g.pts[2], x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
        return x >= x0 - HIT && x <= x1 + HIT && y >= Math.min(b.y, c.y) - HIT && y <= Math.max(b.y, c.y) + HIT;
      }
      case 'pricerange': case 'daterange': case 'datepricerange': case 'measure':
        return x >= Math.min(a.x, b.x) - HIT && x <= Math.max(a.x, b.x) + HIT && y >= Math.min(a.y, b.y) - HIT && y <= Math.max(a.y, b.y) + HIT;
      case 'trend': {
        if (d.extend && b.x !== a.x) {
          const k = (b.y - a.y) / (b.x - a.x);
          const inDir = b.x > a.x ? x >= a.x - HIT : x <= a.x + HIT;
          return inDir && Math.abs(a.y + k * (x - a.x) - y) / Math.sqrt(1 + k * k) <= HIT;
        }
        return segDist(x, y, a, b) <= HIT;
      }
      case 'rect': {
        const x0 = Math.min(a.x, b.x), x1 = d.extend ? Infinity : Math.max(a.x, b.x);
        const y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
        if (!(x >= x0 - HIT && x <= x1 + HIT && y >= y0 - HIT && y <= y1 + HIT)) return false;
        if (d.fillOn) return true;
        return Math.abs(x - x0) <= HIT || Math.abs(x - x1) <= HIT || Math.abs(y - y0) <= HIT || Math.abs(y - y1) <= HIT
          || (d.midLine && Math.abs(y - (y0 + y1) / 2) <= HIT);
      }
      case 'fib': {
        const W = this.el.clientWidth;
        const xl = d.extendLeft ? 0 : Math.min(a.x, b.x), xr = d.extendRight ? W : Math.max(a.x, b.x);
        if (d.trendVisible && segDist(x, y, a, b) <= HIT) return true;
        if (x < xl - HIT || x > xr + HIT) return false;
        return this.fibLevels(d).some((l) => Math.abs(y - l.y) <= HIT);
      }
    }
    return false;
  }

  /** ¿el dibujo puede verse en el rango visible? (los que no, no se dibujan) */
  visible(d, W) {
    if (d.type === 'hline') return true;
    const xs = d.points.map((q) => this.xOf(q.t));
    if (xs.some((v) => v === null)) return false;
    const lo = Math.min(...xs), hi = Math.max(...xs);
    const extR = d.type === 'hray' || d.extend || d.extendRight;
    const extL = d.extendLeft || (d.type === 'trend' && d.extend);
    return (extR || hi >= -50) && (extL || lo <= W + 50);
  }

  // ---------- dibujo ----------
  draw(target) {
    if (!this.pane.bars.length) return;
    const list = this.app.hidden() ? [] : this.list;
    const all = [...list, ...(this.draft ? [this.draft] : []), ...(this.ruler ? [this.ruler] : [])];
    const nf = priceFmt(this.pane.precision ?? 2);
    target.useMediaCoordinateSpace(({ context: g, mediaSize }) => {
      const W = mediaSize.width, H = mediaSize.height;
      for (const d of all) {
        if (!this.visible(d, W)) continue;
        const geo = this.geom(d);
        if (!geo) continue;
        g.save();
        const [a, b] = geo.pts;
        // texto primero: en posición "medio" la línea se corta detrás del texto
        const label = d.type !== 'fib' && d.text ? this.textLayout(g, d, a, b, W, H) : null;
        if (label?.gap) clipOut(g, W, H, label.box);
        g.strokeStyle = d.color;
        g.lineWidth = d.width;
        g.setLineDash(DASH[d.style] ?? []);
        g.beginPath();
        switch (d.type) {
          case 'hline': g.moveTo(0, a.y); g.lineTo(W, a.y); g.stroke(); break;
          case 'hray': g.moveTo(a.x, a.y); g.lineTo(W, a.y); g.stroke(); break;
          case 'vline': g.moveTo(a.x, 0); g.lineTo(a.x, H); g.stroke(); break;
          case 'trend': {
            const [p, q] = trendEnds(d, a, b, W);
            g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.stroke();
            break;
          }
          case 'rect': {
            const x0 = Math.min(a.x, b.x), x1 = d.extend ? W : Math.max(a.x, b.x);
            const y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
            if (d.fillOn && d.fill) { g.fillStyle = d.fill; g.fillRect(x0, y0, x1 - x0, y1 - y0); }
            g.rect(x0, y0, x1 - x0, y1 - y0);
            g.stroke();
            if (d.midLine) { g.beginPath(); g.strokeStyle = d.midColor; g.lineWidth = 1; g.setLineDash(DASH.dashed); g.moveTo(x0, (y0 + y1) / 2); g.lineTo(x1, (y0 + y1) / 2); g.stroke(); }
            break;
          }
          case 'fib': this.drawFib(g, d, a, b, W, nf); break;
          case 'arrow': {
            g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
            g.setLineDash([]);
            arrowHead(g, a, b, 7 + d.width * 2, d.color);
            break;
          }
          case 'pricerange': case 'daterange': case 'datepricerange': case 'measure': this.drawRange(g, d, a, b, nf); break;
          case 'long': case 'short': this.drawPosition(g, d, geo.pts, nf, d.id === this.selected || d === this.draft || d.id === this.hoverId); break;
          case 'path': {
            const P = geo.pts;
            g.lineJoin = 'round';
            g.moveTo(P[0].x, P[0].y);
            for (let k = 1; k < P.length; k++) g.lineTo(P[k].x, P[k].y);
            g.stroke();
            g.setLineDash([]);
            if (d.arrowEnd !== false && P.length > 1) arrowHead(g, P[P.length - 2], P[P.length - 1], 7 + d.width * 2, d.color);
            break;
          }
          case 'triangle': {
            const P = geo.pts;
            g.lineJoin = 'round';
            g.moveTo(P[0].x, P[0].y);
            for (let k = 1; k < P.length; k++) g.lineTo(P[k].x, P[k].y);
            if (P.length > 2) { g.closePath(); if (d.fillOn && d.fill) { g.fillStyle = d.fill; g.fill(); } }
            g.stroke();
            break;
          }
          case 'channel': {
            const c = channelGeom(d, geo.pts, W);
            if (!c) { g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); break; }
            if (d.fillOn && d.fill) { g.fillStyle = d.fill; g.beginPath(); c.poly.forEach((q, k) => (k ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y))); g.closePath(); g.fill(); g.beginPath(); }
            g.moveTo(c.l1[0].x, c.l1[0].y); g.lineTo(c.l1[1].x, c.l1[1].y);
            g.moveTo(c.l2[0].x, c.l2[0].y); g.lineTo(c.l2[1].x, c.l2[1].y);
            g.stroke();
            if (d.midLine) { g.beginPath(); g.strokeStyle = d.midColor ?? d.color; g.lineWidth = 1; g.setLineDash(DASH.dashed); g.moveTo(c.mid[0].x, c.mid[0].y); g.lineTo(c.mid[1].x, c.mid[1].y); g.stroke(); }
            break;
          }
          case 'brush': {
            const P = geo.pts;
            g.lineJoin = 'round'; g.lineCap = 'round';
            g.moveTo(P[0].x, P[0].y);
            // curva suave por los puntos medios
            for (let k = 1; k < P.length - 1; k++) g.quadraticCurveTo(P[k].x, P[k].y, (P[k].x + P[k + 1].x) / 2, (P[k].y + P[k + 1].y) / 2);
            g.lineTo(P[P.length - 1].x, P[P.length - 1].y);
            g.stroke();
            break;
          }
        }
        g.restore();
        if (label) this.drawText(g, d, label);
        const sel = d.id === this.selected || d === this.draft;
        if (sel || d.id === this.hoverId) {
          for (const q of d.type === 'brush' ? [geo.pts[0], geo.pts[geo.pts.length - 1]] : geo.pts) {
            g.beginPath();
            g.arc(q.x, q.y, sel ? HANDLE : HANDLE - 1, 0, Math.PI * 2);
            g.fillStyle = sel ? '#131313' : 'rgba(19,19,19,0.6)';
            g.fill();
            g.lineWidth = 1.5;
            g.strokeStyle = d.locked ? '#787B86' : d.type === 'fib' ? '#2962FF' : solid(d.color);
            g.stroke();
          }
        }
      }
    });
  }

  /** Posición del texto de una línea (como TradingView: izquierda/centro/derecha × arriba/medio/abajo). */
  textLayout(g, d, a, b, W, H) {
    const font = `${d.italic ? 'italic ' : ''}${d.bold ? 'bold ' : ''}${d.fontSize ?? 12}px ${FONT}`;
    g.font = font;
    const tw = g.measureText(d.text).width, th = (d.fontSize ?? 12) * 1.15;
    const hA = d.textH ?? 'right', vA = d.textV ?? 'middle';
    const PAD = 6;
    let cx, cy, angle = 0;
    const off = (vA === 'top' ? -1 : vA === 'bottom' ? 1 : 0) * (th / 2 + 3);
    if (d.type === 'hline' || d.type === 'hray') {
      const x0 = d.type === 'hray' ? a.x : 0;
      cx = hA === 'left' ? x0 + PAD + tw / 2 : hA === 'center' ? (x0 + W) / 2 : W - PAD - tw / 2;
      cy = a.y + off;
    } else if (d.type === 'vline') {
      // vertical: arriba/medio/abajo a lo largo de la línea; izquierda/centro/derecha respecto a ella
      angle = -Math.PI / 2;
      cy = vA === 'top' ? PAD + tw / 2 : vA === 'middle' ? H / 2 : H - PAD - tw / 2;
      cx = a.x + (hA === 'left' ? -(th / 2 + 3) : hA === 'right' ? th / 2 + 3 : 0);
    } else if (d.type === 'trend' || d.type === 'arrow') {
      const [p, q] = a.x <= b.x ? [a, b] : [b, a];
      angle = Math.atan2(q.y - p.y, q.x - p.x);
      const len = Math.hypot(q.x - p.x, q.y - p.y);
      const t = hA === 'left' ? Math.min(0.5, (PAD + tw / 2) / (len || 1)) : hA === 'right' ? Math.max(0.5, 1 - (PAD + tw / 2) / (len || 1)) : 0.5;
      const nx = Math.sin(angle), ny = -Math.cos(angle); // normal "hacia arriba"
      cx = p.x + (q.x - p.x) * t - nx * off;
      cy = p.y + (q.y - p.y) * t - ny * off;
    } else { // rect: dentro de la caja
      const x0 = Math.min(a.x, b.x), x1 = d.extend ? W : Math.max(a.x, b.x);
      const y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
      cx = hA === 'left' ? x0 + PAD + tw / 2 : hA === 'center' ? (x0 + x1) / 2 : x1 - PAD - tw / 2;
      cy = vA === 'top' ? y0 + PAD + th / 2 : vA === 'middle' ? (y0 + y1) / 2 : y1 - PAD - th / 2;
    }
    const gap = vA === 'middle' && d.type !== 'rect' && (d.type !== 'vline' || hA === 'center');
    return { font, cx, cy, angle, tw, th, gap, box: rotatedBox(cx, cy, tw + 8, th + 2, angle) };
  }

  drawText(g, d, L) {
    g.save();
    g.translate(L.cx, L.cy);
    if (L.angle) g.rotate(L.angle);
    g.font = L.font;
    g.fillStyle = d.textColor ?? d.color;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(d.text, 0, 0);
    g.restore();
  }

  /** Δ precio, %, velas, tiempo y volumen entre los dos puntos de un dibujo de medición. */
  rangeInfo(d) {
    const [p, q] = d.points;
    const dp = q.p - p.p, pct = p.p ? (dp / p.p) * 100 : 0;
    const l0 = this.tToL(p.t), l1 = this.tToL(q.t);
    const bars = Math.round(l1 - l0);
    const B = this.pane.bars;
    let vol = 0;
    for (let i = Math.max(0, Math.round(Math.min(l0, l1))); i <= Math.min(B.length - 1, Math.round(Math.max(l0, l1))); i++) vol += B[i].v || 0;
    return { dp, pct, bars, ms: bars * this.tfMs(), vol };
  }

  drawRange(g, d, a, b, nf) {
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
    const info = this.rangeInfo(d);
    const showP = d.type !== 'daterange', showT = d.type !== 'pricerange';
    // la regla se pinta azul si sube y roja si baja (como TradingView)
    const col = d.type === 'measure' ? (info.dp >= 0 ? 'rgba(41,98,255,1)' : 'rgba(242,54,69,1)') : d.color;
    const fill = d.type === 'measure' ? withAlpha(col, 0.2) : d.fillOn ? d.fill : null;
    if (fill) { g.fillStyle = fill; g.fillRect(x0, y0, x1 - x0, y1 - y0); }
    g.strokeStyle = col;
    g.setLineDash([]);
    g.beginPath();
    if (d.type === 'pricerange') { g.moveTo(x0, a.y); g.lineTo(x1, a.y); g.moveTo(x0, b.y); g.lineTo(x1, b.y); }
    if (d.type === 'daterange') { g.moveTo(a.x, y0); g.lineTo(a.x, y1); g.moveTo(b.x, y0); g.lineTo(b.x, y1); }
    g.stroke();
    const xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
    if (showP && Math.abs(b.y - a.y) > 4) { g.beginPath(); g.moveTo(xm, a.y); g.lineTo(xm, b.y); g.stroke(); arrowHead(g, { x: xm, y: a.y }, { x: xm, y: b.y }, 7, col); }
    if (showT && Math.abs(b.x - a.x) > 4) { g.beginPath(); g.moveTo(a.x, ym); g.lineTo(b.x, ym); g.stroke(); arrowHead(g, { x: a.x, y: ym }, { x: b.x, y: ym }, 7, col); }
    const lines = [];
    const sg = (v) => (v > 0 ? '+' : v < 0 ? '−' : '');
    if (showP) lines.push(`${sg(info.dp)}${nf.format(Math.abs(info.dp))} (${sg(info.pct)}${Math.abs(info.pct).toFixed(2)}%)`);
    if (showT) lines.push(`${info.bars} ${tr(Math.abs(info.bars) === 1 ? 'vela' : 'velas')}, ${fmtDur(info.ms)}`);
    if (showT && info.vol) lines.push(`Vol ${compact(info.vol)}`);
    g.font = `12px ${FONT}`;
    const tw = Math.max(...lines.map((l) => g.measureText(l).width)) + 16, th = lines.length * 16 + 8;
    // la etiqueta va del lado del segundo punto (arriba si sube, abajo si baja)
    const below = d.type === 'daterange' ? true : b.y >= a.y;
    const ly = below ? y1 + 6 : y0 - 6 - th;
    // etiqueta: fondo del color del dibujo y texto con contraste (blanco sobre blanco no se leería)
    g.fillStyle = withAlpha(col, 0.92);
    g.beginPath(); (g.roundRect ? g.roundRect(xm - tw / 2, ly, tw, th, 4) : g.rect(xm - tw / 2, ly, tw, th)); g.fill();
    g.fillStyle = textOn(col); g.textAlign = 'center'; g.textBaseline = 'middle';
    lines.forEach((l, k) => g.fillText(l, xm, ly + 12 + k * 16));
  }

  drawFib(g, d, a, b, W, nf) {
    const xl = d.extendLeft ? 0 : Math.min(a.x, b.x), xr = d.extendRight ? W : Math.max(a.x, b.x);
    const lv = this.fibLevels(d);
    if (d.fillOn) {
      for (let k = 0; k < lv.length - 1; k++) {
        g.fillStyle = withAlpha(lv[k + 1].color, (d.fillOpacity ?? 6) / 100);
        const y0 = Math.min(lv[k].y, lv[k + 1].y), y1 = Math.max(lv[k].y, lv[k + 1].y);
        g.fillRect(xl, y0, xr - xl, y1 - y0);
      }
    }
    if (d.trendVisible) {
      g.beginPath(); g.strokeStyle = d.trendColor; g.lineWidth = d.trendWidth; g.setLineDash(DASH[d.trendStyle] ?? []);
      g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    }
    g.font = `${d.labelFontSize ?? 10}px ${FONT}`;
    g.textBaseline = 'middle';
    for (const l of lv) {
      g.beginPath(); g.strokeStyle = l.color; g.lineWidth = d.width; g.setLineDash(DASH[d.style] ?? []);
      g.moveTo(xl, l.y); g.lineTo(xr, l.y); g.stroke();
      const parts = [];
      if (d.showCoeffs) parts.push(d.coeffsAsPercents ? `${+(l.coeff * 100).toFixed(2)}%` : String(l.coeff));
      if (d.showPrices) parts.push(`(${nf.format(l.price)})`);
      if (!parts.length) continue;
      g.fillStyle = l.color;
      if (d.labelsLeft) { g.textAlign = 'right'; g.fillText(parts.join(' '), xl - 4, l.y); }
      else { g.textAlign = 'left'; g.fillText(parts.join(' '), xr + 4, l.y); }
    }
    g.setLineDash([]);
  }

  axisViews() {
    if (this.app.hidden() || !this.pane.bars.length) return [];
    const nf = priceFmt(this.pane.precision ?? 2);
    const out = [];
    const all = [...this.list, ...(this.draft ? [this.draft] : []), ...(this.ruler ? [this.ruler] : [])];
    for (const d of all) {
      const sel = d.id === this.selected || d === this.draft || d === this.ruler;
      if (d.type === 'vline' || d.type === 'brush') continue;
      if (!(sel || ((d.type === 'hline' || d.type === 'hray') && d.showPrice))) continue;
      for (const q of d.points) {
        const y = this.yOf(q.p);
        if (y === null) continue;
        const k = d.points.indexOf(q);
        const col = d.type === 'fib' ? '#2962FF' : POSITIONS.has(d.type) && k > 0 ? (k === 1 ? '#089981' : '#F23645') : solid(d.color);
        out.push({ coordinate: () => y, text: () => nf.format(q.p), textColor: () => textOn(col), backColor: () => col, visible: () => true, tickVisible: () => true });
      }
    }
    return out;
  }

  /** Hora de los puntos del dibujo seleccionado en el eje de tiempo. */
  timeViews() {
    if (this.app.hidden() || !this.pane.bars.length) return [];
    const d = this.draft ?? this.ruler ?? this.list.find((x) => x.id === this.selected);
    if (!d || d.type === 'hline' || d.type === 'brush') return [];
    const col = d.type === 'fib' ? '#2962FF' : solid(d.color);
    return d.points.map((q) => {
      const x = this.xOf(q.t);
      return x === null ? null : { coordinate: () => x, text: () => crosshairLabel(toChartTime(q.t)), textColor: () => textOn(col), backColor: () => col, visible: () => true, tickVisible: () => true };
    }).filter(Boolean);
  }
}

/** Valores del diálogo para un dibujo (inverso de applyValues). */
function valuesOf(d) {
  const v = { locked: !!d.locked };
  const st = (x) => pick(STYLE_OPTS, x, 'solid');
  (d.points ?? []).slice(0, 12).forEach((q, k) => { v[`p${k}`] = q.p; v[`t${k}`] = timeInput(q.t); });
  if (d.type === 'fib') {
    d.levels.forEach((lv, k) => { v[`lc${k}`] = lv.coeff; v[`lv${k}`] = lv.visible; v[`lk${k}`] = lv.color; });
    v.width = d.width; v.style = st(d.style);
    v.trendVisible = d.trendVisible; v.tcolor = d.trendColor; v.twidth = d.trendWidth; v.tstyle = st(d.trendStyle);
    for (const k of ['extendLeft', 'extendRight', 'reverse', 'fillOn', 'fillOpacity', 'showCoeffs', 'coeffsAsPercents', 'showPrices', 'labelsLeft', 'labelFontSize']) v[k] = d[k];
  } else {
    v.color = d.color; v.width = d.width; v.style = st(d.style);
    for (const k of ['fillOn', 'fill', 'midLine', 'midColor', 'extend', 'extendLeft', 'extendRight', 'arrowEnd', 'showPrice', 'textColor', 'fontSize', 'bold', 'italic', ...POS_KEYS]) if (d[k] !== undefined) v[k] = d[k];
    if (POSITIONS.has(d.type)) { const L = posLabels(d); Object.assign(v, { posTarget: L.target, posStop: L.stop, posRR: L.rr, posState: L.state, posHover: L.hover }); }
    v.text = d.text ?? '';
    v.textH = pick(H_OPTS, d.textH, 'right'); v.textV = pick(V_OPTS, d.textV, 'middle');
  }
  return v;
}

/** Aplica los valores del diálogo a un dibujo. */
function applyValues(x, v) {
  const y = { ...x };
  const st = (s) => pick(STYLE_OPTS, s, 'solid');
  if (x.type === 'fib') {
    y.levels = x.levels.map((l, k) => ({ coeff: v[`lc${k}`] ?? l.coeff, visible: v[`lv${k}`] ?? l.visible, color: v[`lk${k}`] ?? l.color }));
    y.width = v.width; y.style = st(v.style);
    y.trendVisible = v.trendVisible; y.trendColor = v.tcolor; y.trendWidth = v.twidth; y.trendStyle = st(v.tstyle);
    for (const k of ['extendLeft', 'extendRight', 'reverse', 'fillOn', 'fillOpacity', 'showCoeffs', 'coeffsAsPercents', 'showPrices', 'labelsLeft', 'labelFontSize']) y[k] = v[k];
  } else {
    y.color = v.color; y.width = v.width; y.style = st(v.style);
    for (const k of ['fillOn', 'fill', 'midLine', 'midColor', 'extend', 'extendLeft', 'extendRight', 'arrowEnd', 'showPrice', 'text', 'textColor', 'fontSize', 'bold', 'italic', ...POS_KEYS]) if (v[k] !== undefined) y[k] = v[k];
    if (POSITIONS.has(x.type)) y.showStats = true; // ahora mandan las casillas de cada etiqueta
    if (v.textH) y.textH = pick(H_OPTS, v.textH, 'right');
    if (v.textV) y.textV = pick(V_OPTS, v.textV, 'middle');
  }
  if (v.locked !== undefined) y.locked = v.locked;
  y.points = x.points.map((q, k) => {
    const tk = POSITIONS.has(x.type) && k === 2 ? 't1' : `t${k}`; // el stop sigue al borde del objetivo
    const t = v[tk] && v[tk] !== timeInput(x.points[tk === 't1' ? 1 : k].t) ? fromTimeInput(v[tk]) : null;
    return { ...q, p: v[`p${k}`] ?? q.p, t: t ?? q.t };
  });
  return y;
}

/** ms UTC → valor de <input type="datetime-local"> en la hora del gráfico ("2026-12-03T14:35"). */
function timeInput(ms) { return Number.isFinite(ms) ? new Date(toChartTime(ms) * 1000).toISOString().slice(0, 16) : ''; }
function fromTimeInput(s) {
  const wall = Date.parse(`${s}:00Z`);
  return Number.isFinite(wall) ? fromChartTime(wall / 1000) : null;
}

/** Canal paralelo en píxeles: línea base (puntos 1-2), paralela por el punto 3, línea media y polígono de relleno. */
function channelGeom(d, P, W) {
  const [a, b, c] = P;
  if (!c || a.x === b.x) return null;
  const k = (b.y - a.y) / (b.x - a.x);
  const yAt = (x) => a.y + k * (x - a.x);
  const dy = c.y - yAt(c.x);
  const x0 = d.extendLeft ? Math.min(0, a.x, b.x) : Math.min(a.x, b.x), x1 = d.extendRight ? Math.max(W, a.x, b.x) : Math.max(a.x, b.x);
  const pt = (x, o) => ({ x, y: yAt(x) + o });
  const l1 = [pt(x0, 0), pt(x1, 0)], l2 = [pt(x0, dy), pt(x1, dy)], mid = [pt(x0, dy / 2), pt(x1, dy / 2)];
  return { l1, l2, mid, poly: [l1[0], l1[1], l2[1], l2[0]] };
}
function inPoly(x, y, P) {
  let inside = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    if ((P[i].y > y) !== (P[j].y > y) && x < ((P[j].x - P[i].x) * (y - P[i].y)) / (P[j].y - P[i].y) + P[i].x) inside = !inside;
  }
  return inside;
}

function arrowHead(g, a, b, size, color) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  g.save();
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(b.x, b.y);
  g.lineTo(b.x - size * Math.cos(ang - 0.45), b.y - size * Math.sin(ang - 0.45));
  g.lineTo(b.x - size * Math.cos(ang + 0.45), b.y - size * Math.sin(ang + 0.45));
  g.closePath();
  g.fill();
  g.restore();
}
function fmtDur(ms) {
  const m = Math.round(Math.abs(ms) / 60000), sign = ms < 0 ? '−' : '';
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return sign + (d ? `${d}d${h ? ` ${h}h` : ''}` : h ? `${h}h${mm ? ` ${mm}m` : ''}` : `${mm}m`);
}
/** Montos de la posición: 2 decimales; K / M cuando son grandes. */
/** Número con el separador decimal del idioma de la app (coma en español). */
const locNum = (v, dec = 2) => priceFmt(dec).format(v);
function compactAmt(v) {
  return v >= 1e6 ? `${locNum(v / 1e6)}M` : v >= 1e4 ? `${locNum(v / 1e3, 1)}K` : locNum(v);
}
function compact(v) {
  const a = Math.abs(v);
  return a >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : a >= 1e3 ? `${(v / 1e3).toFixed(2)}K` : v.toFixed(2);
}

function trendEnds(d, a, b, W) {
  if (!d.extend || b.x === a.x) return [a, b];
  const k = (b.y - a.y) / (b.x - a.x);
  const xe = b.x > a.x ? W : 0;
  return [a, { x: xe, y: a.y + k * (xe - a.x) }];
}

function rotatedBox(cx, cy, w, h, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
}
/** Recorta (excluye) el rectángulo del texto para que la línea no lo cruce. */
function clipOut(g, W, H, box) {
  g.beginPath();
  g.rect(-10, -10, W + 20, H + 20);
  g.moveTo(box[0][0], box[0][1]);
  for (let k = 3; k >= 1; k--) g.lineTo(box[k][0], box[k][1]);
  g.closePath();
  g.clip('evenodd');
}

/** Copia al portapapeles (precio con punto decimal, listo para pegar en el exchange) y lo confirma junto al cursor. */
export function copyText(text, x, y) {
  const done = () => {
    const t = document.createElement('div');
    t.className = 'copied';
    t.textContent = `Copiado ${text}`;
    t.style.left = `${x + 12}px`;
    t.style.top = `${y - 8}px`;
    document.body.append(t);
    setTimeout(() => t.remove(), 1300);
  };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
  else fallbackCopy(text, done);
}
function fallbackCopy(text, done) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.append(ta);
  ta.select();
  try { document.execCommand('copy'); done(); } catch {}
  ta.remove();
}

function segDist(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L = dx * dx + dy * dy;
  let t = L ? ((px - a.x) * dx + (py - a.y) * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

function rgbOf(c) {
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (m) return m[1].split(',').slice(0, 3).map((s) => parseFloat(s));
  const h = /^#([0-9a-f]{6})/i.exec(c || '');
  if (h) { const v = parseInt(h[1], 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; }
  return [41, 98, 255];
}
const toHex = (c) => { const [r, g, b] = rgbOf(c); return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join(''); };
const alphaOf = (c) => { const m = /rgba\([^)]*,\s*([\d.]+)\)/.exec(c); return m ? Number(m[1]) : 1; };
const hexToRgba = (h, a) => { const v = parseInt(h.slice(1), 16); return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`; };
const solid = (c) => { const [r, g, b] = rgbOf(c); return `rgb(${r},${g},${b})`; };
const withAlpha = (c, a) => { const [r, g, b] = rgbOf(c); return `rgba(${r},${g},${b},${a})`; };
/** Color de texto legible sobre el fondo `c` (contraste WCAG: oscuro sobre colores claros, blanco sobre oscuros). */
const textOn = (c) => {
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = rgbOf(c);
  const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return 1.05 / (L + 0.05) >= (L + 0.05) / 0.058 ? '#FFFFFF' : '#131722';
};
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
function roundPrice(p, prec) { return Number(p.toFixed(prec)); }
