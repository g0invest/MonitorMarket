// Preferencias generales de la app (Configuración → General). localStorage para leerlas al instante al arrancar
// + data/state/prefs.json para que sobrevivan a un perfil de navegador nuevo.
const KEY = 'cm.prefs';
export const PREF_DEFAULTS = {
  tz: '',               // zona horaria del gráfico ('' = la del PC)
  tradeLines: true,     // posiciones y órdenes demo en el gráfico
  tradeDrag: true,      // arrastrar TP / SL / órdenes en el gráfico
  confirmClose: true,   // confirmar al cerrar / cancelar desde el gráfico
  searchFilter: 'Todos', // filtro inicial del buscador
  syncCrosshair: true,  // multi-gráfico: la cruceta se mueve a la vez en todos los gráficos
  lang: '',             // idioma: 'es' | 'en' ('' = el del sistema la primera vez)
};
export const prefs = { ...PREF_DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) || 'null') ?? {}) };

export function setPref(k, v) {
  prefs[k] = v;
  localStorage.setItem(KEY, JSON.stringify(prefs));
  fetch('/api/state/prefs', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(prefs) }).catch(() => {});
  dispatchEvent(new CustomEvent('prefs-changed', { detail: { key: k, value: v } }));
}

/** Al arrancar: si el servidor tiene preferencias y este navegador no, se adoptan. Devuelve true si cambió la zona horaria. */
export async function syncPrefs() {
  try {
    const s = await (await fetch('/api/state/prefs')).json();
    if (!s || typeof s !== 'object') return false;
    if (localStorage.getItem(KEY)) return false;
    Object.assign(prefs, PREF_DEFAULTS, s);
    localStorage.setItem(KEY, JSON.stringify(prefs));
    return !!prefs.tz;
  } catch { return false; }
}
