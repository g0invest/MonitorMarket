// MonitorMarket — barra superior, barra de dibujo, panel lateral (listas, alertas, agenda, trading),
// distribución de paneles, buscador, repetición de velas y atajos de teclado estilo TradingView.
import { LOCALE, t } from './i18n.js'; // primero: traduce la interfaz si el idioma es inglés
import { Feed } from './feed.js';
import { ChartPane, CHART_DEFAULTS } from './pane.js';
import { tfLabel, setChartTimeZone, toChartTime } from './time.js';
import { openAppSettings } from './app-settings.js';
import { prefs, syncPrefs } from './prefs.js';
import { DEFAULT_SET, getDef, setScripts } from './ind/registry.js';
import { initIndicatorsUI, openIndicators, showError, makeResolver, openPineEditor, savePineFromAI, checkPine } from './indicators-ui.js';
import { DrawingStore, tick, TOOLS, ONE_SHOT, templateNames, templateStyle, activeTemplate, setActiveTemplate, templatesLoaded, hasUserDefault } from './drawings.js';
import { Watchlist } from './watchlist.js';
import { openSettings, popMenu } from './settings.js';
import { Alerts } from './alerts.js';
import { Agenda } from './agenda.js';
import { Trading } from './trading.js';
import { AiPanel } from './ai.js';
import { iconUrl, displayName } from './icons.js';
import { MarketStatus } from './market-status.js';
import { watchDialogs, confirmBox, ask } from './dialog.js';
watchDialogs();

const STORE_KEY = 'chartlab.workspace.v1';
const WS_VERSION = 4;
const TOOLBAR_TFS = ['1m', '3m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];
const LAYOUTS = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 3 }; // id de distribución -> nº de gráficos (5 = 3 en columnas)
const paneCount = (l) => LAYOUTS[l] ?? 1;
const DEFAULT = {
  layout: 2,
  active: 0,
  watchOpen: true,
  panes: [
    { symbol: 'BTCUSDT', tf: '15m' }, { symbol: 'BTCUSDT', tf: '1h' },
    { symbol: 'XAUUSDT', tf: '15m' }, { symbol: 'CLUSDT', tf: '15m' },
  ],
};

const feed = new Feed();
const grid = document.getElementById('grid');
let symbols = [];
let sources = ['Binance', 'Bybit', 'Contexto']; // fuentes de datos (el servidor dice cuáles hay activas)
let timeframes = [];
const metaBySymbol = new Map();
let panes = [];
let active = 0;
let maximized = null; // índice del panel expandido (Alt+clic / Alt+Enter)
let ws = loadWorkspace();
/** Ajustes guardados + predeterminados («Sus precios en la escala» apagado pasa a «Solo el nombre»). */
function withChartDefaults(saved) {
  const s = { ...(saved ?? {}) };
  if (s.refLabels === false) { s.prevCloseLabel ??= 'name'; s.hiLoLabel ??= 'name'; }
  delete s.refLabels;
  return { ...CHART_DEFAULTS, ...s };
}
let settings = withChartDefaults(JSON.parse(localStorage.getItem('chartlab.settings') || 'null'));
let watchlist = null;
let alerts = null;
let agenda = null;
let trading = null;
let aiPanel = null;
const SIDE_TABS = { watch: 'watch', alerts: 'alerts-panel', agenda: 'agenda-panel', trading: 'trading-panel', ai: 'ai-panel' };
let exFilter = prefs.searchFilter || 'Todos'; // filtro de exchange en el buscador

// Estado de dibujo compartido
let tool = 'cursor';
let magnet = false;
let hideDrawings = false;
let tplOverride = null; // {tool, tpl}: plantilla elegida en la barra de favoritos (solo mientras esa herramienta siga activa)

// ---------- Barra de favoritos (herramientas y plantillas marcadas con ☆) ----------
const favs = { show: true, items: [], x: null, y: null, ...(JSON.parse(localStorage.getItem('cm.favTools') || 'null') ?? {}) };
const favKey = (t, tpl) => `${t}|${tpl ?? ''}`;
const isFav = (t, tpl) => favs.items.some((f) => f.tool === t && (f.tpl ?? null) === (tpl ?? null));
function saveFavs() { localStorage.setItem('cm.favTools', JSON.stringify(favs)); }
function toggleFav(t, tpl) {
  if (isFav(t, tpl)) favs.items = favs.items.filter((f) => !(f.tool === t && (f.tpl ?? null) === (tpl ?? null)));
  else { favs.items.push({ tool: t, tpl: tpl ?? null }); favs.show = true; }
  saveFavs();
  renderFavBar();
}
function renderFavBar() {
  let el = document.getElementById('fav-bar');
  if (!el) {
    el = document.createElement('div');
    el.id = 'fav-bar';
    el.className = 'fav-bar';
    document.querySelector('.workspace').append(el);
    el.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('.fb-grip')) return;
      e.preventDefault();
      const box = document.querySelector('.workspace').getBoundingClientRect(), r = el.getBoundingClientRect();
      const dx = e.clientX - r.left, dy = e.clientY - r.top;
      const move = (ev) => {
        favs.x = Math.min(Math.max(ev.clientX - box.left - dx, 0), box.width - r.width);
        favs.y = Math.min(Math.max(ev.clientY - box.top - dy, 0), box.height - r.height);
        el.style.left = `${favs.x}px`; el.style.top = `${favs.y}px`;
      };
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); saveFavs(); };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-k]');
      if (!b) return;
      const [t, tpl] = b.dataset.k.split('|');
      if (tool === t && (tplOverride?.tpl ?? '') === tpl && tplOverride) { setTool('cursor'); return; }
      setTool(t, tpl || null);
    });
    el.addEventListener('contextmenu', (e) => {
      const b = e.target.closest('button[data-k]');
      e.preventDefault();
      if (!b) return;
      const [t, tpl] = b.dataset.k.split('|');
      popMenu(e.clientX, e.clientY, [{ label: '★ Quitar de favoritos', onClick: () => toggleFav(t, tpl || null) }]);
    });
  }
  const items = favs.items.filter((f) => TOOLS[f.tool] && (!f.tpl || templateNames(f.tool).includes(f.tpl)));
  el.hidden = !favs.show || !items.length;
  el.style.left = favs.x != null ? `${favs.x}px` : '';
  el.style.top = favs.y != null ? `${favs.y}px` : '';
  el.innerHTML = '<span class="fb-grip" title="Arrastra para mover">⋮⋮</span>' + items.map((f) => {
    const st = f.tpl ? templateStyle(f.tool, f.tpl) : null;
    const name = f.tpl ? `${TOOLS[f.tool].name}: ${f.tpl}` : TOOLS[f.tool].name;
    return `<button data-k="${favKey(f.tool, f.tpl)}" title="${name.replace(/"/g, '')}">${svg(f.tool)}${f.tpl ? `<b style="color:${st?.textColor ?? st?.color ?? '#d1d4dc'}">${f.tpl.replace(/[<&]/g, '')}</b>` : ''}</button>`;
  }).join('');
  syncDrawBar();
}

function loadWorkspace() {
  try { return migrateWs(JSON.parse(localStorage.getItem(STORE_KEY))) ?? structuredClone(DEFAULT); } catch { return structuredClone(DEFAULT); }
}
function migrateWs(w) {
  try {
    if (w && LAYOUTS[w.layout] && Array.isArray(w.panes)) {
      // v2: SMC · v3: CDV · v4: Volumen — los paneles guardados antes los reciben (ajustes de TradingView)
      for (const [ver, id, first] of [[2, 'smc'], [3, 'cdv'], [4, 'volume', true]]) {
        if ((w.v ?? 1) < ver) {
          const cfg = DEFAULT_SET().find((x) => x.id === id);
          if (!cfg) continue; // esta edición no trae ese indicador
          for (const p of w.panes) {
            if (!p.indicators || p.indicators.some((x) => x.id === id)) continue;
            if (first) p.indicators.unshift(structuredClone(cfg)); else p.indicators.push(structuredClone(cfg));
          }
        }
      }
      w.v = WS_VERSION;
      return { watchOpen: true, ...w };
    }
  } catch {}
  return null;
}

function saveWorkspace() {
  // cambios de configuración de cada gráfico (indicadores, tipo, escala log, paneles): un paso del historial cada uno
  for (const p of panes) {
    if (p.cfgLast === undefined) continue;
    const c = p.cfgSnap();
    if (c === p.cfgLast) continue;
    if (!p.hist.mute) pushHist(p, { k: 'cfg', from: p.cfgLast, to: c });
    p.cfgLast = c;
  }
  ws = { v: WS_VERSION, layout: ws.layout, active, watchOpen: ws.watchOpen, sideTab: ws.sideTab, sideW: ws.sideW, colR: ws.colR, rowR: ws.rowR, col3: ws.col3, panes: panes.map((p) => p.state).concat(ws.panes.slice(panes.length)) };
  localStorage.setItem(STORE_KEY, JSON.stringify(ws));
  saveTab();
}

// ---------- Plantillas del gráfico (indicadores + ajustes + proporciones), en data/state/charttemplates.json ----------
let chartTpls = {};
fetch('/api/state/charttemplates').then((r) => r.json()).then((t) => { if (t && typeof t === 'object' && !Array.isArray(t)) chartTpls = t; }).catch(() => {});
const putChartTpls = () => fetch('/api/state/charttemplates', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(chartTpls) }).catch(() => {});
function chartTemplatesMenu(btn) {
  const r = (btn.offsetParent ? btn : document.getElementById('more-btn')).getBoundingClientRect(); // oculto en «⋯»
  const names = Object.keys(chartTpls).sort((a, b) => a.localeCompare(b));
  const esc = (x) => x.replace(/[<&]/g, '');
  const desc = (t) => `<span class="muted">${(t.indicators ?? []).map((c) => getDef(c.id)?.shortTitle ?? getDef(c.id)?.title ?? c.id).join(', ') || 'sin indicadores'}</span>`;
  popMenu(r.left, r.bottom + 4, [
    ...(names.length ? names.map((n) => ({ label: `${esc(n)} ${desc(chartTpls[n])}`, onClick: () => { current().applyTemplate(structuredClone(chartTpls[n])); saveWorkspace(); } }))
      : [{ label: '<span class="muted">Aún no hay plantillas</span>', disabled: true }]),
    '-',
    { label: '💾 Guardar plantilla del gráfico activo…', onClick: async () => {
      const n = (await ask('Guardar plantilla del gráfico', { label: 'Nombre (indicadores, ajustes y proporciones de los paneles)', ok: 'Guardar' }))?.trim();
      if (!n) return;
      if (chartTpls[n] && !(await confirmBox(`Ya existe «${n}». ¿Reemplazarla?`, { title: 'Guardar plantilla', ok: 'Reemplazar' }))) return;
      chartTpls[n] = current().template;
      putChartTpls();
    } },
    ...(names.length ? ['-', ...names.map((n) => ({ label: `✕ Borrar «${esc(n)}»`, danger: true, onClick: async () => {
      if (await confirmBox(`¿Borrar la plantilla «${n}»?`, { title: 'Borrar plantilla', ok: 'Borrar', danger: true })) { delete chartTpls[n]; putChartTpls(); }
    } }))] : []),
  ]);
}

// ---------- Pestañas (espacios de trabajo) ----------
// Cada pestaña guarda su distribución, símbolos, temporalidades, indicadores y proporciones. Solo la pestaña
// visible tiene gráficos vivos (las demás no consumen nada); al cambiar, se guardan y se reconstruyen.
// «Abrir en ventana nueva» abre esa pestaña en otra ventana (?tab=id), p. ej. para un segundo monitor.
const TABS_KEY = 'cm.tabs.v1';
const boundTab = new URLSearchParams(location.search).get('tab'); // ventana dedicada a una pestaña
const readTabs = () => { try { const t = JSON.parse(localStorage.getItem(TABS_KEY)); return t?.tabs?.length ? t : null; } catch { return null; } };
let tabs = readTabs() ?? { active: 't1', tabs: [{ id: 't1', name: '', ws }] };
let tabId = boundTab && tabs.tabs.some((t) => t.id === boundTab) ? boundTab : tabs.tabs.some((t) => t.id === tabs.active) ? tabs.active : tabs.tabs[0].id;
{
  const t = tabs.tabs.find((x) => x.id === tabId);
  const w = migrateWs(structuredClone(t.ws));
  if (w) ws = { ...w, watchOpen: ws.watchOpen, sideTab: ws.sideTab, sideW: ws.sideW };
}
const GLOBAL_KEYS = ['watchOpen', 'sideTab', 'sideW']; // panel derecho: común a todas las pestañas

function saveTab() {
  const t = readTabs() ?? tabs; // leer de nuevo: otra ventana pudo cambiar otras pestañas
  const k = t.tabs.find((x) => x.id === tabId);
  if (k) k.ws = ws; else t.tabs.push({ id: tabId, name: '', ws });
  if (!boundTab) t.active = tabId;
  tabs = t;
  localStorage.setItem(TABS_KEY, JSON.stringify(t));
  renderTabs();
}
const shortName = (sym) => { const m = meta(sym); return (m ? display(m) : sym).replace(/USDT(\.P)?$/, ''); };
function tabLabel(t) {
  if (t.name) return t.name;
  const w = t.id === tabId ? ws : t.ws;
  const syms = [...new Set((w?.panes ?? []).slice(0, w?.layout ?? 1).map((p) => p.symbol))];
  return syms.map(shortName).join(' · ') || 'Pestaña';
}
function renderTabs() {
  const box = document.getElementById('tabs');
  if (!box) return;
  const html = tabs.tabs.map((t) => `<button class="tab${t.id === tabId ? ' on' : ''}" data-id="${t.id}" title="${tabLabel(t).replace(/"/g, '')} · doble clic: renombrar · clic derecho: opciones"><span>${tabLabel(t).replace(/[<&]/g, '')}</span>${tabs.tabs.length > 1 ? '<i class="tab-x" title="Cerrar pestaña">✕</i>' : ''}</button>`).join('')
    + '<button class="tab-add" title="Nueva pestaña (con tus indicadores; elige el símbolo)">+</button>';
  if (box.innerHTML !== html) { box.innerHTML = html; fitToolbar(); }
  if (boundTab) document.title = `${tabLabel(tabs.tabs.find((t) => t.id === tabId) ?? { id: tabId })} — MonitorMarket`;
}
function switchTab(id) {
  if (id === tabId || !tabs.tabs.some((t) => t.id === id)) return;
  saveWorkspace();
  const glob = Object.fromEntries(GLOBAL_KEYS.map((k) => [k, ws[k]]));
  tabId = id;
  const w = migrateWs(structuredClone(tabs.tabs.find((t) => t.id === id).ws)) ?? structuredClone(DEFAULT);
  ws = { ...w, ...glob };
  if (boundTab) history.replaceState(null, '', `?tab=${id}`);
  buildLayout(ws.layout);
  saveWorkspace();
}
function newTab(from = ws, pick = true) {
  saveWorkspace();
  const id = 't' + Date.now().toString(36);
  const w = structuredClone(from);
  tabs.tabs.splice(tabs.tabs.findIndex((t) => t.id === tabId) + 1, 0, { id, name: '', ws: w });
  localStorage.setItem(TABS_KEY, JSON.stringify(tabs));
  switchTab(id);
  if (pick) openSearch('');
  return id;
}
function closeTab(id) {
  if (tabs.tabs.length < 2) return;
  const i = tabs.tabs.findIndex((t) => t.id === id);
  if (id === tabId) switchTab((tabs.tabs[i + 1] ?? tabs.tabs[i - 1]).id);
  tabs = readTabs() ?? tabs;
  tabs.tabs = tabs.tabs.filter((t) => t.id !== id);
  localStorage.setItem(TABS_KEY, JSON.stringify(tabs));
  renderTabs();
}
async function renameTab(id) {
  const t = tabs.tabs.find((x) => x.id === id);
  const v = await ask('Renombrar pestaña', { label: 'Nombre (vacío = los símbolos de la pestaña)', value: t.name ?? '', ok: 'Guardar' });
  if (v === null) return;
  t.name = v.trim();
  localStorage.setItem(TABS_KEY, JSON.stringify(tabs));
  renderTabs();
}
function openTabWindow(id) {
  saveWorkspace();
  window.open(`/?tab=${id}`, `cm-${id}`, 'popup=yes,width=1500,height=900');
  // que esta ventana no muestre la misma pestaña que la nueva
  if (id === tabId && !boundTab && tabs.tabs.length > 1) switchTab(tabs.tabs.find((t) => t.id !== id).id);
}
function initTabs() {
  const box = document.getElementById('tabs');
  box.addEventListener('click', (e) => {
    if (e.target.closest('.tab-add')) { newTab(); return; }
    const b = e.target.closest('.tab');
    if (!b) return;
    if (e.target.closest('.tab-x')) { e.stopPropagation(); closeTab(b.dataset.id); return; }
    switchTab(b.dataset.id);
  });
  box.addEventListener('auxclick', (e) => { const b = e.target.closest('.tab'); if (b && e.button === 1) closeTab(b.dataset.id); });
  box.addEventListener('dblclick', (e) => { const b = e.target.closest('.tab'); if (b) renameTab(b.dataset.id); });
  box.addEventListener('contextmenu', (e) => {
    const b = e.target.closest('.tab');
    if (!b) return;
    e.preventDefault();
    const id = b.dataset.id;
    popMenu(e.clientX, e.clientY, [
      { label: 'Renombrar…', onClick: () => renameTab(id) },
      { label: 'Duplicar', onClick: () => { if (id !== tabId) switchTab(id); newTab(ws, false); } },
      { label: 'Abrir en ventana nueva', onClick: () => openTabWindow(id) },
      '-',
      { label: 'Cerrar pestaña', danger: true, disabled: tabs.tabs.length < 2, onClick: () => closeTab(id) },
    ]);
  });
  // otra ventana añadió / cerró / renombró pestañas
  addEventListener('storage', (e) => { if (e.key === TABS_KEY) { const t = readTabs(); if (t) { const mine = t.tabs.find((x) => x.id === tabId); if (mine) { tabs = t; renderTabs(); } } } });
  renderTabs();
}

const meta = (s) => metaBySymbol.get(s);
let resolveSymbol = () => null;
const display = displayName;
const idOf = (m) => m.id ?? m.symbol;

// ---------- Paneles ----------
const drawApp = {
  getTool: () => tool,
  setTool: (t) => setTool(t),
  magnet: () => magnet,
  hidden: () => hideDrawings,
  syncToolbar: () => syncToolbar(),
  alert: (preset) => alerts?.open(preset),
  toggleHide: () => toggleHide(),
  tplOverride: (t) => (tplOverride && tplOverride.tool === t ? tplOverride.tpl : undefined),
  templatesChanged: () => { renderFavBar(); syncDrawBar(); },
  toast: (t, x) => alerts?.toast(t, x ?? ''),
  trade: (side, price, symbol) => { if (symbol !== current()?.symbol) return; toggleWatch(true, 'trading'); trading?.quickLimit(side, price, symbol); },
};
const ctx = {
  feed,
  meta,
  drawApp,
  settings: () => settings,
  onActivate: (p) => setActive(panes.indexOf(p)),
  onSymbolClick: () => openSearch(''),
  onTfClick: () => openTfPicker(),
  onChange: () => saveWorkspace(),
  onHistory: (p, e) => pushHist(p, e),
  onSymbolChange: () => { watchlist?.highlight(); syncToolbar(); },
  onDblMain: (p) => { if (panes.length > 1) toggleMaximize(panes.indexOf(p)); },
  onMaximize: (p) => toggleMaximize(panes.indexOf(p)),
  alerts: () => alerts,
  agenda: () => agenda,
  trading: () => trading,
  display,
  iconUrl,
  resolveSymbol: (raw) => resolveSymbol(raw),
  toast: (t, x) => alerts?.toast(t, x ?? ''),
  showError: (def, err) => showError(def, err),
  onReplay: (p, what, bar) => { trading?.onReplay(p, what, bar); if (p === current()) syncToolbar(); },
  onCrosshair: (src, info) => syncCrosshairs(src, info),
  onHeader: () => marketStatus?.poke(),
};
let marketStatus = null; // se crea cuando existen los gráficos (ver más abajo)

// Cruceta sincronizada entre los gráficos visibles (multi-gráfico), una vez por fotograma
let xhairRaf = 0, xhairNext = null;
function syncCrosshairs(src, info) {
  if (panes.length < 2 || prefs.syncCrosshair === false) return;
  xhairNext = { src, info };
  if (xhairRaf) return;
  xhairRaf = requestAnimationFrame(() => {
    xhairRaf = 0;
    const { src: s, info: i } = xhairNext;
    for (const p of panes) if (p !== s) { try { p.syncCrosshair(i); } catch {} }
  });
}

function buildLayout(layout) {
  const n = paneCount(layout);
  panes.forEach((p) => p.destroy());
  panes = [];
  maximized = null;
  grid.className = `grid layout-${layout}`;
  for (let i = 0; i < n; i++) {
    const st = ws.panes[i] ?? DEFAULT.panes[i];
    const p = new ChartPane(grid, { ...st }, ctx);
    p.cfgLast = p.cfgSnap(); // punto de partida del historial de configuración
    if (layout === 3 && i === 0) p.el.style.gridRow = '1 / span 2'; // 3 gráficos: uno grande a la izquierda y dos a la derecha
    // Alt + clic: expandir / restaurar este gráfico
    p.el.addEventListener('pointerdown', (e) => {
      if (e.altKey && e.button === 0 && panes.length > 1) { e.stopPropagation(); e.preventDefault(); toggleMaximize(panes.indexOf(p)); }
    }, true);
    panes.push(p);
  }
  setActive(Math.min(ws.active ?? 0, n - 1));
  buildSplitters(layout);
  const lb = document.getElementById('layout-btn');
  const L = LAYOUT_OPTS.find((x) => x.n === layout) ?? LAYOUT_OPTS[0];
  lb.querySelector('.lay-ico').innerHTML = L.svg;
  lb.title = `Distribución: ${L.name}`;
}

// ---------- Distribución (1, 2, 3 o 4 gráficos) ----------
const LAYOUT_OPTS = [
  { n: 1, name: '1 gráfico', svg: '<svg viewBox="0 0 18 14"><rect x="1" y="1" width="16" height="12" rx="1.5"/></svg>' },
  { n: 2, name: '2 gráficos', svg: '<svg viewBox="0 0 18 14"><rect x="1" y="1" width="7.2" height="12" rx="1.5"/><rect x="9.8" y="1" width="7.2" height="12" rx="1.5"/></svg>' },
  { n: 5, name: '3 gráficos en columnas', svg: '<svg viewBox="0 0 18 14"><rect x="1" y="1" width="4.4" height="12" rx="1.2"/><rect x="6.8" y="1" width="4.4" height="12" rx="1.2"/><rect x="12.6" y="1" width="4.4" height="12" rx="1.2"/></svg>' },
  { n: 3, name: '3 gráficos', svg: '<svg viewBox="0 0 18 14"><rect x="1" y="1" width="7.2" height="12" rx="1.5"/><rect x="9.8" y="1" width="7.2" height="5.2" rx="1.2"/><rect x="9.8" y="7.8" width="7.2" height="5.2" rx="1.2"/></svg>' },
  { n: 4, name: '4 gráficos', svg: '<svg viewBox="0 0 18 14"><rect x="1" y="1" width="7.2" height="5.2" rx="1.2"/><rect x="9.8" y="1" width="7.2" height="5.2" rx="1.2"/><rect x="1" y="7.8" width="7.2" height="5.2" rx="1.2"/><rect x="9.8" y="7.8" width="7.2" height="5.2" rx="1.2"/></svg>' },
];
function setLayout(n) {
  if (!LAYOUT_OPTS.some((x) => x.n === n) || n === ws.layout) return;
  saveWorkspace();
  ws.layout = n;
  buildLayout(n);
  saveWorkspace();
}
function layoutCard(btn) {
  if (btn.classList.contains('open')) { document.querySelectorAll('.drop-card').forEach((m) => m.close?.()); return; }
  const el = popCard(btn, LAYOUT_OPTS.map((x) => `<button data-layout="${x.n}" class="dc-row lay-row ${x.n === ws.layout ? 'on' : ''}">${x.svg}<span>${x.name}</span></button>`).join(''), 'lay-card');
  el.onclick = (e) => { const b = e.target.closest('[data-layout]'); if (b) { setLayout(Number(b.dataset.layout)); el.close(); } };
}

/** Captura de lo que se ve: 1 gráfico → ese; 2, 3 o 4 → una sola imagen con todos, en su posición. */
function screenshotAll() {
  const vis = panes.filter((p) => p.el.offsetWidth > 0 && p.el.offsetHeight > 0);
  if (!vis.length) return;
  const shots = vis.map((p) => ({ p, c: p.shotCanvas(), r: p.$('.chart').getBoundingClientRect() }));
  let out;
  if (shots.length === 1) out = shots[0].c;
  else {
    const scale = Math.max(...shots.map((s) => s.c.width / Math.max(1, s.r.width)));
    const x0 = Math.min(...shots.map((s) => s.r.left)), y0 = Math.min(...shots.map((s) => s.r.top));
    const x1 = Math.max(...shots.map((s) => s.r.right)), y1 = Math.max(...shots.map((s) => s.r.bottom));
    out = document.createElement('canvas');
    out.width = Math.round((x1 - x0) * scale);
    out.height = Math.round((y1 - y0) * scale);
    const g = out.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, out.width, out.height);
    for (const s of shots) g.drawImage(s.c, Math.round((s.r.left - x0) * scale), Math.round((s.r.top - y0) * scale), Math.round(s.r.width * scale), Math.round(s.r.height * scale));
  }
  const d = new Date();
  out = withShotHeader(out, shots.length === 1 ? shots[0].c.width / Math.max(1, shots[0].r.width) : Math.max(...shots.map((s) => s.c.width / Math.max(1, s.r.width))), d);
  const p2 = (n) => String(n).padStart(2, '0');
  const names = [...new Set(shots.map((s) => s.c.shotName))].join('+').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
  const a = document.createElement('a');
  a.download = `${names}_${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}-${p2(d.getMinutes())}-${p2(d.getSeconds())}.png`;
  a.href = out.toDataURL('image/png');
  a.click();
}

/** Franja fina arriba de la captura (como un margen): fecha y hora en la zona del gráfico · «Creado en MonitorMarket (By G0Invest)». */
const shotLogo = Object.assign(new Image(), { src: '/favicon.svg' });
function withShotHeader(src, scale, when) {
  const s = Math.max(1, scale || 1);
  const H = Math.round(24 * s);
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height + H;
  const g = out.getContext('2d');
  g.fillStyle = '#101013';
  g.fillRect(0, 0, out.width, H);
  g.fillStyle = '#26272b';
  g.fillRect(0, H - Math.max(1, Math.round(s)), out.width, Math.max(1, Math.round(s)));
  g.drawImage(src, 0, H);
  // hora del gráfico (la misma que su eje de tiempo) y su desfase respecto a UTC
  const sec = toChartTime(when.getTime());
  const off = sec - Math.floor(when.getTime() / 1000);
  const oh = Math.trunc(Math.abs(off) / 3600), om = Math.round((Math.abs(off) % 3600) / 60);
  const utc = `UTC${off < 0 ? '−' : '+'}${oh}${om ? `:${String(om).padStart(2, '0')}` : ''}`;
  const stamp = new Intl.DateTimeFormat(LOCALE, { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date(sec * 1000));
  const font = (w) => `${w} ${Math.round(11.5 * s)}px -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
  g.textBaseline = 'middle';
  const y = (H - Math.max(1, Math.round(s))) / 2;
  const pad = Math.round(10 * s);
  g.font = font(500);
  g.fillStyle = '#9a9ca3';
  g.textAlign = 'left';
  g.fillText(`${stamp} (${utc})`, pad, y);
  // derecha: logo + «Creado en MonitorMarket (By G0Invest)»
  g.textAlign = 'right';
  const by = ' (By G0Invest)';
  g.font = font(400);
  const wBy = g.measureText(by).width;
  g.fillStyle = '#7d8089';
  g.fillText(by, out.width - pad, y);
  g.font = font(600);
  const name = 'MonitorMarket';
  const wName = g.measureText(name).width;
  g.fillStyle = '#d1d4dc';
  g.fillText(name, out.width - pad - wBy, y);
  g.font = font(400);
  const pre = `${t('Creado en')} `;
  const wPre = g.measureText(pre).width;
  g.fillStyle = '#7d8089';
  g.fillText(pre, out.width - pad - wBy - wName, y);
  if (shotLogo.complete && shotLogo.naturalWidth) {
    const L = Math.round(14 * s);
    g.drawImage(shotLogo, out.width - pad - wBy - wName - wPre - L - Math.round(6 * s), Math.round(y - L / 2), L, L);
  }
  return out;
}

// ---------- Tamaños: separadores entre gráficos y ancho del panel derecho (arrastrar; doble clic = restablecer) ----------
const clampR = (v) => Math.min(0.85, Math.max(0.15, v));
const col3 = () => { const [a, b] = Array.isArray(ws.col3) ? ws.col3 : [1 / 3, 2 / 3]; return [Math.min(0.8, Math.max(0.1, a)), Math.min(0.9, Math.max(a + 0.1, b))]; };
function applyGridSizes() {
  if (ws.layout === 5) {
    const [a, b] = col3();
    grid.style.gridTemplateColumns = `${a}fr ${b - a}fr ${1 - b}fr`;
    grid.style.gridTemplateRows = '';
    grid.querySelectorAll('.splitter.col').forEach((x) => { x.style.left = `calc(${(Number(x.dataset.i) ? b : a) * 100}% - 3px)`; });
    return;
  }
  const c = clampR(ws.colR ?? 0.5), r = clampR(ws.rowR ?? 0.5);
  grid.style.gridTemplateColumns = ws.layout > 1 ? `${c}fr ${1 - c}fr` : '';
  grid.style.gridTemplateRows = ws.layout >= 3 ? `${r}fr ${1 - r}fr` : '';
  grid.querySelectorAll('.splitter.col').forEach((x) => { x.style.left = `calc(${c * 100}% - 3px)`; });
  grid.querySelectorAll('.splitter.row').forEach((x) => { x.style.top = `calc(${r * 100}% - 3px)`; x.style.left = ws.layout === 3 ? `${c * 100}%` : ''; });
}
function buildSplitters(layout) {
  const n = paneCount(layout);
  grid.querySelectorAll('.splitter').forEach((x) => x.remove());
  const add = (kind, i = 0) => {
    const sp = document.createElement('div');
    sp.className = `splitter ${kind}`;
    sp.dataset.i = i;
    sp.title = layout === 5 ? 'Arrastra para cambiar el tamaño · doble clic: tres partes iguales' : 'Arrastra para cambiar el tamaño · doble clic: mitad y mitad';
    sp.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      sp.setPointerCapture(e.pointerId);
      sp.classList.add('drag');
      const box = grid.getBoundingClientRect();
      const move = (ev) => {
        const x = (ev.clientX - box.left) / box.width;
        if (layout === 5) { const [a, b] = col3(); ws.col3 = i ? [a, Math.min(0.9, Math.max(a + 0.1, x))] : [Math.min(b - 0.1, Math.max(0.1, x)), b]; }
        else if (kind === 'col') ws.colR = clampR(x);
        else ws.rowR = clampR((ev.clientY - box.top) / box.height);
        applyGridSizes();
      };
      const up = () => { sp.classList.remove('drag'); sp.removeEventListener('pointermove', move); sp.removeEventListener('pointerup', up); saveWorkspace(); };
      sp.addEventListener('pointermove', move);
      sp.addEventListener('pointerup', up);
    });
    sp.addEventListener('dblclick', () => { if (layout === 5) ws.col3 = [1 / 3, 2 / 3]; else if (kind === 'col') ws.colR = 0.5; else ws.rowR = 0.5; applyGridSizes(); saveWorkspace(); });
    grid.append(sp);
  };
  if (layout === 5) { add('col', 0); add('col', 1); }
  else {
    if (n > 1) add('col');
    if (n >= 3) add('row');
  }
  applyGridSizes();
}
function initSideResizer() {
  const side = document.getElementById('side');
  // el panel nunca se come los gráficos: como mucho ~30 % de la ventana (pantalla dividida)
  const apply = () => { side.style.width = `${Math.min(720, Math.max(230, ws.sideW ?? 340), Math.max(230, Math.round(innerWidth * 0.3)))}px`; };
  apply();
  addEventListener('resize', apply);
  const h = document.createElement('div');
  h.className = 'side-resizer';
  h.title = 'Arrastra para cambiar el ancho del panel · doble clic: ancho normal';
  side.append(h);
  h.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    h.classList.add('drag');
    const right = side.getBoundingClientRect().right;
    const move = (ev) => { ws.sideW = Math.round(right - ev.clientX); apply(); };
    const up = () => { h.classList.remove('drag'); h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); ws.sideW = side.offsetWidth; saveWorkspace(); };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', up);
  });
  h.addEventListener('dblclick', () => { ws.sideW = 340; apply(); saveWorkspace(); });
}

function toggleMaximize(i = active) {
  if (panes.length < 2) return;
  maximized = maximized === i ? null : i;
  grid.classList.toggle('maximized', maximized !== null);
  panes.forEach((p, k) => p.el.classList.toggle('max', k === maximized));
  if (maximized !== null) setActive(maximized);
  requestAnimationFrame(() => panes.forEach((p) => p.wake()));
}

function setActive(i) {
  if (i < 0 || i >= panes.length) return;
  active = i;
  panes.forEach((p, k) => p.setActive(k === i && panes.length > 1));
  if (maximized !== null && maximized !== i) { maximized = i; panes.forEach((p, k) => p.el.classList.toggle('max', k === i)); }
  syncToolbar();
  watchlist?.highlight();
  saveWorkspace();
}

const current = () => panes[active];

/** Algún exchange tardó al arrancar: se piden de nuevo los símbolos y se completan (precisión y nombre incluidos). */
async function completeSymbols(tries = 0) {
  try {
    const info = await feed.symbols();
    const missing = panes.filter((p) => !metaBySymbol.has(p.symbol));
    for (const m of info.symbols) if (!metaBySymbol.has(idOf(m))) { symbols.push(m); metaBySymbol.set(idOf(m), m); }
    resolveSymbol = makeResolver(symbols);
    for (const p of missing) if (metaBySymbol.has(p.symbol)) p.load();
    syncToolbar();
    watchlist?.render?.();
    if (info.partial && tries < 5) setTimeout(() => completeSymbols(tries + 1), 4000);
  } catch {}
}

// «gráfico» desde Mi cuenta: abre ese instrumento en el gráfico activo
addEventListener('cm:open-symbol', (e) => {
  const id = e.detail;
  if (typeof id !== 'string' || !current()) return;
  document.querySelector('.dialog.app-cfg')?.closest('.modal')?.remove();
  if (!metaBySymbol.has(id)) { const m = { id, symbol: id.split(':').pop(), display: id.split(':').pop(), exchange: id.split(':')[0], base: id.split(':').pop(), quote: '', kind: 'crypto', precision: 2, tick: 0.01 }; symbols.push(m); metaBySymbol.set(id, m); }
  applySymbol(id);
});

function applySymbol(symbol, nav = false) {
  releaseDrawing();
  const p = current();
  // un paso del historial de ESTE gráfico (con la vista que tenía, para volver tal cual con Ctrl+Z)
  if (!nav && p && symbol && symbol !== p.symbol) pushHist(p, { k: 'sym', from: p.symbol, to: symbol, vFrom: p.viewSnap() });
  p.setSymbol(symbol);
  syncToolbar();
  saveWorkspace();
}

function applyTf(tf, nav = false) {
  if (!nav && !timeframes.includes(tf)) return;
  releaseDrawing();
  const p = current();
  if (!nav && p && tf !== p.tf) pushHist(p, { k: 'tf', from: p.tf, to: tf, vFrom: p.viewSnap() });
  p.setTf(tf);
  syncToolbar();
  saveWorkspace();
}

function syncToolbar() {
  const p = current();
  if (!p) return;
  syncHist();
  document.querySelector('#tf-btn .tf-cur').textContent = tfName(p.tf);
  const m = meta(p.symbol);
  const btn = document.getElementById('sym-btn');
  btn.querySelector('.sym-name').textContent = m ? display(m) : p.symbol;
  const ico = btn.querySelector('.sym-ico');
  const src = m ? iconUrl(m) : '';
  if (ico.getAttribute('src') !== src) ico.src = src;
  btn.title = m?.desc ? `${m.desc} · buscar símbolo` : 'Buscar símbolo (o empieza a escribir)';
  fitToolbar();
  const ct = CHART_TYPES.find((x) => x.id === p.chartType) ?? CHART_TYPES[0];
  const ctb = document.getElementById('ctype-btn');
  ctb.querySelector('.ct-ico').innerHTML = ct.svg;
  ctb.title = `Tipo de gráfico: ${ct.name}`;
  document.getElementById('replay-btn').classList.toggle('on', !!(p.replay || p.replaySelecting));
  if (trading && !trading.replay) trading.renderForm();
}

// ---------- Barra superior ----------
function buildToolbar() {
  document.getElementById('tf-btn').onclick = (e) => tfCard(e.currentTarget);
  document.getElementById('ctype-btn').onclick = (e) => chartTypeCard(e.currentTarget);
  document.getElementById('more-btn').onclick = (e) => toolbarMoreMenu(e.currentTarget);
  new ResizeObserver(() => fitToolbar()).observe(document.querySelector('.toolbar'));
  document.getElementById('sym-btn').onclick = () => openSearch('');
  document.getElementById('cfg-btn').onclick = () => openAppConfig();
  document.getElementById('help-btn').onclick = openHelp;
  document.querySelectorAll('.side-strip [data-tab]').forEach((b) => {
    b.onclick = () => { toggleWatch(undefined, b.dataset.tab); if (b.dataset.tab === 'ai' && ws.watchOpen && ws.sideTab === 'ai') aiPanel?.ta.focus(); };
  });
  document.getElementById('shot-btn').onclick = () => screenshotAll();
  document.getElementById('layout-btn').onclick = (e) => layoutCard(e.currentTarget);
  document.getElementById('replay-btn').onclick = () => toggleReplay();
  document.getElementById('tpl-btn').onclick = (e) => chartTemplatesMenu(e.currentTarget);

  document.getElementById('ind-btn').onclick = () => openIndicators();
}

// ---------- Tarjetas desplegables: temporalidad y tipo de gráfico ----------
const tfName = (tf) => (tf.endsWith('m') ? tf : tf === '1w' ? '1S' : tf.toUpperCase());
const CHART_TYPES = [
  { id: 'candles', name: 'Velas', svg: '<svg viewBox="0 0 20 20"><path d="M6 2.5v15M14 2.5v15"/><rect x="4" y="6" width="4" height="7.5" rx=".5" class="fill"/><rect x="12" y="5" width="4" height="8.5" rx=".5"/></svg>' },
  { id: 'hollow', name: 'Velas huecas', svg: '<svg viewBox="0 0 20 20"><path d="M6 2.5V6M6 13.5v4M14 2.5V5M14 13.5v4"/><rect x="4" y="6" width="4" height="7.5" rx=".5"/><rect x="12" y="5" width="4" height="8.5" rx=".5"/></svg>' },
  { id: 'line', name: 'Línea', svg: '<svg viewBox="0 0 20 20"><path d="M2.5 15l4.5-5.5 3.5 3 7-8"/></svg>' },
];
/** Tarjeta flotante bajo un botón (se cierra al hacer clic fuera o con Esc). */
function popCard(anchor, html, cls = '') {
  document.querySelectorAll('.menu.pop-menu').forEach((m) => m.remove());
  const a = anchor.offsetParent ? anchor : document.getElementById('more-btn');
  const r = a.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = `menu pop-menu drop-card ${cls}`;
  el.innerHTML = html;
  document.body.append(el);
  const w = el.getBoundingClientRect().width;
  el.style.left = `${Math.max(6, Math.min(r.left, innerWidth - w - 6))}px`;
  el.style.top = `${r.bottom + 4}px`;
  const off = (e) => { if (!el.contains(e.target) && !a.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const close = () => { el.remove(); a.classList.remove('open'); document.removeEventListener('pointerdown', off, true); document.removeEventListener('keydown', esc, true); };
  setTimeout(() => document.addEventListener('pointerdown', off, true), 0);
  document.addEventListener('keydown', esc, true);
  a.classList.add('open');
  el.close = close;
  return el;
}
function tfCard(btn) {
  if (btn.classList.contains('open')) { document.querySelectorAll('.drop-card').forEach((m) => m.close?.()); return; }
  const cur = current()?.tf;
  const groups = [['Minutos', (t) => t.endsWith('m')], ['Horas', (t) => t.endsWith('h')], ['Días y semanas', (t) => /[dw]$/.test(t)]];
  const html = groups.map(([n, f]) => {
    const list = timeframes.filter(f);
    return list.length ? `<div class="dc-sec">${n}</div><div class="dc-grid">${list.map((t) => `<button data-tf="${t}" class="${t === cur ? 'on' : ''}">${tfName(t)}</button>`).join('')}</div>` : '';
  }).join('') + '<div class="dc-hint">Escribe 15, 4h o 1d y Enter</div>';
  const el = popCard(btn, html, 'tf-card');
  el.onclick = (e) => { const b = e.target.closest('[data-tf]'); if (b) { applyTf(b.dataset.tf); el.close(); } };
}
function chartTypeCard(btn) {
  if (btn.classList.contains('open')) { document.querySelectorAll('.drop-card').forEach((m) => m.close?.()); return; }
  const cur = current()?.chartType;
  const el = popCard(btn, CHART_TYPES.map((t) => `<button data-ct="${t.id}" class="dc-row ${t.id === cur ? 'on' : ''}">${t.svg}<span>${t.name}</span></button>`).join(''), 'ct-card');
  el.onclick = (e) => { const b = e.target.closest('[data-ct]'); if (b) { current().setChartType(b.dataset.ct); syncToolbar(); saveWorkspace(); el.close(); } };
}

// ---------- Barra superior adaptable: nada se superpone en pantalla dividida o ventanas estrechas ----------
// Niveles: 1 iconos sin texto · 2 solo la temporalidad activa (+▾) · 3 y 4 elementos con data-more al menú «⋯» · 5 compacto.
let fitRaf = 0;
function fitToolbar() {
  cancelAnimationFrame(fitRaf);
  fitRaf = requestAnimationFrame(() => {
    const bar = document.querySelector('.toolbar');
    const prev = Number(bar.dataset.fit ?? 0);
    for (let i = 1; i <= 5; i++) bar.classList.remove(`fit-${i}`);
    let lvl = 0;
    while (lvl < 5 && bar.scrollWidth > bar.clientWidth + 1) bar.classList.add(`fit-${++lvl}`);
    bar.dataset.fit = lvl;
    if (lvl !== prev) document.querySelectorAll('.menu.pop-menu').forEach((m) => m.remove());
  });
}
function toolbarMoreMenu(btn) {
  const lvl = Number(document.querySelector('.toolbar').dataset.fit ?? 0);
  const items = [];
  for (const el of document.querySelectorAll('.toolbar [data-more]')) {
    if (Number(el.dataset.more) > lvl) continue;
    if (items.length && items.at(-1) !== '-') items.push('-');
    if (el.id === 'layout-btn') {
      for (const x of LAYOUT_OPTS) items.push({ label: `<span class="more-it">${x.svg}${x.name}${x.n === ws.layout ? ' ✓' : ''}</span>`, onClick: () => setLayout(x.n) });
      continue;
    }
    const btns = el.matches('button') ? [el] : [...el.querySelectorAll('button')];
    for (const b of btns) {
      const ico = b.querySelector('svg')?.outerHTML ?? '';
      const on = b.classList.contains('on') ? ' ✓' : '';
      items.push({ label: `<span class="more-it">${ico}${(b.title || b.textContent).split(' (')[0].split(':')[0].trim()}${on}</span>`, onClick: () => b.click() });
    }
  }
  const r = btn.getBoundingClientRect();
  popMenu(r.right - 240, r.bottom + 4, items);
}

marketStatus = new MarketStatus({ panes: () => panes, feed });

feed.onStatus((s) => {
  const el = document.getElementById('status');
  el.className = `status ${s}`;
  el.title = s === 'live' ? 'Tiempo real conectado' : 'Reconectando…';
});

// ---------- Barra de dibujo (izquierda) ----------
const ICONS = {
  cursor: '<path d="M5 3l12 7-5 1.5L9.5 17z"/>',
  trend: '<path d="M4 16L16 4"/><circle cx="4" cy="16" r="1.8"/><circle cx="16" cy="4" r="1.8"/>',
  hray: '<path d="M4 10h13"/><circle cx="4" cy="10" r="1.8"/>',
  hline: '<path d="M2 10h16"/>',
  vline: '<path d="M10 2v16"/>',
  rect: '<rect x="4" y="5" width="12" height="10" rx="0.5"/>',
  fib: '<path d="M3 4h14M3 8h14M3 12h14M3 16h14" /><path d="M4 16L16 4" stroke-dasharray="2 2"/>',
  magnet: '<path d="M5 4v6a5 5 0 0 0 10 0V4h-3v6a2 2 0 0 1-4 0V4z"/>',
  eye: '<path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5z"/><circle cx="10" cy="10" r="2"/>',
  keep: '<rect x="5" y="9" width="10" height="8" rx="1"/><path d="M7 9V6a3 3 0 0 1 6 0v3"/>',
  trash: '<path d="M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11"/>',
  arrow: '<path d="M4 16L15 5"/><path d="M9 5h6v6"/>',
  path: '<path d="M3 15l4-6 4 4 6-8"/><path d="M13.2 5h3.8v3.8"/><circle cx="3" cy="15" r="1.4"/><circle cx="7" cy="9" r="1.4"/><circle cx="11" cy="13" r="1.4"/>',
  triangle: '<path d="M10 3.5L17 16H3z"/>',
  channel: '<path d="M3 12.5L15 4.5M5 16.5L17 8.5"/><path d="M4 14.5L16 6.5" stroke-dasharray="1.6 1.8" opacity=".7"/>',
  brush: '<path d="M16.5 3.5c-2 1-5.5 4.6-7.4 7.2l1.9 1.9c2.6-1.9 6.2-5.4 7.2-7.4z"/><path d="M8.4 11.4c-1.8 0-3 1.2-3.2 3-.1 1-.8 1.8-1.7 2.1 2.6.9 5.9.3 6.6-2.4z"/>',
  measure: '<path d="M3 13.5L13.5 3 17 6.5 6.5 17z"/><path d="M6 10.5l1.5 1.5M8.5 8l1.5 1.5M11 5.5l1.5 1.5"/>',
  pricerange: '<path d="M4 3h12M4 17h12M10 5v10"/><path d="M8 7l2-2 2 2M8 13l2 2 2-2"/>',
  daterange: '<path d="M3 4v12M17 4v12M5 10h10"/><path d="M7 8l-2 2 2 2M13 8l2 2-2 2"/>',
  datepricerange: '<rect x="3" y="3" width="14" height="14" rx="1" stroke-dasharray="2 2"/><path d="M10 5v10M5 10h10"/>',
  long: '<rect x="3" y="3" width="14" height="14" rx="1"/><path d="M3 11.5h14"/><path d="M10 9.5V5M7.8 7.2L10 5l2.2 2.2"/>',
  short: '<rect x="3" y="3" width="14" height="14" rx="1"/><path d="M3 8.5h14"/><path d="M10 10.5V15M7.8 12.8L10 15l2.2-2.2"/>',
  star: '<path d="M10 2.8l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L2.8 8.1l5-.7z"/>',
};
const TOOL_KEYS = { long: '', short: '', cursor: 'Esc', trend: 'Alt+T', arrow: '', path: '', triangle: '', channel: '', hray: 'Alt+J', hline: 'Alt+H', vline: 'Alt+V', rect: 'Alt+Mayús+R', brush: '', fib: 'Alt+F', measure: 'Mayús+clic', pricerange: '', daterange: '', datepricerange: '' };
const svg = (k) => `<svg viewBox="0 0 20 20">${ICONS[k]}</svg>`;

function buildDrawBar() {
  const bar = document.getElementById('draw-bar');
  const tools = ['cursor', 'trend', 'arrow', 'path', 'hray', 'hline', 'vline', 'channel', 'rect', 'triangle', 'brush', 'fib', '|', 'long', 'short', '|', 'measure', 'pricerange', 'daterange', 'datepricerange'];
  const tip = (t) => (t === 'cursor' ? 'Cursor (Esc)' : `${TOOLS[t].name}${TOOL_KEYS[t] ? ` (${TOOL_KEYS[t]})` : ''}${TOOLS[t].multi ? ' · clic en cada punto; doble clic o Enter termina' : TOOLS[t].points === 3 ? ' · 3 clics' : ''} · ${ONE_SHOT.has(t) ? 'se suelta al colocarla' : 'sigue activa para dibujar varias; la sueltan el clic derecho, Esc o cualquier otra acción'} · clic derecho aquí: plantillas y favoritos`);
  bar.innerHTML = tools.map((t) => (t === '|' ? '<div class="db-sep"></div>' : `<button data-tool="${t}" title="${tip(t)}">${svg(t)}<i class="tpl-dot"></i></button>`)).join('')
    + '<div class="db-sep"></div>'
    + `<button data-act="favs" title="Barra de favoritos (clic derecho en una herramienta para añadirla)">${svg('star')}</button>`
    + `<button data-act="magnet" title="Imán: ancla a apertura/máximo/mínimo/cierre">${svg('magnet')}</button>`
    + `<button data-act="hide" title="Ocultar / mostrar dibujos (Ctrl+Alt+H)">${svg('eye')}</button>`
    + `<button data-act="clear" title="Borrar todos los dibujos de este símbolo">${svg('trash')}</button>`;
  bar.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.tool) setTool(b.dataset.tool === tool ? 'cursor' : b.dataset.tool);
    else if (b.dataset.act === 'favs') { favs.show = !favs.show; saveFavs(); renderFavBar(); }
    else if (b.dataset.act === 'magnet') { magnet = !magnet; syncDrawBar(); }
    else if (b.dataset.act === 'hide') toggleHide();
    else if (b.dataset.act === 'clear') {
      const p = current();
      const n = DrawingStore.list(p.drawings.symbol).length;
      if (n) confirmBox(`¿Borrar los ${n} dibujos de ${display(meta(p.symbol) ?? { symbol: p.symbol })}? (Ctrl+Z para deshacer)`, { title: 'Borrar dibujos', ok: 'Borrar', danger: true }).then((y) => { if (y) p.drawings.clearAll(); });
    }
  };
  // clic derecho en una herramienta: dibujar con una plantilla guardada (FLOOR, ROOF…) o con el estilo predeterminado
  bar.oncontextmenu = (e) => {
    const b = e.target.closest('button[data-tool]');
    e.preventDefault();
    if (!b || b.dataset.tool === 'cursor') return;
    const t = b.dataset.tool, act = activeTemplate(t), names = templateNames(t);
    const r = b.getBoundingClientRect();
    const esc = (x) => x.replace(/[<&]/g, '');
    const favItem = (tpl) => {
      const on = isFav(t, tpl);
      return { label: `${on ? '★ Quitar de' : '☆ Añadir a'} favoritos: ${tpl ? `«${esc(tpl)}»` : TOOLS[t].name}`, onClick: () => toggleFav(t, tpl) };
    };
    popMenu(r.right + 4, r.top, [
      { label: `${act ? '' : '✓ '}Predeterminado <span class="muted">${hasUserDefault(t) ? '(el tuyo)' : '(del sistema)'}</span>`, onClick: () => { setActiveTemplate(t, null); setTool(t); } },
      ...(names.length ? names.map((n) => ({ label: `${n === act ? '✓ ' : ''}${esc(n)}`, onClick: () => { setActiveTemplate(t, n); setTool(t); } }))
        : t === 'measure' ? [] : [{ label: '<span class="muted">Sin plantillas: guárdalas desde un dibujo (Plantilla ▾)</span>', disabled: true }]),
      '-', favItem(null), ...names.map((n) => favItem(n)),
    ]);
  };
  syncDrawBar();
  templatesLoaded.then(renderFavBar);
}
/** Cualquier otra acción en la app: suelta la herramienta y quita la selección de dibujos (sin clic derecho obligatorio). */
function releaseDrawing() {
  if (tool !== 'cursor') setTool('cursor');
  panes.forEach((p) => p.drawings.release());
}
// clic fuera de los gráficos y de lo que edita dibujos (barra de dibujo, barra flotante, menús, diálogos, paleta de color)
document.addEventListener('pointerdown', (e) => {
  const t = e.target;
  if (!(t instanceof Element)) return;
  if (t.closest('.chart, .draw-float, #draw-bar, #fav-bar, .menu, .modal, .clr-pop, .hist-btns')) return;
  releaseDrawing();
}, true);

// ---------- Deshacer / Rehacer: TODO lo que se hace en el gráfico activo ----------
// Cada gráfico lleva su historial (p.hist): vista (mover, zoom, escalas, botón «A», », Alt+R), activo, temporalidad y
// configuración (indicadores, sus ajustes y paneles, tipo de gráfico, escala log). Los dibujos (crear, mover, color,
// estilo, borrar…) tienen el suyo en DrawingStore. Ctrl+Z deshace lo MÁS RECIENTE de los dos; Ctrl+Y lo rehace en orden.
const drawKey = () => current()?.drawings.symbol;
function pushHist(p, e) {
  if (!p?.hist) return;
  e.at = tick();
  p.hist.back.push(e);
  if (p.hist.back.length > 200) p.hist.back.shift();
  p.hist.fwd = []; // una acción nueva invalida lo que se podía rehacer (también en los dibujos)
  DrawingStore.clearRedo(p.drawings.symbol);
  if (p === current()) syncHist();
}
// un cambio nuevo en los dibujos invalida lo deshecho del gráfico que los muestra
DrawingStore.onEdit((sym) => { for (const p of panes) if (p.drawings.symbol === sym && p.hist.fwd.length) p.hist.fwd = []; });
async function runHist(p, e, back) {
  p.hist.mute++;
  try {
    if (e.k === 'view') p.applyView(back ? e.from : e.to);
    else if (e.k === 'cfg') { p.applyCfg(back ? e.from : e.to); p.cfgLast = p.cfgSnap(); syncToolbar(); saveWorkspace(); }
    else if (e.k === 'sym' || e.k === 'tf') {
      if (back) e.vTo = p.viewSnap(); else e.vFrom = p.viewSnap(); // para volver después a esta misma vista
      const target = back ? e.from : e.to, view = back ? e.vFrom : e.vTo;
      const i = panes.indexOf(p);
      if (i !== active) setActive(i);
      if (e.k === 'sym') applySymbol(target, true); else applyTf(target, true);
      await Promise.race([p.whenLoaded(), new Promise((r) => setTimeout(r, 15000))]);
      if (view && view.sym === p.symbol && view.tf === p.tf) {
        p.applyView(view);
        // la escala de precios cambia de ancho al pintar el nuevo activo: se vuelve a encajar cuando ya está
        await new Promise((r) => setTimeout(r, 250));
        if (view.sym === p.symbol && view.tf === p.tf) p.applyView(view);
      }
    }
  } finally { p.hist.mute--; }
}
async function histStep(p, back) {
  const k = p.drawings.symbol;
  const from = back ? p.hist.back : p.hist.fwd, to = back ? p.hist.fwd : p.hist.back;
  const e = from.at(-1);
  const dAt = !k ? -1 : back ? (DrawingStore.canUndo(k) ? DrawingStore.undoAt(k) : -1) : (DrawingStore.canRedo(k) ? DrawingStore.redoAt(k) : -1);
  if (e && e.at > dAt) {
    from.pop();
    await runHist(p, e, back);
    e.at = tick();
    to.push(e);
    return;
  }
  if (k && (back ? DrawingStore.undo(k) : DrawingStore.redo(k))) p.drawings.release();
}
// en cola por gráfico: varios Ctrl+Z seguidos se aplican uno tras otro (volver a un activo espera a que cargue)
function queueHist(back) {
  const p = current();
  if (!p) return;
  releaseDrawing();
  p.hist.q = (p.hist.q ?? Promise.resolve()).then(() => histStep(p, back)).catch((err) => console.warn('historial', err)).finally(syncHist);
}
const undoDrawing = () => queueHist(true);
const redoDrawing = () => queueHist(false);
function syncHist() {
  const k = drawKey();
  const p = current();
  const u = document.getElementById('undo-btn'), r = document.getElementById('redo-btn');
  if (!u || !r) return;
  u.disabled = !(k && DrawingStore.canUndo(k)) && !p?.hist?.back.length;
  r.disabled = !(k && DrawingStore.canRedo(k)) && !p?.hist?.fwd.length;
}
DrawingStore.onAny(() => syncHist());
document.getElementById('undo-btn').onclick = undoDrawing;
document.getElementById('redo-btn').onclick = redoDrawing;

function setTool(t, override) {
  tool = t;
  tplOverride = override !== undefined ? { tool: t, tpl: override } : tplOverride?.tool === t ? tplOverride : null;
  if (t === 'cursor') panes.forEach((p) => { p.drawings.el.style.cursor = ''; });
  syncDrawBar();
}
function toggleHide() {
  hideDrawings = !hideDrawings;
  panes.forEach((p) => p.drawings.refresh());
  syncDrawBar();
}
function syncDrawBar() {
  document.querySelectorAll('#draw-bar [data-tool]').forEach((b) => {
    b.classList.toggle('on', b.dataset.tool === tool);
    const act = b.dataset.tool !== 'cursor' && activeTemplate(b.dataset.tool);
    b.classList.toggle('has-tpl', !!act);
    b.querySelector('.tpl-dot').title = act ? `Plantilla: ${act}` : '';
  });
  document.querySelector('#draw-bar [data-act=magnet]')?.classList.toggle('on', magnet);
  document.querySelector('#draw-bar [data-act=hide]')?.classList.toggle('on', hideDrawings);
  document.querySelector('#draw-bar [data-act=favs]')?.classList.toggle('on', !!favs.show);
  document.querySelectorAll('#fav-bar [data-k]').forEach((b) => b.classList.toggle('on', tplOverride ? b.dataset.k === favKey(tplOverride.tool, tplOverride.tpl) : b.dataset.k === favKey(tool, null) && !activeTemplate(tool)));
}

// ---------- Panel lateral (listas · alertas · agenda · trading) ----------
function toggleWatch(force, tab) {
  const side = document.getElementById('side');
  const want = SIDE_TABS[tab] ? tab : SIDE_TABS[ws.sideTab] ? ws.sideTab : 'watch';
  // pulsar el icono de la pestaña que ya está abierta la cierra (como en TradingView)
  ws.watchOpen = force ?? !(ws.watchOpen && (tab === undefined || ws.sideTab === tab));
  if (ws.watchOpen) setSideTab(want);
  side.hidden = !ws.watchOpen;
  document.querySelectorAll('.side-strip [data-tab]').forEach((b) => b.classList.toggle('on', ws.watchOpen && b.dataset.tab === ws.sideTab));
  saveWorkspace();
}
function setSideTab(tab) {
  ws.sideTab = tab;
  for (const [k, id] of Object.entries(SIDE_TABS)) document.getElementById(id).hidden = k !== tab;
}

// ---------- Repetición de velas ----------
function toggleReplay() {
  const p = current();
  if (!p) return;
  if (p.replaySelecting) p.cancelReplaySelect();
  else if (p.replay) p.stopReplay();
  else p.startReplaySelect();
  syncToolbar();
}

// ---------- Ajustes del gráfico ----------
const REF_LABEL_OPTS = [['both', 'Nombre y precio'], ['name', 'Solo el nombre (Máx, Mín, Cierre ant.)'], ['price', 'Solo el precio en la escala'], ['none', 'Solo la línea']];
const CHART_INPUTS = [
  { group: 'Velas' },
  { id: 'upColor', type: 'color', label: 'Cuerpo alcista / bajista', inline: 'body' },
  { id: 'downColor', type: 'color', label: '', inline: 'body' },
  { id: 'wickUp', type: 'color', label: 'Mecha alcista / bajista', inline: 'wick' },
  { id: 'wickDown', type: 'color', label: '', inline: 'wick' },
  { id: 'borderVisible', type: 'bool', label: 'Borde de las velas' },
  { group: 'Línea' },
  { id: 'lineColor', type: 'color', label: 'Color / grosor', inline: 'ln' },
  { id: 'lineWidth', type: 'int', min: 1, max: 4, label: '', inline: 'ln' },
  { group: 'Gráfico' },
  { id: 'bg', type: 'color', label: 'Fondo' },
  { id: 'grid', type: 'bool', label: 'Cuadrícula' },
  { id: 'crosshair', type: 'string', options: ['Normal', 'Imán'], label: 'Cursor en cruz' },
  { id: 'countdown', type: 'bool', label: 'Cuenta regresiva de la vela en la escala' },
  { id: 'rightOffset', type: 'int', min: 0, max: 100, label: 'Margen derecho (velas)' },
  { group: 'Líneas de precio' },
  { id: 'prevClose', type: 'bool', label: 'Cierre del día anterior', inline: 'pc' },
  { id: 'prevCloseColor', type: 'color', label: '', inline: 'pc' },
  { id: 'prevCloseStyle', type: 'string', options: ['Sólida', 'Discontinua', 'Punteada'], label: '', inline: 'pc' },
  { id: 'hiLo', type: 'bool', label: 'Máximo y mínimo visibles', inline: 'hl' },
  { id: 'hiLoColor', type: 'color', label: '', inline: 'hl' },
  { id: 'hiLoStyle', type: 'string', options: ['Sólida', 'Discontinua', 'Punteada'], label: '', inline: 'hl' },
  { id: 'prevCloseLabel', type: 'string', options: REF_LABEL_OPTS, label: 'Etiqueta del cierre anterior' },
  { id: 'hiLoLabel', type: 'string', options: REF_LABEL_OPTS, label: 'Etiqueta del máximo y mínimo' },
];
for (const x of CHART_INPUTS) if (x.id) x.def = CHART_DEFAULTS[x.id];

const applyChartSettings = (v) => {
  settings = v;
  localStorage.setItem('chartlab.settings', JSON.stringify(v));
  fetch('/api/state/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(v) }).catch(() => {});
  panes.forEach((p) => p.applySettings());
};
function openAppConfig(tab, focus) {
  openAppSettings({ tab, focus, chart: { inputs: CHART_INPUTS, values: () => settings, onChange: applyChartSettings, defaults: CHART_DEFAULTS }, toast: (t, x) => alerts?.toast(t, x ?? '') });
}
const openChartSettings = () => openAppConfig('chart');

// ---------- Ayuda de atajos ----------
const SHORTCUTS = [
  ['Escribir letras', 'Buscar símbolo'], ['Escribir número (15, 4h, 1d) + Enter', 'Cambiar temporalidad'],
  ['Espacio / Mayús+Espacio', 'Siguiente / anterior símbolo de la lista'], ['Tab / Mayús+Tab', 'Siguiente / anterior gráfico (modo 2 o 4)'],
  ['Doble clic en un panel', 'Expandir / restaurar ese panel (velas o indicador)'], ['Alt + clic · Alt+Enter', 'Expandir / restaurar el gráfico (modo 2 o 4)'], ['» abajo a la derecha', 'Volver al precio actual (cuando miras atrás en el histórico)'], ['Alt+R', 'Restablecer la vista del gráfico'],
  ['Mayús+R', 'Repetición de velas: elegir la vela de inicio / salir'], ['Mayús+→ · Mayús+↓', 'Repetición: siguiente vela · reproducir/pausar'],
  ['Alt+A', 'Crear alerta (al precio del cursor)'], ['Alt+L', 'Escala logarítmica'], ['Ctrl+S · Alt+S', 'Captura del gráfico (PNG)'], ['Alt+W', 'Añadir el símbolo a la lista'],
  ['Alt+H', 'Línea horizontal en el cursor'], ['Alt+J', 'Rayo horizontal en el cursor'], ['Alt+V', 'Línea vertical en el cursor'],
  ['Alt+T', 'Herramienta línea de tendencia'], ['Alt+F', 'Herramienta Fibonacci'], ['Alt+Mayús+R', 'Herramienta rectángulo'],
  ['Clic derecho en el gráfico', 'Soltar la herramienta de dibujo (sigue activa para dibujar uno tras otro) · cancelar o salir de la repetición'],
  ['Supr / Retroceso', 'Borrar el dibujo seleccionado'], ['Ctrl+Z', 'Deshacer la última acción del gráfico (mover, zoom, escala, dibujos, activo, temporalidad, indicadores)'], ['Ctrl+Y · Ctrl+Mayús+Z', 'Rehacer'], ['Ctrl+Alt+H', 'Ocultar / mostrar dibujos'],
  ['Doble clic en un dibujo', 'Estilo / Fibonacci / texto / plantillas'], ['Clic derecho', 'Cancela la herramienta o el dibujo en curso · sobre un dibujo: su menú'],
  ['Ctrl + arrastrar un dibujo', 'Clonarlo'], ['Mayús al dibujar', 'Tendencia / Fibonacci horizontal'],
  ['Esc', 'Cancelar dibujo / deseleccionar'], ['?', 'Esta ayuda'],
];
function openHelp() {
  const back = document.createElement('div');
  back.className = 'modal';
  back.innerHTML = `<div class="dialog help"><div class="dialog-head"><b>Atajos de teclado</b><span class="spacer"></span><button class="x">✕</button></div>
    <table>${SHORTCUTS.map(([k, d]) => `<tr><td><kbd>${k}</kbd></td><td>${d}</td></tr>`).join('')}</table></div>`;
  document.body.append(back);
  const close = () => back.remove();
  back.querySelector('.x').onclick = close;
  back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
  helpClose = close;
}
let helpClose = null;

// ---------- Buscador de símbolos ----------
const modal = document.getElementById('search');
const input = document.getElementById('search-input');
const list = document.getElementById('search-list');
let results = [];
let sel = 0;
let pickOverride = null; // p. ej. "añadir a la lista"

function openSearch(prefill, onPick = null) {
  closeTfPicker();
  const chips = document.getElementById('ex-chips');
  if (exFilter !== 'Todos' && !sources.includes(exFilter)) exFilter = 'Todos';
  chips.innerHTML = ['Todos', ...sources].map((x) => `<button data-src="${esc(x)}" class="${x === exFilter ? 'on' : ''}">${esc(x)}</button>`).join('');
  chips.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; exFilter = b.dataset.src; chips.querySelectorAll('button').forEach((y) => y.classList.toggle('on', y === b)); renderResults(); input.focus(); };
  pickOverride = onPick;
  modal.hidden = false;
  input.value = prefill;
  input.placeholder = onPick ? 'Añadir a la lista: BTC, GOLD, EURUSD, AAPL…' : 'Buscar: BTC, GOLD, EURUSD, AAPL, S&P 500…';
  input.focus();
  renderResults();
}
function closeSearch() { modal.hidden = true; pickOverride = null; }
function pick(symbol) {
  if (pickOverride) pickOverride(symbol); else applySymbol(symbol);
  closeSearch();
}

function renderResults() {
  const q = input.value.trim().toUpperCase().replace(/\.P$/, '');
  const qn = q.replace(/[^A-Z0-9]/g, '');
  const inList = new Set(watchlist ? Object.values(watchlist.state.lists).flat() : []);
  const fav = (m) => inList.has(idOf(m));
  const score = (m) => {
    const keys = [m.alias, m.symbol, m.base, m.display?.replace(/[^A-Z0-9]/g, '')].filter(Boolean);
    if (!q) return fav(m) ? 0 : 3;
    if (qn && keys.some((k) => k === qn)) return 0;
    if (m.desc && m.desc.toUpperCase().includes(q) && q.length > 2) return 2;
    if (keys.some((k) => k === q || k === q + 'USDT')) return 0;
    if (keys.some((k) => k.startsWith(q))) return 1;
    if (keys.some((k) => k.includes(q))) return 2;
    return -1;
  };
  const exRank = (m) => (m.exchange === 'Binance' ? 0 : m.kind === 'context' ? 1 : m.exchange === 'Mercados' ? 2 : 3);
  const exOf = (m) => (m.kind === 'context' ? 'Contexto' : m.exchange ?? 'Binance');
  remoteSearch(q);
  results = symbols
    .filter((m) => exFilter === 'Todos' || exOf(m) === exFilter)
    .map((m) => [score(m), m])
    .filter(([s]) => s >= 0)
    .sort((a, b) => a[0] - b[0] || (fav(b[1]) - fav(a[1])) || exRank(a[1]) - exRank(b[1]) || a[1].symbol.localeCompare(b[1].symbol))
    .slice(0, 80)
    .map(([, m]) => m);
  sel = 0;
  list.innerHTML = results
    .map((m, i) => `<li data-i="${i}" class="${i === 0 ? 'sel' : ''}">
        <img class="r-ico" src="${iconUrl(m)}" alt="" loading="lazy">
        <span class="r-sym">${display(m)}<i class="r-in" ${fav(m) ? '' : 'hidden'} title="En tus listas"><svg viewBox="0 0 20 20"><path d="M5.5 3.5h9v13L10 13.6l-4.5 2.9z"/></svg></i></span>
        <span class="r-desc">${esc(m.desc ?? `${m.alias ? `${m.alias} · ` : ''}${m.base}/${m.quote} perpetuo`)}</span>
        <span class="r-tag ${m.kind}">${m.tag ?? { tradfi: 'TradFi', context: 'Contexto' }[m.kind] ?? 'Cripto'}</span>
        <span class="r-ex ${m.exchange === 'Bybit' ? 'bybit' : m.kind === 'context' ? 'ctx' : m.exchange === 'Mercados' ? 'mkt' : m.exchange !== 'Binance' && m.exchange ? 'ccxt' : ''}">${esc(m.kind === 'context' ? m.source ?? 'Yahoo' : m.exchange ?? 'Binance')}</span></li>`)
    .join('') || '<li class="empty">Sin resultados</li>';
}

// Búsqueda en Yahoo (forex, acciones, índices, ETF, futuros de todo el mundo): se suma a la lista local
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let remoteT = null, remoteQ = '';
const remoteDone = new Set();
function remoteSearch(q) {
  clearTimeout(remoteT);
  if (q.length < 2 || remoteDone.has(q) || (exFilter !== 'Todos' && exFilter !== 'Mercados')) return;
  remoteQ = q;
  remoteT = setTimeout(async () => {
    try {
      const r = await (await fetch(`/api/search?q=${encodeURIComponent(q)}`)).json();
      remoteDone.add(q);
      let added = 0;
      for (const m of r.symbols ?? []) if (!metaBySymbol.has(idOf(m))) { symbols.push(m); metaBySymbol.set(idOf(m), m); added++; }
      if (added && !modal.hidden && remoteQ === q && input.value.trim().toUpperCase().replace(/\.P$/, '') === q) renderResults();
    } catch {}
  }, 300);
}

function moveSel(d) {
  if (!results.length) return;
  sel = (sel + d + results.length) % results.length;
  list.querySelectorAll('li').forEach((li, i) => li.classList.toggle('sel', i === sel));
  list.children[sel]?.scrollIntoView({ block: 'nearest' });
}

input.addEventListener('input', renderResults);
input.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); moveSel(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); moveSel(-1); }
  else if (e.key === 'Enter') { if (results[sel]) pick(idOf(results[sel])); }
  else if (e.key === 'Escape') { if (searchMenuEsc) searchMenuEsc = false; else closeSearch(); }
});
list.addEventListener('click', (e) => {
  const li = e.target.closest('li[data-i]');
  if (li) pick(idOf(results[Number(li.dataset.i)]));
});
// clic derecho en un activo: añadirlo (o quitarlo) de cualquiera de tus listas, sin cerrar la búsqueda
let searchMenuEsc = false;
list.addEventListener('contextmenu', (e) => {
  const li = e.target.closest('li[data-i]');
  const m = li && results[Number(li.dataset.i)];
  if (!m || !watchlist) return;
  e.preventDefault();
  e.stopPropagation();
  const s = idOf(m);
  list.querySelectorAll('li').forEach((x) => x.classList.toggle('sel', x === li));
  sel = Number(li.dataset.i);
  const mark = () => { li.querySelector('.r-in').hidden = !watchlist.listNames().some((n) => watchlist.has(n, s)); input.focus(); };
  popMenu(e.clientX, e.clientY, [
    { head: `${esc(display(m))} <span class="muted">· ${esc(m.exchange ?? (m.kind === 'context' ? 'Contexto' : 'Binance'))}</span>` },
    ...watchlist.listNames().map((n) => {
      const inIt = watchlist.has(n, s);
      return { label: `<span class="mi-chk">${inIt ? '✓' : '＋'}</span>${inIt ? 'Quitar de' : 'Añadir a'} «${esc(n)}»`, onClick: () => {
        const added = watchlist.toggleIn(n, s);
        alerts?.toast(added ? 'Añadido a la lista' : 'Quitado de la lista', `${display(m)} · ${n}`);
        mark();
      } };
    }),
    '-',
    { label: 'Nueva lista con este activo…', onClick: async () => {
      const name = (await ask('Nueva lista', { label: 'Nombre de la lista', ok: 'Crear' }))?.trim();
      if (name && watchlist.createList(name, [s])) { alerts?.toast('Lista creada', `${name} · ${display(m)}`); mark(); }
      else input.focus();
    } },
    { label: 'Abrir en el gráfico', onClick: () => pick(s) },
  ]);
  document.querySelector('.menu.pop-menu')?.classList.add('search-menu');
});
// Esc con ese menú abierto cierra solo el menú (no la búsqueda)
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.querySelector('.menu.pop-menu.search-menu')) searchMenuEsc = true; }, true);
modal.addEventListener('pointerdown', (e) => { if (e.target === modal) closeSearch(); });

// ---------- Temporalidad por teclado (escribe "15", "4h", "1d"… y Enter) ----------
const tfPop = document.getElementById('tf-pop');
let tfBuf = '';

function openTfPicker(start = '') {
  tfBuf = start;
  tfPop.hidden = false;
  renderTfPop();
}
function closeTfPicker() { tfPop.hidden = true; tfBuf = ''; }

function parseTf(s) {
  const m = /^(\d+)([mhdw]?)$/i.exec(s);
  if (!m) return null;
  let n = Number(m[1]);
  let u = m[2].toLowerCase();
  if (!u) { u = 'm'; if (n >= 60 && n % 60 === 0) { n /= 60; u = 'h'; } }
  if (u === 'h' && n === 24) { n = 1; u = 'd'; }
  const tf = `${n}${u}`;
  return timeframes.includes(tf) ? tf : null;
}

function renderTfPop() {
  const tf = parseTf(tfBuf);
  tfPop.innerHTML = tfBuf
    ? `<b>${tfBuf}</b><span class="${tf ? 'ok' : 'bad'}">${tf ? `→ ${tfLabel(tf)} · Enter` : 'no válido'}</span><span class="muted tf-cancel">Esc o clic derecho: cancelar</span>`
    : `<span class="muted">Escribe la temporalidad: ${timeframes.map(tfLabel).join(' · ')}</span><span class="muted tf-cancel">Esc o clic derecho: cancelar</span>`;
}
// Cancelar el cambio de temporalidad con el ratón: clic derecho en cualquier sitio (sin abrir el menú contextual ni
// soltar la herramienta de dibujo) o un clic normal fuera del recuadro (ese clic sigue haciendo lo suyo).
let tfEatMenu = 0; // hasta cuándo se come el menú contextual de ese clic derecho
document.addEventListener('pointerdown', (e) => {
  if (tfPop.hidden) return;
  if (e.button === 2) { closeTfPicker(); tfEatMenu = performance.now() + 2000; e.preventDefault(); e.stopImmediatePropagation(); }
  else if (!tfPop.contains(e.target)) closeTfPicker();
}, true);
document.addEventListener('contextmenu', (e) => { if (performance.now() < tfEatMenu) { tfEatMenu = 0; e.preventDefault(); e.stopImmediatePropagation(); } }, true);

// ---------- Atajos de teclado ----------
function anyDialogOpen() { return !modal.hidden || document.querySelector('.modal:not(#search)'); }

document.addEventListener('keydown', (e) => {
  const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement;
  if (typing) return;
  if (e.key === 'Escape' && helpClose && document.querySelector('.dialog.help')) { helpClose(); helpClose = null; return; }
  if (e.key === 'Escape' && current()?.cancelReplaySelect()) { syncToolbar(); return; }
  if (anyDialogOpen()) return;
  const p = current();
  if (!p) return;

  // --- con Alt / Ctrl --- (Ctrl+S = captura: lo atiende el listener de captura de más abajo)
  if (e.altKey && !e.ctrlKey && !e.metaKey) {
    const k = e.code;
    const act = {
      KeyH: () => p.drawings.quick('hline'),
      KeyJ: () => p.drawings.quick('hray'),
      KeyV: () => p.drawings.quick('vline'),
      KeyT: () => setTool('trend'),
      KeyF: () => setTool('fib'),
      KeyR: () => (e.shiftKey ? setTool('rect') : p.resetView()),
      KeyL: () => { p.toggleLogScale(); },
      KeyS: () => screenshotAll(),
      KeyW: () => { if (watchlist?.add(p.symbol)) toggleWatch(true, 'watch'); },
      KeyA: () => {
        const m = p.drawings.mouse && p.drawings.inMainArea(p.drawings.mouse) ? p.candles.coordinateToPrice(p.drawings.mouse.y) : null;
        alerts?.open(m ? { value: Number(m.toFixed(p.precision ?? 2)) } : {});
      },
      Enter: () => toggleMaximize(active),
      NumpadEnter: () => toggleMaximize(active),
    }[k];
    if (act) { e.preventDefault(); act(); }
    return;
  }
  if (e.ctrlKey && e.altKey && e.code === 'KeyH') { e.preventDefault(); toggleHide(); return; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    if (e.code === 'KeyZ' && !e.shiftKey) { e.preventDefault(); undoDrawing(); }
    else if (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey)) { e.preventDefault(); redoDrawing(); }
    return;
  }

  // --- repetición de velas (Mayús+R / Mayús+→ / Mayús+↓) ---
  if (e.shiftKey && !e.altKey) {
    if (e.code === 'KeyR') { e.preventDefault(); toggleReplay(); return; }
    if (p.replay && e.key === 'ArrowRight') { e.preventDefault(); p.replayStep(1); return; }
    if (p.replay && e.key === 'ArrowDown') { e.preventDefault(); p.replayToggle(); return; }
  }

  // --- teclas simples ---
  if (!tfPop.hidden) {
    if (e.key === 'Enter') { const tf = parseTf(tfBuf); if (tf) applyTf(tf); closeTfPicker(); }
    else if (e.key === 'Escape') closeTfPicker();
    else if (e.key === 'Backspace') { tfBuf = tfBuf.slice(0, -1); renderTfPop(); }
    else if (/^[0-9mhdwMHDW]$/.test(e.key)) { tfBuf += e.key; renderTfPop(); }
    e.preventDefault();
    return;
  }
  if (e.key === 'Enter' && p.drawings.finishPath()) { e.preventDefault(); return; } // termina la flecha de secuencia
  if (e.key === 'Escape') {
    if (!p.drawings.cancel() && tool !== 'cursor') setTool('cursor');
    if (tool !== 'cursor') setTool('cursor');
    return;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') { if (p.drawings.deleteSelected()) e.preventDefault(); return; }
  if (e.key === 'Tab') {
    e.preventDefault();
    if (panes.length > 1) setActive((active + (e.shiftKey ? -1 : 1) + panes.length) % panes.length);
    return;
  }
  if (e.key === ' ') {
    e.preventDefault();
    const s = watchlist?.step(e.shiftKey ? -1 : 1);
    if (s) applySymbol(s);
    return;
  }
  if (e.key === '?') { e.preventDefault(); openHelp(); return; }
  if (/^[0-9]$/.test(e.key)) { openTfPicker(e.key); e.preventDefault(); }
  else if (/^[a-zA-Z]$/.test(e.key)) { openSearch(e.key.toUpperCase()); e.preventDefault(); }
  else if (e.key === ',') { openTfPicker(); e.preventDefault(); }
});
// Ctrl+S = captura del gráfico (igual que el botón). Siempre se bloquea el «Guardar página» del navegador (guardaba un .html),
// también con el foco en un campo de texto; con un diálogo abierto no se captura.
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.code !== 'KeyS') return;
  e.preventDefault();
  e.stopPropagation();
  if (!e.repeat && !anyDialogOpen()) screenshotAll();
}, true);
// Alt solo no debe abrir menús del navegador
document.addEventListener('keyup', (e) => { if (e.key === 'Alt') e.preventDefault(); });

// ---------- Arranque ----------
(async function start() {
  try {
    const info = await feed.symbols();
    symbols = info.symbols;
    timeframes = info.timeframes;
    if (Array.isArray(info.exchanges)) sources = info.exchanges;
    if (info.partial) setTimeout(completeSymbols, 4000);
    for (const m of symbols) metaBySymbol.set(idOf(m), m);
    resolveSymbol = makeResolver(symbols);
  } catch (e) {
    grid.innerHTML = `<div class="fatal">No pude cargar los símbolos: ${e.message}</div>`;
    return;
  }
  if (await syncPrefs()) { setChartTimeZone(prefs.tz); exFilter = prefs.searchFilter || 'Todos'; }
  try {
    const s = await (await fetch('/api/state/settings')).json();
    if (s) { settings = withChartDefaults(s); localStorage.setItem('chartlab.settings', JSON.stringify(settings)); }
  } catch {}
  // scripts de Pine del usuario: antes de crear los gráficos (sus indicadores pueden usarlos)
  try { setScripts((await (await fetch('/api/scripts')).json()).scripts); } catch {}
  await initIndicatorsUI({
    current: () => current(), panes: () => panes, onChange: () => saveWorkspace(), toast: (t, x) => alerts?.toast(t, x ?? ''),
    // la IA del panel derecho escribe y corrige scripts de Pine (solo si hay una IA conectada)
    ai: {
      ready: () => !!aiPanel?.ready.length,
      create: () => { toggleWatch(true, 'ai'); aiPanel.startPine(); },
      ask: (o) => { toggleWatch(true, 'ai'); aiPanel.askPine(o); },
    },
  });
  buildToolbar();
  buildDrawBar();
  watchlist = new Watchlist(document.getElementById('watch'), {
    feed, meta, display, iconUrl,
    onPick: (s) => applySymbol(s),
    activeSymbol: () => current()?.symbol,
    pickSymbol: (cb) => openSearch('', cb),
  });
  alerts = new Alerts(document.getElementById('alerts-panel'), {
    feed, meta, display, iconUrl,
    current: () => current(),
    panes: () => panes,
    timeframes: () => timeframes,
    goto: (symbol, tf) => { applySymbol(symbol); if (tf) applyTf(tf); },
  });
  agenda = new Agenda(document.getElementById('agenda-panel'), { feed, panes: () => panes });
  trading = new Trading(document.getElementById('trading-panel'), {
    feed, meta, display, iconUrl,
    current: () => current(),
    panes: () => panes,
    toast: (t, x) => alerts?.toast(t, x),
    showPanel: () => toggleWatch(true, 'trading'),
  });
  // Asistente IA: su botón (debajo de Trading) siempre se ve; sin una IA conectada sale atenuado y el panel explica
  // cómo conectarla en Servicios y APIs
  aiPanel = new AiPanel(document.getElementById('ai-panel'), {
    current: () => current(), meta, display,
    openApis: () => openAppConfig('apis', 'anthropic'),
    pine: { check: checkPine, save: savePineFromAI, edit: (source, id) => openPineEditor(id, { source, replace: !!id }) },
    onAvailability: (ok) => {
      const b = document.querySelector('.side-strip [data-tab="ai"]');
      b.classList.toggle('off', !ok);
      b.title = ok ? 'Asistente IA: pregunta sobre el gráfico' : 'Asistente IA: conéctalo en Configuración → Servicios y APIs';
    },
  });
  toggleWatch(ws.watchOpen !== false, ws.sideTab ?? 'watch');
  initSideResizer();
  buildLayout(ws.layout);
  initTabs();
  // pestaña oculta: los indicadores no se recalculan; al volver, se ponen al día
  document.addEventListener('visibilitychange', () => { if (!document.hidden) panes.forEach((p) => p.wake()); });
  // Acceso para depurar y para que Claude lea el gráfico (velas, estado, dibujos).
  window.chartlab = { get panes() { return panes; }, get active() { return active; }, feed, meta, DrawingStore, get watchlist() { return watchlist; }, get alerts() { return alerts; }, get agenda() { return agenda; }, get trading() { return trading; }, get ai() { return aiPanel; } };
})();
