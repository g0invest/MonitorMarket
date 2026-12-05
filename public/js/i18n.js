// Idioma de la app: español (original) o inglés.
// La interfaz se escribe en español; en inglés, un traductor recorre el DOM (textos, title, placeholder) y cambia cada
// texto que esté en el diccionario, también los que aparecen después (MutationObserver). Los textos con partes variables
// usan patrones con «{}» ("Envía solo {} por {}." → "Send only {} on {}."). Lo que se dibuja en el canvas usa t().
// No se traduce lo que escribe el usuario: marca el contenedor con data-notr.
import { EN, EN_PATTERNS } from './i18n-en.js';

const KEY = 'cm.prefs';
const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY) || 'null')?.lang; } catch { return ''; } })();
export const LANG = saved === 'en' || saved === 'es' ? saved : (navigator.language || 'es').toLowerCase().startsWith('es') ? 'es' : 'en';
export const LOCALE = LANG === 'en' ? 'en-US' : 'es-CO';
globalThis.CM_LOCALE = LOCALE; // formato de números y fechas en el resto de módulos
document.documentElement.lang = LANG;

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PATTERNS = LANG === 'en' ? Object.entries(EN_PATTERNS).map(([es, en]) => {
  // «{}» = cualquier texto (no vacío); también se traduce si está en el diccionario
  const parts = es.split('{}').map(esc);
  return { re: new RegExp('^' + parts.join('(.+?)') + '$', 's'), en };
}) : [];

const cache = new Map();
/** Traduce un texto completo (sin espacios sobrantes). En español devuelve el mismo texto. */
export function t(s) {
  if (LANG !== 'en' || typeof s !== 'string') return s;
  const k = s.trim();
  if (!k || !/[A-Za-zÁÉÍÓÚáéíóúÑñ]{2}/.test(k)) return s;
  let r = cache.get(k);
  if (r === undefined) {
    r = EN[k];
    if (r === undefined) {
      r = null;
      for (const p of PATTERNS) {
        const m = p.re.exec(k);
        if (m) { let i = 1; r = p.en.replace(/\{\}/g, () => { const v = m[i++] ?? ''; return EN[v.trim()] ?? v; }); break; }
      }
      if (r === null) r = pieces(k);
    }
    if (cache.size > 5000) cache.clear();
    cache.set(k, r);
  }
  if (r === null) return s;
  // conservar los espacios del original (separadores en el DOM)
  const lead = s.match(/^\s*/)[0], trail = s.match(/\s*$/)[0];
  return lead + r + trail;
}

// Respaldo: «Texto (Alt+Mayús+R) · otra parte · …» se traduce por partes (y los atajos: Mayús → Shift).
const keys = (x) => x.replace(/Mayús/g, 'Shift').replace(/Supr/g, 'Del').replace(/clic/g, 'click');
function one(x) {
  if (!/[A-Za-zÁÉÍÓÚáéíóúÑñ]{2}/.test(x)) return x;
  if (EN[x] !== undefined) return EN[x];
  const ar = /^(.*?) ([▲▼≈]+)$/.exec(x); // "Dólar ▲▲"
  if (ar && EN[ar[1]] !== undefined) return `${EN[ar[1]]} ${ar[2]}`;
  const m = /^(.*?) \(([^()]*)\)$/.exec(x); // "Repetición de velas (Mayús+R)"
  if (m) { const h = EN[m[1]]; const p = /^(Alt|Ctrl|Mayús|Shift)|\+/.test(m[2]) ? keys(m[2]) : EN[m[2]]; if (h !== undefined && p !== undefined) return `${h} (${p})`; }
  return null;
}
function pieces(k) {
  if (!k.includes(' · ') && !k.includes(' (') && !/[▲▼≈]$/.test(k)) return null;
  const out = k.split(' · ').map(one);
  return out.every((x) => x !== null) ? out.join(' · ') : null;
}

const ATTRS = ['title', 'placeholder', 'aria-label', 'data-tip'];
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE']);
const noTr = (el) => el.closest?.('[data-notr], .cm-editor, .pine-editor');
const skip = (el) => !el || SKIP.has(el.nodeName) || noTr(el);
// en los cuadros de texto se traducen sus atributos (placeholder, title), nunca lo que escribe el usuario
const doBox = (el) => { if (el.nodeName === 'TEXTAREA' && !noTr(el)) doEl(el); };

function doText(n) {
  const v = n.data;
  if (v.length > 400) return;
  const r = t(v);
  if (r !== v) n.data = r;
}
function doEl(el) {
  for (const a of ATTRS) {
    const v = el.getAttribute?.(a);
    if (v) { const r = t(v); if (r !== v) el.setAttribute(a, r); }
  }
}
function walk(root) {
  if (root.nodeType === 3) { if (!skip(root.parentElement)) doText(root); return; }
  if (root.nodeType !== 1) return;
  if (skip(root)) { doBox(root); return; }
  doEl(root);
  const it = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => { if (n.nodeType === 1 && skip(n)) { doBox(n); return NodeFilter.FILTER_REJECT; } return NodeFilter.FILTER_ACCEPT; },
  });
  for (let n = it.nextNode(); n; n = it.nextNode()) { if (n.nodeType === 3) doText(n); else doEl(n); }
}

if (LANG === 'en') {
  const start = () => {
    document.title = t(document.title);
    walk(document.body);
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'childList') m.addedNodes.forEach(walk);
        else if (m.type === 'characterData') { if (!skip(m.target.parentElement)) doText(m.target); }
        else if (m.type === 'attributes') doEl(m.target);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  };
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
  // diálogos nativos del navegador
  const ask = window.prompt, conf = window.confirm, al = window.alert;
  window.prompt = (m, d) => ask(t(String(m ?? '')), d);
  window.confirm = (m) => conf(t(String(m ?? '')));
  window.alert = (m) => al(t(String(m ?? '')));
}
