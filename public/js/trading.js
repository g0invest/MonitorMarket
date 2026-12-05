// Trading · cuenta demo (como un exchange de futuros USDT-M). La cuenta en vivo vive en el servidor
// (ejecuta límites, TP, SL y liquidaciones aunque la app esté cerrada); durante la repetición de velas se usa
// una cuenta de repetición local con el mismo motor (demo-engine.js), que avanza con las velas repetidas.
// En el gráfico (como TradingView): ✕ cierra la posición / cancela la orden / quita el TP o SL; las líneas de TP, SL y
// órdenes límite se arrastran, y los botones TP / SL de la etiqueta de la posición se arrastran para crearlos.
import * as E from './demo-engine.js';
import { ask, confirmBox } from './dialog.js';
import { prefs } from './prefs.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
const usd = (x, d = 2) => (Number.isFinite(x) ? x.toLocaleString((globalThis.CM_LOCALE || 'es-CO'), { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
const pct = (x) => (Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${usd(x)}%` : '—');
const sgn = (x, d = 2) => (Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${usd(x, d)}` : '—');
const cls = (x) => (x > 0 ? 'up' : x < 0 ? 'down' : '');
const when = (t) => new Date(t).toLocaleString((globalThis.CM_LOCALE || 'es-CO'), { hour12: false, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const X_SVG = '<svg viewBox="0 0 12 12" width="11" height="11"><path d="M2.5 2.5l7 7m0-7l-7 7" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/></svg>';
const TABS = { positions: 'Posiciones', orders: 'Órdenes', history: 'Historial' };

export class Trading {
  /** ctx: {feed, meta, display, iconUrl, current:()=>pane, panes:()=>pane[], toast:(t,x)=>void, showPanel} */
  constructor(el, ctx) {
    this.el = el;
    this.ctx = ctx;
    this.live = null;       // estado del servidor
    this.replay = null;     // {st, symbol, pane}
    this.marks = {};        // precios en vivo
    this.side = 'buy';
    this.type = 'market';
    this.tab = 'positions';
    this.unit = localStorage.getItem('cm.tpslUnit') ?? 'roe'; // TP/SL en % del margen, % de precio o precio
    this.tpslOpen = localStorage.getItem('cm.tpslOpen') !== '0';
    this.lines = new Set();
    el.innerHTML = `
      <div class="tr-head">
        <div class="tr-title"><b>Cuenta demo</b><span class="tr-badge" hidden>REPETICIÓN</span><span class="spacer"></span>
          <button class="tr-reset" title="Reiniciar la cuenta (saldo inicial)"><svg viewBox="0 0 20 20" width="15" height="15"><path d="M4.6 10a5.4 5.4 0 1 0 1.7-3.9" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6.6 2.9l-.3 3.3-3.3-.4" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></button></div>
        <div class="tr-sum"></div>
      </div>
      <div class="tr-form">
        <div class="tr-sym"></div>
        <div class="tr-side"><button data-s="sell" class="sell"><span>Vender</span><b class="px"></b></button><button data-s="buy" class="buy"><span>Comprar</span><b class="px"></b></button></div>
        <div class="tr-row2">
          <div class="seg tr-type"><button data-t="market">Mercado</button><button data-t="limit">Límite</button></div>
          <label class="fld tr-price"><span>Precio</span><input type="number" step="any" class="f-price"></label>
        </div>
        <div class="tr-row2">
          <label class="fld"><span>Margen (USDT)</span><input type="number" step="any" min="0" class="f-margin" value="10"></label>
          <label class="fld tr-levf"><span>Apalanc. <b class="f-levv">10x</b></span><input type="range" min="1" max="125" value="10" class="f-lev"></label>
        </div>
        <div class="tr-pcts">${[10, 25, 50, 100].map((p) => `<button data-p="${p}">${p}%</button>`).join('')}</div>
        <div class="tr-tpsl-head"><label class="tr-tpsl-on"><input type="checkbox" class="f-tpsl"> TP / SL</label><div class="seg tr-unit"><button data-u="roe" title="Porcentaje de ganancia/pérdida sobre el margen (ROE), como en el exchange">% margen</button><button data-u="pct" title="Porcentaje de movimiento del precio">% precio</button><button data-u="price">Precio</button></div></div>
        <div class="fld2 tr-tpsl-f"><label class="fld"><span>Take profit</span><input type="number" step="any" min="0" class="f-tp" placeholder="opcional"></label>
          <label class="fld"><span>Stop loss</span><input type="number" step="any" min="0" class="f-sl" placeholder="opcional"></label></div>
        <div class="tr-proj"></div>
        <div class="tr-calc"></div>
        <button class="tr-go"></button>
        <div class="tr-err"></div>
      </div>
      <div class="seg tr-tabs"><button data-tab="positions">Posiciones</button><button data-tab="orders">Órdenes</button><button data-tab="history">Historial</button></div>
      <div class="tr-list"></div>`;
    this.$ = (s) => el.querySelector(s);
    this.$('.tr-side').onclick = (e) => { const s = e.target.closest('button')?.dataset.s; if (s) { this.side = s; this.renderForm(); } };
    this.$('.tr-type').onclick = (e) => { const t = e.target.closest('button')?.dataset.t; if (t) { this.type = t; if (t === 'limit') this.$('.f-price').value = this.mark(this.symbol()) ?? ''; this.renderForm(); } };
    this.$('.tr-unit').onclick = (e) => {
      const u = e.target.closest('button')?.dataset.u;
      if (!u || u === this.unit) return;
      // convertir lo escrito a la nueva unidad (mismo precio objetivo)
      const tp = this.tpslPrice('tp'), sl = this.tpslPrice('sl');
      this.unit = u;
      localStorage.setItem('cm.tpslUnit', u);
      this.$('.f-tp').value = tp ? this.fromPrice('tp', tp) : '';
      this.$('.f-sl').value = sl ? this.fromPrice('sl', sl) : '';
      this.renderForm();
    };
    this.$('.f-tpsl').checked = this.tpslOpen;
    this.$('.f-tpsl').onchange = (e) => { this.tpslOpen = e.target.checked; localStorage.setItem('cm.tpslOpen', this.tpslOpen ? '1' : '0'); this.renderForm(); };
    this.$('.tr-tabs').onclick = (e) => { const t = e.target.closest('button')?.dataset.tab; if (t) { this.tab = t; this.renderList(); } };
    this.$('.f-lev').oninput = () => this.renderForm();
    for (const c of ['.f-margin', '.f-price', '.f-tp', '.f-sl']) this.$(c).oninput = () => this.renderCalc();
    this.$('.tr-pcts').onclick = (e) => {
      const p = Number(e.target.closest('button')?.dataset.p);
      if (!p) return;
      const sum = this.summary();
      const fee = this.state().feeRate * Number(this.$('.f-lev').value);
      this.$('.f-margin').value = Math.max(0, Math.floor(((sum.available * p) / 100 / (1 + fee)) * 100) / 100);
      this.renderCalc();
    };
    this.$('.tr-go').onclick = () => this.submit();
    this.$('.tr-reset').onclick = () => this.reset();
    this.$('.tr-list').onclick = (e) => this.onListClick(e);
    this.$('.tr-list').onchange = (e) => this.onListChange(e);
    ctx.feed.on('demo-changed', (m) => { this.load(); this.notify(m.events); });
    ctx.feed.onTickers((data) => {
      for (const [s, t] of Object.entries(data)) this.marks[s] = t.c;
      this.renderSummary(); this.renderList(true); this.refreshLines();
      if (!this.el.hidden && this.el.offsetParent) { this.renderPrices(); if (this.type === 'market') this.renderCalc(); }
    });
    addEventListener('prefs-changed', () => this.refreshLines());
    this.load();
  }

  // ---------- estado ----------
  state() { return this.replay ? this.replay.st : this.live ?? E.newAccount(100); }
  symbol() { return this.replay?.symbol ?? this.ctx.current()?.symbol; }
  mark(s) {
    if (this.replay && s === this.replay.symbol) return this.replay.pane.bars.at(-1)?.c;
    const p = this.ctx.panes().find((x) => x.symbol === s && !x.replay);
    return this.marks[s] ?? this.live?.marks?.[s] ?? p?.bars.at(-1)?.c;
  }
  summary() { return E.summary(this.state(), (s) => this.mark(s)); }
  prec(s) { return this.ctx.meta(s)?.precision ?? 2; }
  name(s) { const m = this.ctx.meta(s); return m ? this.ctx.display(m) : s; }

  async load() {
    try { this.live = await (await fetch('/api/demo')).json(); } catch {}
    const syms = [...new Set([...(this.live?.positions ?? []).map((p) => p.symbol), ...(this.live?.orders ?? []).map((o) => o.symbol)])];
    this.ctx.feed.setWatch?.('trading', syms);
    this.renderAll();
  }

  renderAll() { this.renderSummary(); this.renderForm(); this.renderList(); this.refreshLines(); }

  renderSummary() {
    const s = this.summary();
    const st = this.state();
    const pnlTotal = s.equity - st.initial;
    this.$('.tr-badge').hidden = !this.replay;
    this.$('.tr-sum').innerHTML = `
      <div class="tr-eq"><span>Equity</span><b>${usd(s.equity)} <small>USDT</small></b></div>
      <div><span>PnL abierto</span><b class="${cls(s.upnl)}">${sgn(s.upnl)}</b></div>
      <div><span>Disponible</span><b>${usd(s.available)}</b></div>
      <div><span>Resultado</span><b class="${cls(pnlTotal)}">${sgn(pnlTotal)} <small>${pct((pnlTotal / st.initial) * 100)}</small></b></div>`;
  }

  renderPrices() {
    const mk = this.mark(this.symbol());
    const t = Number.isFinite(mk) ? usd(mk, this.prec(this.symbol())) : '—';
    this.$('.tr-side').querySelectorAll('.px').forEach((b) => { b.textContent = t; });
  }

  renderForm() {
    const sym = this.symbol();
    const m = this.ctx.meta(sym);
    const lev = this.$('.f-lev');
    if (this.lastSym !== sym) { lev.value = m?.kind === 'tradfi' ? 25 : 10; this.lastSym = sym; this.$('.f-price').value = this.mark(sym) ?? ''; }
    this.$('.f-levv').textContent = `${lev.value}x`;
    const ctxAsset = m?.kind === 'context';
    this.$('.tr-sym').innerHTML = m ? `<img src="${this.ctx.iconUrl(m)}" alt=""><b>${esc(this.ctx.display(m))}</b><span class="muted">${esc(m.exchange ?? '')}</span>${ctxAsset ? '<span class="down"> · no operable</span>' : ''}` : esc(sym ?? '');
    this.$('.tr-side').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.s === this.side));
    this.$('.tr-type').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === this.type));
    this.$('.tr-price').classList.toggle('off', this.type !== 'limit');
    this.$('.f-price').disabled = this.type !== 'limit';
    this.$('.tr-unit').hidden = !this.tpslOpen;
    this.$('.tr-tpsl-f').hidden = !this.tpslOpen;
    const go = this.$('.tr-go');
    go.className = `tr-go ${this.side}`;
    go.textContent = `${this.side === 'buy' ? 'Comprar / Long' : 'Vender / Short'} ${this.type === 'limit' ? 'límite' : 'a mercado'}`;
    go.disabled = ctxAsset;
    this.renderPrices();
    this.renderCalc();
  }

  // ---------- TP / SL: unidades y proyección ----------
  entryPrice() { return this.type === 'limit' ? Number(this.$('.f-price').value) : this.mark(this.symbol()); }
  /** Precio objetivo del TP o SL escrito en el formulario (según la unidad elegida). */
  tpslPrice(kind) {
    if (!this.tpslOpen) return null;
    const v = Math.abs(Number(this.$(`.f-${kind}`).value));
    if (!v) return null;
    if (this.unit === 'price') return v;
    const entry = this.entryPrice();
    if (!(entry > 0)) return null;
    const lev = Number(this.$('.f-lev').value);
    const up = (this.side === 'buy') === (kind === 'tp') ? 1 : -1; // long TP / short SL: por encima
    const move = this.unit === 'roe' ? v / 100 / lev : v / 100;
    return entry * (1 + up * move);
  }
  fromPrice(kind, price) {
    if (this.unit === 'price') return Number(price.toFixed(this.prec(this.symbol())));
    const entry = this.entryPrice();
    const lev = Number(this.$('.f-lev').value);
    const pctMove = Math.abs(price / entry - 1) * 100;
    return Number((this.unit === 'roe' ? pctMove * lev : pctMove).toFixed(2));
  }
  renderProjection() {
    const el = this.$('.tr-proj');
    const entry = this.entryPrice(), margin = Number(this.$('.f-margin').value), lev = Number(this.$('.f-lev').value);
    this.$('.f-tp').placeholder = this.unit === 'price' ? 'precio' : this.unit === 'roe' ? 'ej. 5 (%)' : 'ej. 0,5 (%)';
    this.$('.f-sl').placeholder = this.unit === 'price' ? 'precio' : this.unit === 'roe' ? 'ej. 2 (%)' : 'ej. 0,2 (%)';
    if (!this.tpslOpen || !(entry > 0) || !(margin > 0)) { el.innerHTML = ''; return; }
    const qty = (margin * lev) / entry;
    const prec = this.prec(this.symbol());
    const side = this.side === 'buy' ? 'long' : 'short';
    const row = (kind) => {
      const px = this.tpslPrice(kind);
      if (!px) return '';
      const pr = E.projection(this.state(), side, entry, qty, margin, px);
      const wrong = kind === 'tp' ? pr.gross <= 0 : pr.gross >= 0;
      return `<div class="tr-pr ${kind}"><b>${kind === 'tp' ? 'TP' : 'SL'}</b> ${usd(px, prec)}
        <span class="tr-pr-v ${cls(pr.gross)}">${sgn(pr.gross, 3)} USDT</span>
        <span class="muted">${pct(pr.roe)} · neto ${sgn(pr.net, 3)}</span>${wrong ? `<div class="down">⚠ ${kind === 'tp' ? 'El TP queda en pérdida' : 'El SL queda en ganancia'}: revisa el lado</div>` : ''}</div>`;
    };
    const rr = (() => { const tp = this.tpslPrice('tp'), sl = this.tpslPrice('sl'); return tp && sl ? Math.abs(tp - entry) / Math.abs(entry - sl) : null; })();
    el.innerHTML = row('tp') + row('sl') + (rr ? `<div class="muted">Riesgo/beneficio 1 : ${usd(rr)}</div>` : '');
  }

  renderCalc() {
    this.$('.tr-unit').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.u === this.unit));
    this.renderProjection();
    const sym = this.symbol();
    const price = this.type === 'limit' ? Number(this.$('.f-price').value) : this.mark(sym);
    const margin = Number(this.$('.f-margin').value);
    const lev = Number(this.$('.f-lev').value);
    if (!(price > 0) || !(margin > 0)) { this.$('.tr-calc').textContent = ''; return; }
    const notional = margin * lev, qty = notional / price;
    const liq = E.liqPrice(this.side === 'buy' ? 'long' : 'short', price, lev, this.state().mmr);
    this.$('.tr-calc').innerHTML = `<span>Posición <b>${usd(notional)}</b> USDT · ${qty.toPrecision(4)} ${esc(this.ctx.meta(sym)?.base ?? '')}</span><span>Liq. ≈ <b>${usd(liq, this.prec(sym))}</b> · comisión ≈ ${usd(notional * this.state().feeRate, 3)}</span>`;
  }

  renderList(soft = false) {
    if (soft && this.tab === 'history') return;
    const st = this.state();
    this.$('.tr-tabs').querySelectorAll('button').forEach((b) => {
      b.classList.toggle('on', b.dataset.tab === this.tab);
      const n = b.dataset.tab === 'positions' ? st.positions.length : b.dataset.tab === 'orders' ? st.orders.length : st.history.length;
      b.innerHTML = `${TABS[b.dataset.tab]}${n ? ` <i>${n}</i>` : ''}`;
    });
    const P = (s) => this.prec(s);
    let html = '';
    if (this.tab === 'positions') {
      html = st.positions.map((p) => {
        const mk = this.mark(p.symbol);
        const u = Number.isFinite(mk) ? E.upnl(p, mk) : NaN;
        const proj = (k) => { if (!p[k]) return ''; const pr = E.projection(st, p.side, p.entry, p.qty, p.margin, p[k]); return `<span class="tr-pj ${cls(pr.gross)}">${sgn(pr.gross)}</span>`; };
        return `<div class="tr-row pos ${p.side}" data-id="${p.id}">
          <div class="tr-l1"><span class="tr-tag ${p.side}">${p.side === 'long' ? 'Long' : 'Short'} ${p.leverage}x</span><b class="tr-name">${esc(this.name(p.symbol))}</b><span class="spacer"></span>
            <b class="tr-pnl ${cls(u)}">${sgn(u)} <small>${pct((u / p.margin) * 100)}</small></b>
            <button class="tr-x" data-a="close" title="Cerrar la posición a mercado">${X_SVG}</button></div>
          <div class="tr-grid">
            <span>Entrada<b>${usd(p.entry, P(p.symbol))}</b></span><span>Marca<b>${usd(mk, P(p.symbol))}</b></span>
            <span>Margen<b>${usd(p.margin)}</b></span><span>Liq.<b class="tr-liq">${usd(p.liq, P(p.symbol))}</b></span></div>
          <div class="tr-l3"><label class="tp">TP<input type="number" step="any" data-k="tp" value="${p.tp ?? ''}" placeholder="—"></label>${proj('tp')}
            <label class="sl">SL<input type="number" step="any" data-k="sl" value="${p.sl ?? ''}" placeholder="—"></label>${proj('sl')}
            <span class="spacer"></span><button data-a="half" title="Cerrar la mitad a mercado">50%</button></div></div>`;
      }).join('') || '<div class="empty">Sin posiciones abiertas<div class="muted">En el gráfico: ✕ cierra · arrastra TP / SL desde la etiqueta</div></div>';
    } else if (this.tab === 'orders') {
      html = st.orders.map((o) => `<div class="tr-row ord" data-id="${o.id}"><div class="tr-l1"><span class="tr-tag ${o.side === 'buy' ? 'long' : 'short'}">${o.side === 'buy' ? 'Compra' : 'Venta'} límite ${o.leverage}x</span><b class="tr-name">${esc(this.name(o.symbol))}</b><span class="spacer"></span>
          <b>${usd(o.price, P(o.symbol))}</b><button class="tr-x" data-a="cancel" title="Cancelar la orden">${X_SVG}</button></div>
        <div class="tr-l2">Margen ${usd(o.margin)}${o.tp ? ` · TP ${usd(o.tp, P(o.symbol))}` : ''}${o.sl ? ` · SL ${usd(o.sl, P(o.symbol))}` : ''} · ${when(o.created)}</div></div>`).join('') || '<div class="empty">Sin órdenes pendientes<div class="muted">Arrastra la línea de la orden en el gráfico para moverla</div></div>';
    } else {
      html = (st.history.length ? `<div class="tr-histbar"><span class="muted">${st.history.length} operaciones · ganadas ${st.history.filter((h) => h.pnl > 0).length} · PnL ${usd(st.history.reduce((s, h) => s + h.pnl, 0))}</span><span class="spacer"></span><button class="tr-clear danger">Borrar historial</button></div>` : '')
        + (st.history.map((h) => `<div class="tr-row hist"><div class="tr-l1"><span class="tr-tag ${h.side}">${h.side === 'long' ? 'Long' : 'Short'} ${h.leverage}x</span><b class="tr-name">${esc(this.name(h.symbol))}</b><span class="spacer"></span><b class="tr-pnl ${cls(h.pnl)}">${sgn(h.pnl, 3)} <small>${pct(h.roe)}</small></b></div>
          <div class="tr-l2">${usd(h.entry, P(h.symbol))} → ${usd(h.exit, P(h.symbol))} · precio ${pct(h.pricePct)} · ${esc(h.reason)}</div>
          <div class="tr-l2 muted">${when(h.openTime)} → ${when(h.closeTime)} · margen ${usd(h.margin)} · comisiones ${usd(h.fees, 3)}</div></div>`).join('') || '<div class="empty">Sin operaciones cerradas</div>');
    }
    if (soft && this.el.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && this.$('.tr-list').contains(document.activeElement)) return;
    this.$('.tr-list').innerHTML = html;
  }

  // ---------- acciones ----------
  async api(path, body, method = 'POST') {
    const r = await fetch(`/api/demo/${path}`, { method, headers: { 'content-type': 'application/json' }, body: method === 'DELETE' ? undefined : JSON.stringify(body ?? {}) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error ?? 'error');
    return j;
  }
  /** Ejecuta una acción en la cuenta activa (repetición local o servidor). */
  async act(local, remote) {
    try {
      if (this.replay) { const r = local(this.replay.st, this.replay.pane.bars.at(-1)?.t); if (r?.error) throw new Error(r.error); this.renderAll(); }
      else { await remote(); await this.load(); } // sin esperar al aviso del servidor: la línea no «salta» atrás
      this.$('.tr-err').textContent = '';
      return true;
    } catch (e) { this.$('.tr-err').textContent = e.message; this.ctx.toast?.('Cuenta demo', e.message); return false; }
  }
  closePosition(id, fraction = 1) { return this.act((st, t) => E.closePosition(st, id, this.mark(this.replay.symbol), fraction, t), () => this.api('close', { id, fraction })); }
  cancelOrder(id) { return this.act((st) => E.cancelOrder(st, id), () => this.api('cancel', { id })); }
  setTpSl(id, tp, sl) { return this.act((st) => E.setTpSl(st, id, tp, sl), () => this.api('tpsl', { id, tp, sl })); }
  amendOrder(id, change) { return this.act((st) => E.amendOrder(st, id, change), () => this.api('amend', { id, ...change })); }

  async submit(over = {}) {
    const order = {
      symbol: this.symbol(), side: this.side, type: this.type, price: Number(this.$('.f-price').value),
      margin: Number(this.$('.f-margin').value), leverage: Number(this.$('.f-lev').value),
      tp: this.tpslPrice('tp'), sl: this.tpslPrice('sl'), ...over,
    };
    this.$('.tr-err').textContent = '';
    try {
      if (this.replay) {
        const r = E.placeOrder(this.replay.st, order, this.mark(order.symbol), this.replay.pane.bars.at(-1)?.t);
        if (r.error) throw new Error(r.error);
        this.renderAll();
      } else {
        await this.api('order', order);
      }
      this.$('.f-tp').value = '';
      this.$('.f-sl').value = '';
    } catch (e) { this.$('.tr-err').textContent = e.message; }
  }

  /** Orden límite desde el clic derecho del gráfico. */
  quickLimit(side, price, symbol) {
    this.side = side;
    this.type = 'limit';
    if (symbol && symbol !== this.symbol() && !this.replay) this.lastSym = null;
    this.$('.f-price').value = price;
    this.ctx.showPanel?.();
    this.renderForm();
    this.$('.f-margin').focus();
  }

  async onListClick(e) {
    const a = e.target.closest('button')?.dataset.a;
    if (e.target.closest('.tr-clear')) {
      if (!(await confirmBox('¿Borrar todo el historial de operaciones de la cuenta demo?', { title: 'Borrar historial', ok: 'Borrar', danger: true }))) return;
      if (this.replay) { E.clearHistory(this.replay.st); this.renderAll(); } else await this.api('history', null, 'DELETE');
      return;
    }
    const id = e.target.closest('.tr-row')?.dataset.id;
    if (!a || !id) return;
    if (a === 'close' || a === 'half') await this.closePosition(id, a === 'half' ? 0.5 : 1);
    if (a === 'cancel') await this.cancelOrder(id);
  }

  async onListChange(e) {
    const k = e.target.dataset.k;
    const row = e.target.closest('.tr-row');
    if (!k || !row) return;
    await this.setTpSl(row.dataset.id, row.querySelector('[data-k=tp]').value, row.querySelector('[data-k=sl]').value);
  }

  async reset() {
    const v = await ask(this.replay ? 'Reiniciar la cuenta de repetición' : 'Reiniciar la cuenta demo', { label: 'Saldo inicial (USDT)', value: '100', type: 'number', ok: 'Reiniciar' });
    if (v === null) return;
    const initial = Number(v) > 0 ? Number(v) : 100;
    if (this.replay) { E.reset(this.replay.st, initial); this.renderAll(); } else await this.api('reset', { initial });
  }

  notify(events = []) {
    for (const ev of events) {
      if (ev.type === 'close' && ev.reason !== 'Manual' && ev.reason !== 'Orden contraria') {
        this.ctx.toast?.(`${ev.reason} · ${this.name(ev.symbol)}`, `${ev.side === 'long' ? 'LONG' : 'SHORT'} cerrado a ${ev.exit} · PnL ${usd(ev.pnl, 3)} (${pct(ev.roe)})`);
      }
    }
  }

  // ---------- repetición ----------
  onReplay(pane, what, bar) {
    if (what === 'start') {
      if (!this.replay || this.replay.pane !== pane || this.replay.symbol !== pane.symbol) this.replay = { st: E.newAccount(100), symbol: pane.symbol, pane };
      this.renderAll();
    } else if (what === 'step' && this.replay?.pane === pane) {
      const evs = E.onPrice(this.replay.st, pane.symbol, bar.c, bar.t, bar.h, bar.l);
      this.notify(evs);
      this.renderSummary(); this.renderList(true); this.refreshLines();
    } else if (what === 'stop' && this.replay?.pane === pane) {
      const st = this.replay.st;
      if (st.history.length) this.ctx.toast?.('Fin de la repetición', `${st.history.length} operaciones · resultado ${usd(st.balance - st.initial)} USDT (${pct(((st.balance - st.initial) / st.initial) * 100)})`);
      this.replay = null;
      this.renderAll();
    }
  }

  // ---------- líneas en el gráfico ----------
  attach(pane) { const l = new PositionLines(pane, this); this.lines.add(l); return l; }
  refreshLines() { this.lines.forEach((l) => l.refresh()); }
  /** Posiciones y órdenes de un gráfico (la cuenta de repetición solo en su gráfico). */
  itemsFor(pane) {
    const st = this.replay ? (this.replay.pane === pane ? this.replay.st : null) : this.live;
    if (!st || (pane.replay && this.replay?.pane !== pane)) return { positions: [], orders: [], st: null };
    return { positions: st.positions.filter((p) => p.symbol === pane.symbol), orders: st.orders.filter((o) => o.symbol === pane.symbol), st };
  }
}

// ═══════════ Líneas de posiciones y órdenes en el gráfico (interactivas) ═══════════
const FONT = "11px -apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, sans-serif";
const C = { long: '#089981', short: '#f23645', tp: '#26a69a', sl: '#ef5350', order: '#2962FF', liq: '#ff9800', chip: '#1c1c1c', chipFg: '#e3e3e3' };
const DRAGGABLE = ['grab', 'new-tp', 'new-sl'];

class PositionLines {
  constructor(pane, tr) {
    this.pane = pane;
    this.tr = tr;
    this.hits = [];   // zonas clicables del último dibujo (coordenadas del panel de velas)
    this.drag = null; // {kind:'tp'|'sl'|'order', id, item, price, moved, y0}
    const self = this;
    this.prim = {
      attached: ({ requestUpdate }) => { self.req = requestUpdate; },
      detached: () => {},
      updateAllViews: () => {},
      paneViews: () => [{ zOrder: () => 'top', renderer: () => ({ draw: (t) => self.draw(t) }) }],
      priceAxisViews: () => self.axis(),
    };
    pane.candles.attachPrimitive(this.prim);
    // en fase de captura sobre el contenedor del gráfico: llega antes que los dibujos y que el desplazamiento del gráfico
    this.onDown = (e) => this.down(e);
    this.onMove = (e) => this.hover(e);
    this.onMouseDown = (e) => { if (this.swallow) { e.stopPropagation(); e.preventDefault(); } };
    this.onDbl = (e) => { if (this.hitAt(e)) { e.stopPropagation(); e.preventDefault(); } };
    pane.el.addEventListener('pointerdown', this.onDown, true);
    pane.el.addEventListener('mousedown', this.onMouseDown, true);
    pane.el.addEventListener('pointermove', this.onMove, true);
    pane.el.addEventListener('dblclick', this.onDbl, true);
  }
  refresh() { this.req?.(); }
  destroy() {
    this.tr.lines.delete(this);
    this.pane.el.removeEventListener('pointerdown', this.onDown, true);
    this.pane.el.removeEventListener('mousedown', this.onMouseDown, true);
    this.pane.el.removeEventListener('pointermove', this.onMove, true);
    this.pane.el.removeEventListener('dblclick', this.onDbl, true);
  }

  // ---------- niveles ----------
  levels() {
    if (!prefs.tradeLines) return [];
    const { positions, orders, st } = this.tr.itemsFor(this.pane);
    if (!st) return [];
    const out = [];
    const prec = this.pane.precision ?? 2;
    const dr = this.drag;
    const xChip = (act, tip) => (dr ? [] : [{ x: true, bg: C.chip, fg: C.chipFg, act, tip }]);
    for (const p of positions) {
      const mk = this.tr.mark(p.symbol);
      const u = Number.isFinite(mk) ? E.upnl(p, mk) : 0;
      const pj = (x) => { const pr = E.projection(st, p.side, p.entry, p.qty, p.margin, x); return { txt: `${sgn(pr.gross)} USDT (${pct(pr.roe)})`, v: pr.gross }; };
      const dragging = (k) => dr?.id === p.id && dr.kind === k;
      const newChip = (k) => (prefs.tradeDrag && !p[k] && !dragging(k) && !dr ? [{ text: k.toUpperCase(), bg: C.chip, fg: C[k], bold: true, act: `new-${k}`, tip: `Arrastra para poner el ${k === 'tp' ? 'take profit' : 'stop loss'}` }] : []);
      out.push({
        price: p.entry, color: C[p.side], dash: [], w: 2, item: p, kind: 'pos',
        segs: [
          { text: `${p.side === 'long' ? 'LONG' : 'SHORT'} ${p.leverage}x`, bg: C[p.side], fg: '#fff', bold: true },
          { text: `${sgn(u)} USDT (${pct((u / p.margin) * 100)})`, bg: '#fff', fg: u >= 0 ? C.long : C.short, bold: true },
          ...newChip('tp'), ...newChip('sl'),
          ...xChip('close', 'Cerrar la posición a mercado'),
        ],
      });
      for (const k of ['tp', 'sl']) {
        const px = dragging(k) ? dr.price : p[k];
        if (!px) continue;
        const j = pj(px);
        out.push({
          price: px, color: C[k], dash: [6, 4], item: p, kind: k, drag: prefs.tradeDrag, active: dragging(k),
          segs: [{ text: `${k.toUpperCase()} ${usd(px, prec)}`, bg: C[k], fg: '#fff', bold: true, act: 'grab' }, { text: j.txt, bg: '#fff', fg: j.v >= 0 ? C.long : C.short, act: 'grab' },
            ...xChip(`rm-${k}`, `Quitar el ${k.toUpperCase()}`)],
        });
      }
      out.push({ price: p.liq, color: C.liq, dash: [2, 3], kind: 'liq', segs: [{ text: `Liq. ${usd(p.liq, prec)}`, bg: C.liq, fg: '#fff' }] });
    }
    for (const o of orders) {
      const act = dr?.id === o.id && dr.kind === 'order';
      const px = act ? dr.price : o.price;
      out.push({
        price: px, color: C.order, dash: [4, 3], item: o, kind: 'order', drag: prefs.tradeDrag, active: act,
        segs: [{ text: `${o.side === 'buy' ? 'COMPRA' : 'VENTA'} LÍMITE ${o.leverage}x`, bg: C.order, fg: '#fff', bold: true, act: 'grab' }, { text: `${usd(o.margin)} USDT @ ${usd(px, prec)}`, bg: '#fff', fg: C.order, act: 'grab' },
          ...xChip('cancel', 'Cancelar la orden')],
      });
    }
    return out;
  }
  axis() {
    const nf = new Intl.NumberFormat((globalThis.CM_LOCALE || 'es-CO'), { minimumFractionDigits: this.pane.precision ?? 2, maximumFractionDigits: this.pane.precision ?? 2 });
    return this.levels().map((l) => { const y = this.pane.candles.priceToCoordinate(l.price); return y === null ? null : { coordinate: () => y, text: () => nf.format(l.price), textColor: () => '#fff', backColor: () => l.color, visible: () => true, tickVisible: () => true }; }).filter(Boolean);
  }
  draw(target) {
    const lv = this.levels();
    const hits = [];
    this.hits = hits;
    if (!lv.length) return;
    target.useMediaCoordinateSpace(({ context: g, mediaSize }) => {
      g.save();
      g.textBaseline = 'middle';
      const H = 18;
      for (const l of lv) {
        const y = this.pane.candles.priceToCoordinate(l.price);
        if (y === null) continue;
        const yy = Math.round(y) + 0.5;
        g.strokeStyle = l.color; g.lineWidth = l.active ? 2 : l.w ?? 1; g.setLineDash(l.dash);
        g.beginPath(); g.moveTo(0, yy); g.lineTo(mediaSize.width, yy); g.stroke();
        g.setLineDash([]);
        if (l.drag) hits.push({ x0: 0, x1: mediaSize.width, y0: y - 4, y1: y + 4, act: 'grab', l, line: true });
        // etiqueta: segmentos pegados (badge · valor · TP · SL · ✕)
        let x = 8;
        const top = Math.round(y - H / 2);
        for (const s of l.segs) {
          g.font = `${s.bold ? '600 ' : ''}${FONT}`;
          const w = s.x ? 20 : Math.ceil(g.measureText(s.text).width) + 12;
          g.fillStyle = s.bg;
          g.fillRect(x, top, w, H);
          g.strokeStyle = l.color; g.lineWidth = 1;
          g.strokeRect(x + 0.5, top + 0.5, w - 1, H - 1);
          if (s.x) {
            const cx = x + w / 2, cy = top + H / 2;
            g.strokeStyle = s.fg; g.lineWidth = 1.4; g.lineCap = 'round';
            g.beginPath(); g.moveTo(cx - 3.5, cy - 3.5); g.lineTo(cx + 3.5, cy + 3.5); g.moveTo(cx + 3.5, cy - 3.5); g.lineTo(cx - 3.5, cy + 3.5); g.stroke();
          } else { g.fillStyle = s.fg; g.fillText(s.text, x + 6, top + H / 2 + 0.5); }
          if (s.act) hits.push({ x0: x, x1: x + w, y0: top, y1: top + H, act: s.act, l, tip: s.tip });
          x += w - 1;
        }
      }
      g.restore();
    });
  }

  // ---------- interacción ----------
  chartEl() { return this.pane.$('.chart'); }
  local(e) { const r = this.chartEl().getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  hitAt(e) {
    if (!this.hits.length) return null;
    const m = this.local(e);
    const h0 = this.pane.chart.panes()[0]?.getHeight() ?? 0;
    const w = this.chartEl().clientWidth - this.pane.chart.priceScale('right').width();
    if (m.x < 0 || m.y < 0 || m.y > h0 || m.x > w) return null;
    // primero los botones de las etiquetas, después las líneas
    const inside = this.hits.filter((h) => m.x >= h.x0 && m.x <= h.x1 && m.y >= h.y0 && m.y <= h.y1);
    return inside.find((h) => !h.line) ?? inside[0] ?? null;
  }
  hover(e) {
    if (this.drag || e.buttons) return;
    const h = this.hitAt(e);
    const el = this.pane.el;
    el.classList.toggle('tr-hover-x', !!h && !DRAGGABLE.includes(h.act));
    el.classList.toggle('tr-hover-ns', !!h && DRAGGABLE.includes(h.act));
    const tip = h ? h.tip ?? 'Arrastra para mover' : '';
    if (this.chartEl().title !== tip) this.chartEl().title = tip;
  }
  async down(e) {
    if (e.button !== 0 || e.altKey || e.shiftKey) return;
    const h = this.hitAt(e);
    if (!h) return;
    e.stopPropagation();
    e.preventDefault();
    this.swallow = true;
    setTimeout(() => { if (!this.drag) this.swallow = false; }, 0);
    const it = h.l.item;
    const T = this.tr;
    if (h.act === 'close') {
      const mk = T.mark(it.symbol);
      const u = Number.isFinite(mk) ? E.upnl(it, mk) : 0;
      if (!prefs.confirmClose || (await confirmBox(`¿Cerrar el ${it.side === 'long' ? 'LONG' : 'SHORT'} ${it.leverage}x de ${T.name(it.symbol)} a mercado? PnL actual ${sgn(u)} USDT.`, { title: 'Cerrar posición', ok: 'Cerrar', danger: true }))) await T.closePosition(it.id);
      return;
    }
    if (h.act === 'cancel') {
      if (!prefs.confirmClose || (await confirmBox(`¿Cancelar la ${it.side === 'buy' ? 'compra' : 'venta'} límite a ${usd(it.price, T.prec(it.symbol))}?`, { title: 'Cancelar orden', ok: 'Cancelar orden', danger: true }))) await T.cancelOrder(it.id);
      return;
    }
    if (h.act === 'rm-tp' || h.act === 'rm-sl') {
      const k = h.act.slice(3);
      await T.setTpSl(it.id, k === 'tp' ? '' : it.tp ?? '', k === 'sl' ? '' : it.sl ?? '');
      return;
    }
    if (!prefs.tradeDrag) return;
    const kind = h.act === 'new-tp' ? 'tp' : h.act === 'new-sl' ? 'sl' : h.l.kind;
    if (!['tp', 'sl', 'order'].includes(kind)) return;
    this.drag = { kind, id: it.id, item: it, price: h.l.price, moved: false, y0: e.clientY };
    this.pane.el.classList.add('tr-dragging');
    this.chartEl().title = '';
    const prec = this.pane.precision ?? 2;
    const mv = (ev) => {
      ev.stopPropagation();
      const p = this.pane.candles.coordinateToPrice(this.local(ev).y);
      if (p === null || !(p > 0)) return;
      if (Math.abs(ev.clientY - this.drag.y0) > 2) this.drag.moved = true;
      if (!this.drag.moved) return;
      this.drag.price = Number(p.toFixed(prec));
      this.refresh();
    };
    const finish = async (cancel) => {
      removeEventListener('pointermove', mv, true);
      removeEventListener('pointerup', up, true);
      removeEventListener('keydown', key, true);
      this.pane.el.classList.remove('tr-dragging');
      const d = this.drag;
      if (cancel || !d.moved) { this.drag = null; this.swallow = false; this.refresh(); return; }
      // la línea se queda donde se soltó mientras se confirma y se guarda
      await this.commit(d);
      this.drag = null;
      this.swallow = false;
      this.refresh();
    };
    const up = (ev) => { ev.stopPropagation(); finish(false); };
    const key = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); ev.preventDefault(); finish(true); } };
    addEventListener('pointermove', mv, true);
    addEventListener('pointerup', up, true);
    addEventListener('keydown', key, true);
  }
  /** Aplica el arrastre. Si el nivel se dispararía al instante, pregunta antes. */
  async commit(d) {
    const T = this.tr, it = d.item, mk = T.mark(it.symbol), px = d.price;
    const f = (x) => usd(x, T.prec(it.symbol));
    if (d.kind === 'order') {
      const fills = Number.isFinite(mk) && (it.side === 'buy' ? px >= mk : px <= mk);
      if (fills && !(await confirmBox(`La ${it.side === 'buy' ? 'compra' : 'venta'} límite a ${f(px)} queda ${it.side === 'buy' ? 'por encima' : 'por debajo'} del precio actual (${f(mk)}) y se ejecutaría enseguida. ¿Continuar?`, { title: 'Mover orden', ok: 'Mover' }))) return;
      await T.amendOrder(it.id, { price: px });
      return;
    }
    const long = it.side === 'long';
    const triggers = Number.isFinite(mk) && (d.kind === 'tp' ? (long ? px <= mk : px >= mk) : (long ? px >= mk : px <= mk));
    if (triggers && !(await confirmBox(`El ${d.kind.toUpperCase()} a ${f(px)} ya está superado por el precio actual (${f(mk)}): la posición se cerraría enseguida. ¿Continuar?`, { title: d.kind === 'tp' ? 'Take profit' : 'Stop loss', ok: 'Aplicar' }))) return;
    await T.setTpSl(it.id, d.kind === 'tp' ? px : it.tp ?? '', d.kind === 'sl' ? px : it.sl ?? '');
  }
}
