// Catálogo de indicadores de MonitorMarket:
//  · nativos (ports en JS optimizados): los de natives.js (la edición pública usa natives.share.js)
//  · estándar (std:*): escritos en Pine y ejecutados por el motor de Pine
//  · scripts del usuario (pine:*): Pine importado/escrito por cada usuario (data/state/pinescripts.json)
import { INDICATORS, NATIVE_INFO, DEFAULT_SET, EDITION } from './natives.js';
import { compilePine } from '../pine/engine.js';
import { STD } from '../pine/std.js';

export { INDICATORS, NATIVE_INFO, DEFAULT_SET, EDITION };
export const byId = new Map(INDICATORS.map((d) => [d.id, d]));

/** Valores por defecto del código (como "Restablecer" en TradingView). */
export const defaults = (def) => Object.fromEntries((def.inputs ?? []).filter((x) => x.id).map((x) => [x.id, x.def]));

// ---------- Pine: estándar + del usuario ----------
const stdById = new Map(STD.map((s) => [`std:${s.id}`, s]));
let scripts = new Map(); // id → {id, name, source, ...}
const cache = new Map(); // id → {source, def, error}

/** Lista de scripts del usuario (la carga app.js / el servidor). */
export function setScripts(list) {
  scripts = new Map((list ?? []).map((s) => [s.id, s]));
  for (const id of [...cache.keys()]) if (id.startsWith('pine:') && cache.get(id).source !== scripts.get(id)?.source) cache.delete(id);
}
export const getScripts = () => [...scripts.values()];
export const getScript = (id) => scripts.get(id);

function compiled(id) {
  const src = id.startsWith('std:') ? stdById.get(id)?.src : scripts.get(id)?.source;
  if (src === undefined) return null;
  let c = cache.get(id);
  if (c && c.source === src) return c;
  try { c = { source: src, def: compilePine(src, { id, name: scripts.get(id)?.name }) }; }
  catch (e) { c = { source: src, def: null, error: e.message }; }
  if (c.def && id.startsWith('std:')) { c.def.cat = stdById.get(id).cat; c.def.desc = stdById.get(id).desc; }
  if (c.def && id.startsWith('pine:')) c.def.desc = scripts.get(id)?.desc ?? '';
  cache.set(id, c);
  return c;
}

/** Def de cualquier indicador (nativo, estándar o del usuario). */
export function getDef(id) {
  if (byId.has(id)) return byId.get(id);
  return compiled(id)?.def ?? null;
}
/** Error de compilación de un script (o null). */
export const defError = (id) => compiled(id)?.error ?? null;

/** Catálogo para el diálogo de indicadores. */
export function catalog() {
  const out = [];
  for (const d of INDICATORS) out.push({ id: d.id, title: d.title, short: d.shortTitle, cat: NATIVE_INFO[d.id]?.cat ?? 'MonitorMarket', desc: NATIVE_INFO[d.id]?.desc ?? '', kind: 'native' });
  for (const s of STD) {
    const c = compiled(`std:${s.id}`);
    out.push({ id: `std:${s.id}`, title: c?.def?.title ?? s.id, short: c?.def?.shortTitle, cat: s.cat, desc: s.desc, kind: 'std', error: c?.error });
  }
  for (const s of scripts.values()) {
    const c = compiled(s.id);
    out.push({ id: s.id, title: c?.def?.title ?? s.name, short: c?.def?.shortTitle, cat: 'Mis scripts', desc: s.desc || '', kind: 'user', error: c?.error, updated: s.updated });
  }
  return out;
}

/** Todos los defs con eventos de alerta (para el servidor y el diálogo de alertas). */
export function alertable() {
  return catalog().map((x) => getDef(x.id)).filter((d) => d && d.alertEvents?.length);
}
