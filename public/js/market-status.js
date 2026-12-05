// Aviso del estado del mercado junto al activo de cada gráfico (como TradingView):
// ● Abierto · ● Pre-mercado / Post-mercado / Pausa diaria · ● Cerrado · ● No disponible (y el motivo en el tooltip).
// El servidor calcula el estado (/api/status); aquí se pinta, se cuenta el tiempo hasta el próximo cambio y se
// añaden los fallos que solo ve la app (sin conexión con el servidor, error al cargar el gráfico).
import { t as tr, LANG } from './i18n.js';

const LABEL = { open: 'Abierto', pre: 'Pre-mercado', post: 'Post-mercado', break: 'Pausa diaria', closed: 'Cerrado', na: 'No disponible' };
const NEXT_VERB = { open: 'Abre', pre: 'Pre-mercado', post: 'Post-mercado', break: 'Pausa diaria', closed: 'Cierra' };

function fmtDur(ms) {
  const m = Math.max(0, Math.round(ms / 60e3));
  if (m < 1) return tr('menos de 1 min');
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 48) return r ? `${h} h ${r} min` : `${h} h`;
  const d = Math.floor(h / 24), hh = h % 24;
  return hh ? `${d} d ${hh} h` : `${d} d`;
}
const fmtWhen = (ms) => new Date(ms).toLocaleString(globalThis.CM_LOCALE || 'es-CO', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmtTime = (ms) => new Date(ms).toLocaleTimeString(globalThis.CM_LOCALE || 'es-CO', { hour: '2-digit', minute: '2-digit' });

/** Línea «Cierra vie 4 dic 17:00 (en 3 h 10 min)» del próximo cambio. */
function nextLine(st, now) {
  if (!st.next) return '';
  const verb = st.nextState === 'open' ? 'Abre' : st.nextState === 'closed' ? 'Cierra' : NEXT_VERB[st.nextState] ?? '';
  return `${tr(verb)}: ${fmtWhen(st.next)} (${LANG === 'en' ? 'in' : 'en'} ${fmtDur(st.next - now)})${st.approx ? ' · ' + tr('sin contar festivos') : ''}`;
}

/** Texto corto, color y tooltip de un estado. */
export function describe(st, now = Date.now()) {
  if (!st) return null;
  let cls = st.state, label = tr(LABEL[st.state] ?? st.state);
  const lines = [];
  if (st.state === 'na') {
    lines.push(`${tr('No disponible')}: ${tr(st.reason ?? 'motivo desconocido')}`);
  } else if (st.h24) {
    lines.push(tr('Mercado abierto 24/7'));
  } else {
    lines.push(`${tr('Mercado')}: ${label}`);
  }
  if (st.stale && st.state === 'open') {
    cls = 'stale';
    label = tr('Sin cotizaciones');
    lines.push(`${tr('Debería estar abierto, pero no cotiza desde las')} ${fmtTime(st.stale)} (${tr('posible festivo o pausa')})`);
  }
  const nl = nextLine(st, now);
  if (nl) lines.push(nl);
  if (st.under) {
    const u = st.under;
    const ul = u.stale && u.state === 'open' ? tr('Sin cotizaciones') : tr(LABEL[u.state] ?? u.state);
    lines.push(`${tr('Subyacente')} — ${tr(u.name)}: ${ul}`);
    const unl = nextLine(u, now);
    if (unl) lines.push('   ' + unl);
    if (u.state !== 'open' || u.stale) {
      cls = 'under';
      label = `${tr('Abierto')} · ${tr('subyacente')} ${tr(u.stale && u.state === 'open' ? 'sin cotizar' : (LABEL[u.state] ?? u.state).toLowerCase())}`;
      lines.push(tr('El perpetuo cotiza 24/7, pero el mercado real está cerrado: menos liquidez y posibles huecos al reabrir'));
    }
  }
  if (st.note) lines.push(tr(st.note));
  if (st.src) lines.push(`${tr('Datos')}: ${st.src}${st.src === 'Yahoo' ? ' · ' + tr('los datos de algunas bolsas llegan con retraso') : ''}`);
  return { cls, label, tip: lines.join('\n') };
}

export class MarketStatus {
  /** panes(): gráficos visibles · feed: conexión con el servidor (para «sin conexión») */
  constructor({ panes, feed }) {
    this.panes = panes;
    this.feed = feed;
    this.map = new Map(); // id -> estado del servidor
    this.offline = false;
    feed.onStatus(() => { const off = feed.ws?.readyState !== WebSocket.OPEN; if (off !== this.offline) { this.offline = off; this.render(); if (!off) this.poke(); } });
    setInterval(() => this.fetch(), 60_000);
    setInterval(() => this.render(), 20_000);
    this.poke();
  }
  /** Pide el estado ya (cambio de símbolo, gráfico nuevo); varias llamadas seguidas se agrupan. */
  poke() {
    this.render();
    clearTimeout(this.pokeT);
    this.pokeT = setTimeout(() => this.fetch(), 250);
  }
  async fetch() {
    const ids = [...new Set(this.panes().map((p) => p.symbol).filter(Boolean))];
    if (!ids.length || this.busy) return;
    this.busy = true;
    try {
      const r = await fetch('/api/status?ids=' + encodeURIComponent(ids.join(',')));
      const j = await r.json();
      if (r.ok) for (const [k, v] of Object.entries(j.status ?? {})) this.map.set(k, { ...v, at: Date.now() });
    } catch {} finally { this.busy = false; }
    this.render();
  }
  render() {
    const now = Date.now();
    let refetch = false;
    for (const p of this.panes()) {
      const el = p.el?.querySelector('.lg-mkt');
      if (!el) continue;
      let st = this.map.get(p.symbol);
      if (this.offline) st = { state: 'na', reason: 'Sin conexión con el servidor de la app (reconectando…)' };
      else if (p.loadError && st?.state !== 'na') st = { state: 'na', reason: `Error al cargar los datos: ${p.loadError}` }; // el motivo del servidor es más claro
      if (st?.next && now >= st.next && st.at < st.next) refetch = true; // ya pasó el cambio previsto: pedir el estado nuevo
      const d = describe(st, now);
      if (!d) { el.hidden = true; continue; }
      el.hidden = false;
      el.className = `lg-mkt mk-${d.cls}`;
      el.title = d.tip;
      el.querySelector('.mk-txt').textContent = d.label;
    }
    if (refetch && !this.busy) { clearTimeout(this.pokeT); this.pokeT = setTimeout(() => this.fetch(), 3000); }
  }
}
