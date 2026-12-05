// Listas de seguimiento (panel derecho), al estilo TradingView: varias listas con nombre; por fila icono, símbolo,
// exchange (pequeño), último precio en vivo (destello breve al subir / bajar), cambio y cambio % de 24 h.
// Se guardan en el servidor (data/state/watchlists.json).
import { ask, confirmBox, notice } from './dialog.js';

const CONTEXT = ['CTX:DXY', 'CTX:US10Y', 'CTX:ZN', 'CTX:NQ', 'CTX:ES', 'CTX:VIX', 'CTX:BTCD', 'CTX:USDTD', 'CTX:GC', 'CTX:BRN'];
const DEFAULT = { active: 'Principal', ctxAdded: true, lists: { Principal: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XAUUSDT', 'CLUSDT', 'BZUSDT'], Contexto: CONTEXT } };

export class Watchlist {
  /**
   * @param {HTMLElement} el
   * @param {{feed:any, meta:(s:string)=>any, display:(m:any)=>string, onPick:(s:string)=>void, activeSymbol:()=>string, pickSymbol:(cb:(s:string)=>void)=>void}} ctx
   */
  constructor(el, ctx) {
    this.el = el;
    this.ctx = ctx;
    this.state = structuredClone(DEFAULT);
    this.tick = new Map();
    this.lastC = new Map(); // último precio pintado (para el destello)
    el.innerHTML = `
      <div class="wl-head">
        <select class="wl-select" title="Lista"></select>
        <button class="wl-add" title="Añadir símbolo (Alt+W añade el del gráfico)">＋</button>
        <button class="wl-menu" title="Listas">⋯</button>
      </div>
      <div class="wl-cols"><span>Símbolo</span><span>Último</span><span>Cambio</span><span>Cambio %</span><span></span></div>
      <ul class="wl-rows"></ul>
      <div class="wl-pop" hidden>
        <button data-a="new">Nueva lista…</button>
        <button data-a="rename">Renombrar lista…</button>
        <button data-a="delete">Eliminar lista</button>
      </div>`;
    this.$ = (s) => el.querySelector(s);
    this.$('.wl-select').onchange = (e) => { this.state.active = e.target.value; this.persist(); this.render(); };
    this.$('.wl-add').onclick = () => ctx.pickSymbol((s) => this.add(s));
    this.$('.wl-menu').onclick = (e) => { e.stopPropagation(); this.$('.wl-pop').hidden = !this.$('.wl-pop').hidden; };
    document.addEventListener('pointerdown', (e) => { if (!this.$('.wl-pop').contains(e.target) && e.target !== this.$('.wl-menu')) this.$('.wl-pop').hidden = true; });
    this.$('.wl-pop').onclick = async (e) => {
      const a = e.target.closest('button')?.dataset.a;
      this.$('.wl-pop').hidden = true;
      if (a === 'new') {
        const name = (await ask('Nueva lista', { label: 'Nombre de la lista', ok: 'Crear' }))?.trim();
        if (name && !this.state.lists[name]) { this.state.lists[name] = []; this.state.active = name; this.persist(); this.render(); }
      } else if (a === 'rename') {
        const old = this.state.active;
        const name = (await ask('Renombrar lista', { label: 'Nuevo nombre', value: old, ok: 'Renombrar' }))?.trim();
        if (name && name !== old && !this.state.lists[name]) {
          this.state.lists = Object.fromEntries(Object.entries(this.state.lists).map(([k, v]) => [k === old ? name : k, v]));
          this.state.active = name; this.persist(); this.render();
        }
      } else if (a === 'delete') {
        if (Object.keys(this.state.lists).length < 2) { notice('Debe quedar al menos una lista.', 'Listas'); return; }
        if (await confirmBox(`¿Eliminar la lista «${this.state.active}»?`, { title: 'Eliminar lista', ok: 'Eliminar', danger: true })) {
          delete this.state.lists[this.state.active];
          this.state.active = Object.keys(this.state.lists)[0];
          this.persist(); this.render();
        }
      }
    };
    const rows = this.$('.wl-rows');
    rows.onclick = (e) => {
      const li = e.target.closest('li[data-s]');
      if (!li) return;
      if (e.target.closest('.wl-x')) { this.remove(li.dataset.s); return; }
      ctx.onPick(li.dataset.s);
    };
    // reordenar arrastrando
    rows.addEventListener('dragstart', (e) => { this.dragSym = e.target.closest('li')?.dataset.s; e.dataTransfer.effectAllowed = 'move'; });
    rows.addEventListener('dragover', (e) => { e.preventDefault(); });
    rows.addEventListener('drop', (e) => {
      e.preventDefault();
      const to = e.target.closest('li[data-s]')?.dataset.s;
      const list = this.list;
      if (!this.dragSym || !to || to === this.dragSym) return;
      list.splice(list.indexOf(this.dragSym), 1);
      list.splice(list.indexOf(to), 0, this.dragSym);
      this.persist(); this.render();
    });
    ctx.feed.onTickers((data) => { for (const [s, t] of Object.entries(data)) this.tick.set(s, t); this.renderPrices(); });
    this.load();
  }

  get list() { return this.state.lists[this.state.active] ?? []; }
  listNames() { return Object.keys(this.state.lists); }
  has(name, symbol) { return !!this.state.lists[name]?.includes(symbol); }
  /** Añade o quita `symbol` de la lista `name` (búsqueda → clic derecho). Devuelve true si lo añadió. */
  toggleIn(name, symbol) {
    const l = this.state.lists[name];
    if (!l || !symbol) return false;
    const k = l.indexOf(symbol);
    if (k >= 0) l.splice(k, 1); else l.push(symbol);
    this.persist(); this.render();
    return k < 0;
  }
  createList(name, symbols = []) {
    if (!name || this.state.lists[name]) return false;
    this.state.lists[name] = [...new Set(symbols)];
    this.persist(); this.render();
    return true;
  }

  async load() {
    try {
      const r = await fetch('/api/state/watchlists');
      const s = await r.json();
      if (s && s.lists && Object.keys(s.lists).length) {
        this.state = s;
        // una sola vez: la lista «Contexto» (bonos, DXY, índices, dominancias) como en TradingView
        if (!s.ctxAdded) { if (!s.lists.Contexto) s.lists.Contexto = CONTEXT.slice(); s.ctxAdded = true; this.persist(); }
      }
    } catch {}
    this.render();
  }
  persist() {
    fetch('/api/state/watchlists', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(this.state) }).catch(() => {});
  }

  add(symbol) {
    if (!symbol || this.list.includes(symbol)) return false;
    this.list.push(symbol);
    this.persist(); this.render();
    return true;
  }
  remove(symbol) {
    const k = this.list.indexOf(symbol);
    if (k < 0) return;
    this.list.splice(k, 1);
    this.persist(); this.render();
  }

  /** Siguiente / anterior de la lista respecto al símbolo del gráfico activo (Espacio / Mayús+Espacio). */
  step(dir) {
    const list = this.list;
    if (!list.length) return null;
    const k = list.indexOf(this.ctx.activeSymbol());
    const next = k < 0 ? (dir > 0 ? 0 : list.length - 1) : (k + dir + list.length) % list.length;
    return list[next];
  }

  render() {
    const sel = this.$('.wl-select');
    sel.innerHTML = Object.keys(this.state.lists).map((n) => `<option ${n === this.state.active ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('');
    const act = this.ctx.activeSymbol?.();
    this.$('.wl-rows').innerHTML = this.list.map((s) => {
      const m = this.ctx.meta(s);
      const ex = m ? (m.kind === 'context' ? m.source ?? 'Yahoo' : m.exchange ?? 'Binance') : '';
      return `<li data-s="${escapeHtml(s)}" draggable="true" class="${s === act ? 'on' : ''}" title="${escapeHtml(m?.desc ?? s)}">
        <span class="wl-sym"><img src="${m ? this.ctx.iconUrl(m) : ''}" alt="" loading="lazy"><span class="wl-nm"><b>${escapeHtml(m ? this.ctx.display(m) : s)}</b>${ex ? `<small>${escapeHtml(ex)}</small>` : ''}</span></span>
        <span class="wl-last">—</span><span class="wl-chg"></span><span class="wl-pct"></span>
        <button class="wl-x" title="Quitar de la lista">✕</button></li>`;
    }).join('') || '<li class="wl-empty">Lista vacía · ＋ para añadir</li>';
    this.ctx.feed.setWatch('list', Object.values(this.state.lists).flat());
    this.renderPrices();
  }

  highlight() {
    const act = this.ctx.activeSymbol?.();
    this.$('.wl-rows').querySelectorAll('li[data-s]').forEach((li) => li.classList.toggle('on', li.dataset.s === act));
  }

  renderPrices() {
    for (const li of this.$('.wl-rows').querySelectorAll('li[data-s]')) {
      const s = li.dataset.s;
      const t = this.tick.get(s);
      if (!t) continue;
      const prec = this.ctx.meta(s)?.precision ?? 2;
      const nf = new Intl.NumberFormat((globalThis.CM_LOCALE || 'es-CO'), { minimumFractionDigits: prec, maximumFractionDigits: prec });
      const chg = t.c - t.o, pct = t.o ? (chg / t.o) * 100 : 0;
      const cls = chg >= 0 ? 'up' : 'down';
      const last = li.querySelector('.wl-last');
      const txt = nf.format(t.c);
      if (last.textContent !== txt) {
        last.textContent = txt;
        const prev = this.lastC.get(s);
        if (prev !== undefined && prev !== t.c) { // destello corto, sin forzar repintados
          last.dataset.fl = t.c > prev ? 'up' : 'dn';
          clearTimeout(last._fl);
          last._fl = setTimeout(() => { delete last.dataset.fl; }, 650);
        }
      }
      this.lastC.set(s, t.c);
      const c = li.querySelector('.wl-chg'); c.textContent = (chg >= 0 ? '+' : '') + nf.format(chg); c.className = `wl-chg ${cls}`;
      const p = li.querySelector('.wl-pct'); p.textContent = (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%'; p.className = `wl-pct ${cls}`;
    }
  }
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
