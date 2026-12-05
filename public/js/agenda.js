// Agenda económica (cliente): tarjetas como en la app del móvil + calendario de la semana estilo TradingView
// + marcadores de eventos en el gráfico. Los datos los prepara el servidor (server/agenda.js).
import * as A from './agenda-domain.js';
import { logicalX } from './time.js';

const IMPACT_COLORS = { High: '#f23645', Medium: '#ff9800', Low: '#f5d142', Holiday: '#787b86' };
const IMPACT_ES = { High: 'Alto', Medium: 'Medio', Low: 'Bajo', Holiday: 'Feriado' };
const STATUS = { WAITING: 'Esperando el dato oficial', PUBLISHED: 'Publicado', NO_KEY: 'Falta la clave', NO_SOURCE: 'Sin fuente gratuita: previsión y reacción', UNAVAILABLE: 'La fuente no lo dio a tiempo' };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
const fmtTime = (t) => new Date(t).toLocaleTimeString((globalThis.CM_LOCALE || 'es-CO'), { hour: '2-digit', minute: '2-digit', hour12: false });
const fmtDay = (t) => new Date(t).toLocaleDateString((globalThis.CM_LOCALE || 'es-CO'), { weekday: 'long', day: 'numeric', month: 'short' });
const rel = (ms) => { const m = Math.round(ms / 60000); if (Math.abs(m) < 60) return `${m} min`; const h = Math.floor(Math.abs(m) / 60), mm = Math.abs(m) % 60; return `${h} h${mm ? ` ${mm} min` : ''}`; };

export class Agenda {
  constructor(el, ctx) {
    this.el = el;
    this.ctx = ctx;
    this.data = { events: [], week: [], keys: {} };
    this.view = localStorage.getItem('cm.agendaView') ?? 'agenda';
    this.filters = { impacts: ['High', 'Medium'], currencies: ['USD'], ...(JSON.parse(localStorage.getItem('cm.calFilters') || 'null') ?? {}) };
    this.markers = new Set();
    el.innerHTML = `
      <div class="ag-head">
        <div class="seg"><button data-v="agenda">Agenda</button><button data-v="calendar">Calendario</button></div>
        <span class="spacer"></span>
        <button class="ag-cfg" title="Fuentes oficiales (FRED / EIA) y avisos">⚙</button>
      </div>
      <div class="ag-filters"></div>
      <div class="ag-body"></div>
      <div class="ag-foot"></div>`;
    this.$ = (s) => el.querySelector(s);
    this.$('.seg').onclick = (e) => { const v = e.target.closest('button')?.dataset.v; if (v) { this.view = v; localStorage.setItem('cm.agendaView', v); this.render(); } };
    this.$('.ag-cfg').onclick = () => this.openKeys();
    this.$('.ag-filters').onclick = (e) => {
      const b = e.target.closest('button[data-f]');
      if (!b) return;
      const [kind, val] = b.dataset.f.split(':');
      const arr = this.filters[kind];
      const k = arr.indexOf(val);
      if (k >= 0) arr.splice(k, 1); else arr.push(val);
      localStorage.setItem('cm.calFilters', JSON.stringify(this.filters));
      this.render();
      this.markers.forEach((m) => m.refresh());
    };
    ctx.feed.on('agenda-changed', () => this.load());
    this.load();
    setInterval(() => this.renderTimes(), 30_000);
  }

  async load() {
    try { this.data = await (await fetch('/api/agenda')).json(); } catch {}
    this.render();
    this.markers.forEach((m) => m.refresh());
  }

  /** Eventos del calendario que pasan los filtros (también para los marcadores del gráfico). */
  filtered() {
    return (this.data.week ?? []).filter((e) => this.filters.impacts.includes(e.impact) && (this.filters.currencies.includes(e.country) || (e.country === 'All' && this.filters.currencies.length)));
  }

  render() {
    this.$('.seg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === this.view));
    const f = this.$('.ag-filters');
    f.hidden = this.view !== 'calendar';
    if (this.view === 'calendar') {
      const curs = [...new Set((this.data.week ?? []).map((e) => e.country))].sort((a, b) => (a === 'USD' ? -1 : b === 'USD' ? 1 : a.localeCompare(b)));
      f.innerHTML = `<div class="chips">${['High', 'Medium', 'Low', 'Holiday'].map((i) => `<button data-f="impacts:${i}" class="${this.filters.impacts.includes(i) ? 'on' : ''}"><i style="background:${IMPACT_COLORS[i]}"></i>${IMPACT_ES[i]}</button>`).join('')}</div>
        <div class="chips">${curs.map((c) => `<button data-f="currencies:${c}" class="${this.filters.currencies.includes(c) ? 'on' : ''}">${c === 'All' ? 'Global' : c}</button>`).join('')}</div>`;
      this.renderCalendar();
    } else {
      this.renderAgenda();
    }
    const k = this.data.keys ?? {};
    this.$('.ag-foot').innerHTML = `Forex Factory (calendario) · BLS${k.fred ? ' · FRED' : ''}${k.eia ? ' · EIA' : ''} · Fed · reacción: Yahoo${!k.fred || !k.eia ? ' · <a href="#" class="ag-k">añadir claves FRED/EIA</a>' : ''}${this.data.calendarError ? ' · <b class="down">calendario sin conexión</b>' : ''}`;
    this.$('.ag-k')?.addEventListener('click', (e) => { e.preventDefault(); this.openKeys(); });
  }

  renderCalendar() {
    const now = Date.now();
    const list = this.filtered().sort((a, b) => a.t - b.t);
    const next = list.find((e) => e.t > now);
    let day = '';
    const rows = [];
    for (const e of list) {
      const d = fmtDay(e.t);
      if (d !== day) { day = d; rows.push(`<li class="cal-day">${esc(d)}</li>`); }
      const past = e.t <= now;
      rows.push(`<li class="cal-ev ${past ? 'past' : ''} ${e === next ? 'next' : ''}" data-t="${e.t}">
        <span class="cal-time">${fmtTime(e.t)}</span>
        <span class="cal-imp" style="background:${IMPACT_COLORS[e.impact] ?? '#555'}" title="Impacto ${IMPACT_ES[e.impact] ?? e.impact}"></span>
        <span class="cal-cur">${e.country === 'All' ? 'GLB' : esc(e.country)}</span>
        <span class="cal-title">${esc(e.title)}${e === next ? ` <em class="cal-in">en ${rel(e.t - now)}</em>` : ''}</span>
        <span class="cal-num" title="Previsión">${esc(e.forecast || '')}</span>
        <span class="cal-num muted" title="Anterior">${esc(e.previous || '')}</span></li>`);
    }
    this.$('.ag-body').innerHTML = `<ul class="cal"><li class="cal-hd"><span>Hora</span><span></span><span></span><span>Evento</span><span>Prev.</span><span>Ant.</span></li>${rows.join('') || '<li class="empty">Sin eventos con estos filtros</li>'}</ul>
      <div class="cal-legend"><span>Prev. = previsión · Ant. = dato anterior · el resultado oficial de los datos de EE. UU. está en «Agenda»</span></div>`;
    this.$('.ag-body .next')?.scrollIntoView({ block: 'center' });
  }

  renderAgenda() {
    const now = Date.now();
    const evs = [...(this.data.events ?? [])].sort((a, b) => a.time - b.time);
    const upcoming = evs.filter((e) => e.time > now - 2 * 3600e3);
    const past = evs.filter((e) => e.time <= now - 2 * 3600e3).reverse();
    const card = (e) => {
      const fam = A.FAMILIES[e.family] ?? A.FAMILIES.OTHER;
      const future = e.time > now;
      const axis = A.surpriseAxis(e);
      const read = A.resultReading(e);
      const verdict = A.reactionVerdict(e);
      const lines = e.lines.map((l) => {
        const ind = A.indicatorFor(l.title);
        const a = A.actualText(l);
        const ax = A.lineAxis(l);
        return `<tr><td>${esc(ind?.label ?? l.title)}</td><td class="num">${esc(l.forecast || '—')}</td><td class="num ${ax === 1 ? 'hawk' : ax === -1 ? 'dove' : ''}">${a ? esc(a) : '—'}</td><td class="num muted">${esc(l.previous || '—')}</td></tr>${l.note ? `<tr><td colspan="4" class="note">${esc(l.note)}</td></tr>` : ''}`;
      }).join('');
      const status = e.result === 'NO_KEY' ? `${STATUS.NO_KEY} ${e.missingKey} (⚙)` : STATUS[e.result] ?? e.result;
      return `<div class="ag-card ${future ? '' : 'done'} imp-${['h', 'm', 'l'][e.impact] ?? 'l'}" data-t="${e.time}">
        <div class="ag-top"><span class="ag-when">${fmtDay(e.time)} · ${fmtTime(e.time)}</span><span class="ag-rel">${future ? `en ${rel(e.time - now)}` : `hace ${rel(now - e.time)}`}</span></div>
        <div class="ag-title">${esc(e.title)}</div>
        ${fam.about ? `<div class="ag-about">${esc(fam.about)}</div>` : ''}
        ${lines ? `<table class="ag-lines"><tr><th></th><th>Prev.</th><th>Real</th><th>Ant.</th></tr>${lines}</table>` : ''}
        <div class="ag-status">${esc(status)}</div>
        ${read ? `<div class="ag-read ${axis === 1 ? 'hawk' : axis === -1 ? 'dove' : ''}">${esc(read)}</div>` : ''}
        ${axis ? `<div class="ag-impl">${esc(A.implication(e.family, axis) ?? '')}</div>` : ''}
        ${e.reaction ? `<div class="ag-react"><b>Reacción:</b> ${esc(A.reactionLine(e.family, e.reaction))}</div>` : e.reactionStatus === 'WAITING' && !future ? '<div class="ag-react muted">Reacción del mercado: por medir</div>' : ''}
        ${verdict ? `<div class="ag-verdict">${esc(verdict[0])}<br><span>${esc(verdict[1])}</span></div>` : ''}
        ${future ? `<ul class="ag-play">${A.playbook(e.family).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      </div>`;
    };
    this.$('.ag-body').innerHTML = (upcoming.length ? upcoming.map(card).join('') : '<div class="empty">Nada relevante pendiente esta semana</div>')
      + (past.length ? `<div class="ag-sep">Anteriores</div>${past.map(card).join('')}` : '');
  }

  renderTimes() { if (!this.el.hidden && this.el.offsetParent) this.render(); }

  async openKeys() {
    const k = this.data.keys ?? {};
    const back = document.createElement('div');
    back.className = 'modal';
    back.innerHTML = `<div class="dialog alert-dlg small"><div class="dialog-head"><b>Agenda · fuentes oficiales</b><span class="spacer"></span><button class="x">✕</button></div>
      <div class="settings-body">
        <div class="hint">Las mismas claves gratuitas que en la app del móvil. BLS (IPC, PPI, empleo) y la Fed no necesitan clave.</div>
        <div class="set-col"><label>Clave FRED</label><input class="fred" type="password" placeholder="${k.fred ? '•••••• (guardada; escribe para cambiarla)' : 'PCE, PIB, ventas, paro semanal, JOLTS'}"></div>
        <div class="set-col"><label>Clave EIA</label><input class="eia" type="password" placeholder="${k.eia ? '•••••• (guardada)' : 'Inventarios de crudo'}"></div>
        <div class="set-sep"></div>
        <label class="notif-row"><input type="checkbox" class="al" ${k.alerts !== false ? 'checked' : ''}><span><b>Avisar de cada dato publicado</b><small>Ventana con el resultado y la reacción del mercado</small></span></label>
      </div>
      <div class="settings-foot"><span class="spacer"></span><button class="cancel">Cancelar</button><button class="ok">Guardar</button></div></div>`;
    document.body.append(back);
    const close = () => back.remove();
    back.querySelector('.x').onclick = close;
    back.querySelector('.cancel').onclick = close;
    back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
    back.querySelector('.ok').onclick = async () => {
      await fetch('/api/agenda/keys', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fred: back.querySelector('.fred').value, eia: back.querySelector('.eia').value, alerts: back.querySelector('.al').checked }) });
      close();
      setTimeout(() => this.load(), 1500);
    };
  }

  /** Marcadores de eventos en el eje de tiempo de un gráfico. */
  attach(pane) { const m = new EventMarkers(pane, this); this.markers.add(m); return m; }
  detach(m) { this.markers.delete(m); }
}

class EventMarkers {
  constructor(pane, agenda) {
    this.pane = pane;
    this.agenda = agenda;
    this.rects = [];
    const self = this;
    this.prim = {
      attached: ({ requestUpdate }) => { self.req = requestUpdate; },
      detached: () => {},
      updateAllViews: () => {},
      paneViews: () => [{ zOrder: () => 'top', renderer: () => ({ draw: (t) => self.draw(t) }) }],
    };
    pane.candles.attachPrimitive(this.prim);
    this.tip = document.createElement('div');
    this.tip.className = 'ev-tip';
    this.tip.hidden = true;
    pane.el.append(this.tip);
    this.onMove = (e) => {
      const r = pane.$('.chart').getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      const hit = this.rects.filter((q) => Math.abs(q.x - x) <= 7 && Math.abs(q.y - y) <= 7);
      if (!hit.length) { this.tip.hidden = true; return; }
      this.tip.hidden = false;
      this.tip.innerHTML = hit.map((q) => `<div><b>${fmtTime(q.e.t)}</b> ${esc(q.e.country)} · ${esc(q.e.title)}${q.e.forecast ? ` <span class="muted">prev. ${esc(q.e.forecast)}</span>` : ''}</div>`).join('');
      this.tip.style.left = `${Math.min(x + 12, r.width - 260)}px`;
      this.tip.style.top = `${y - 10 - this.tip.offsetHeight}px`;
    };
    pane.$('.chart').addEventListener('pointermove', this.onMove);
  }
  refresh() { this.req?.(); }
  destroy() { this.agenda.detach(this); this.pane.$('.chart').removeEventListener('pointermove', this.onMove); this.tip.remove(); }
  draw(target) {
    const bars = this.pane.bars;
    this.rects = [];
    if (!bars.length) return;
    const evs = this.agenda.filtered();
    if (!evs.length) return;
    const ts = this.pane.chart.timeScale();
    const ms = { '1m': 60e3, '3m': 180e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '2h': 7200e3, '4h': 14400e3, '6h': 21600e3, '12h': 43200e3, '1d': 86400e3, '1w': 604800e3 }[this.pane.tf];
    const n = bars.length, t0 = bars[0].t, tN = bars[n - 1].t;
    const lOf = (t) => {
      if (t >= tN) return n - 1 + (t - tN) / ms;
      if (t < t0) return null;
      let lo = 0, hi = n - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (bars[m].t <= t) lo = m; else hi = m - 1; }
      return lo + (t - bars[lo].t) / ms;
    };
    target.useMediaCoordinateSpace(({ context: g, mediaSize }) => {
      const y = mediaSize.height - 9;
      const seen = new Map();
      const vis = ts.getVisibleLogicalRange();
      for (const e of evs) {
        const l = lOf(e.t);
        // fuera de la vista: la librería devuelve 0 en vez de null, así que se filtra aquí
        if (l === null || !vis || l < vis.from - 0.5 || l > vis.to + 0.5) continue;
        const x = logicalX(ts, l);
        if (x === null || x < 0 || x > mediaSize.width) continue;
        const k = Math.round(x / 6);
        const stack = seen.get(k) ?? 0;
        seen.set(k, stack + 1);
        const yy = y - stack * 13;
        g.beginPath();
        g.arc(x, yy, 5.5, 0, Math.PI * 2);
        g.fillStyle = IMPACT_COLORS[e.impact] ?? '#787b86';
        g.globalAlpha = e.t < Date.now() ? 0.45 : 0.95;
        g.fill();
        g.globalAlpha = 1;
        g.fillStyle = '#131313';
        g.font = 'bold 7px sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(e.country === 'All' ? '•' : e.country[0], x, yy + 0.5);
        this.rects.push({ x, y: yy, e });
      }
    });
  }
}
