// Respaldo del estado de la interfaz en el servidor (data/state/ui.json). Script clásico: corre ANTES que app.js.
// La app guarda su estado en localStorage (distribución, gráficos, indicadores, proporciones, pestañas, favoritos…);
// aquí cada cambio se copia también al servidor, y si el navegador lo pierde (datos borrados, otro perfil de Edge)
// se restaura al arrancar exactamente como se dejó. localStorage manda: el respaldo solo rellena lo que falta.
(() => {
  const KEYS = [
    'chartlab.workspace.v1', // distribución, símbolos, temporalidades, indicadores y proporciones de cada gráfico
    'cm.tabs.v1',            // pestañas de espacios de trabajo
    'chartlab.settings',     // ajustes del gráfico
    'cm.prefs',              // configuración general
    'cm.favTools',           // barra de favoritos de dibujo
    'cm.activeTpl',          // plantilla activa por herramienta
    'cm.legend', 'cm.legend.collapsed', 'chartlab.floatPos', 'cm.recentColors',
    'cm.tpslUnit', 'cm.tpslOpen', 'cm.calFilters', 'cm.agendaView', 'cm.cfgTab',
  ];
  const ls = window.localStorage;
  const set0 = Storage.prototype.setItem, rm0 = Storage.prototype.removeItem;
  const saved = window.__CM_UI && typeof window.__CM_UI === 'object' ? window.__CM_UI : {};
  for (const k of KEYS) if (ls.getItem(k) === null && typeof saved[k] === 'string') set0.call(ls, k, saved[k]);

  const snapshot = () => { const o = {}; for (const k of KEYS) { const v = ls.getItem(k); if (v !== null) o[k] = v; } return JSON.stringify(o); };
  let last = snapshot(), timer = 0;
  const flush = (beacon) => {
    clearTimeout(timer); timer = 0;
    const body = snapshot();
    if (body === last) return;
    last = body;
    if (beacon && navigator.sendBeacon) navigator.sendBeacon('/api/state/ui', new Blob([body], { type: 'application/json' }));
    else fetch('/api/state/ui', { method: 'PUT', headers: { 'content-type': 'application/json' }, body }).catch(() => { last = ''; });
  };
  const touch = (k) => { if (KEYS.includes(k) && !timer) timer = setTimeout(() => flush(false), 1500); };
  Storage.prototype.setItem = function (k, v) { set0.call(this, k, v); if (this === ls) touch(String(k)); };
  Storage.prototype.removeItem = function (k) { rm0.call(this, k); if (this === ls) touch(String(k)); };
  addEventListener('pagehide', () => flush(true));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(true); });
  // primer respaldo (el estado actual del navegador) si el servidor aún no lo tiene o es distinto
  if (JSON.stringify(saved) !== last) { last = ''; setTimeout(() => flush(false), 3000); }
})();
