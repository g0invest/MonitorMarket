// Alertas (cliente): panel, diálogo de crear/editar, avisos (ventana + sonido + notificación de Windows)
// y líneas de alerta en el gráfico. Las alertas se evalúan en el servidor (funcionan con la app cerrada).
import { TF_MS, tfLabel } from './time.js';
import { DrawingStore } from './drawings.js';
import { wireTabs, confirmBox } from './dialog.js';

// Fuente «LBANK» en las alertas de precio: solo en la edición personal (la pública vigila el exchange del gráfico)
let SRC_LBANK = '';

const OPS = {
  price: [['cross', 'Cruza'], ['cross_up', 'Cruza al alza'], ['cross_down', 'Cruza a la baja'], ['above', 'Por encima de'], ['below', 'Por debajo de']],
  line: [['cross', 'Cruza'], ['cross_up', 'Cruza al alza'], ['cross_down', 'Cruza a la baja'], ['above', 'Por encima de'], ['below', 'Por debajo de']],
  rect: [['enter', 'Entra en la zona'], ['exit', 'Sale de la zona']],
  vline: [['time', 'Llega la hora de la línea']],
};
const TRIGGERS = [['once', 'Solo una vez'], ['bar', 'Una vez por vela'], ['close', 'Una vez al cierre de la vela'], ['minute', 'Una vez por minuto']];
const TYPE_NAMES = { hline: 'Horizontal', hray: 'Rayo', vline: 'Vertical', trend: 'Tendencia', arrow: 'Flecha', rect: 'Rectángulo', fib: 'Fibonacci', channel: 'Canal paralelo', pricerange: 'Rango de precios', daterange: 'Rango de velas', datepricerange: 'Rango de fechas y precios' };
const plain = (id) => id.replace(/^\w+:/, '');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

export class Alerts {
  /** @param {{feed:any, meta:(s:string)=>any, display:(m:any)=>string, current:()=>any, timeframes:()=>string[], panes:()=>any[]}} ctx */
  constructor(panelEl, ctx) {
    this.el = panelEl;
    this.ctx = ctx;
    this.list = [];
    this.catalog = [];
    this.tab = 'alerts';
    panelEl.innerHTML = `
      <div class="al-head">
        <div class="al-tabs"><button data-t="alerts" class="on">Alertas</button><button data-t="log">Registro</button></div>
        <span class="spacer"></span>
        <button class="al-ib al-new" title="Crear alerta (Alt+A)"><svg viewBox="0 0 20 20"><path d="M10 4v12M4 10h12"/></svg></button>
        <button class="al-ib al-cfg" title="Avisos: ventana, sonido, Windows, Telegram, webhook"><svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="2.6"/><path d="M10 2.5v2.2M10 15.3v2.2M2.5 10h2.2M15.3 10h2.2M4.7 4.7l1.6 1.6M13.7 13.7l1.6 1.6M4.7 15.3l1.6-1.6M13.7 6.3l1.6-1.6"/></svg></button>
      </div>
      <ul class="al-list"></ul>
      <div class="al-logwrap" hidden>
        <div class="al-logbar"><span class="muted al-logn"></span><span class="spacer"></span><button class="al-clear" title="Vaciar el registro">Vaciar</button></div>
        <ul class="al-log"></ul>
      </div>`;
    this.$ = (s) => panelEl.querySelector(s);
    this.$('.al-tabs').onclick = (e) => {
      const t = e.target.closest('button')?.dataset.t;
      if (!t) return;
      this.tab = t;
      this.$('.al-tabs').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
      this.$('.al-list').hidden = t !== 'alerts';
      this.$('.al-logwrap').hidden = t !== 'log';
    };
    this.$('.al-new').onclick = () => this.open({});
    this.$('.al-cfg').onclick = () => this.openSettings();
    this.$('.al-clear').onclick = async () => { if (await confirmBox('¿Vaciar el registro de alertas disparadas?', { title: 'Vaciar registro', ok: 'Vaciar', danger: true })) { await fetch('/api/alerts/log', { method: 'DELETE' }); this.loadLog(); } };
    this.$('.al-list').onclick = (e) => this.onListClick(e);
    ctx.feed.on('alert', (m) => this.onFired(m));
    ctx.feed.on('alerts-changed', () => this.load());
    this.load();
    this.toasts = document.createElement('div');
    this.toasts.className = 'toasts';
    document.body.append(this.toasts);
  }

  async load() {
    try {
      const r = await (await fetch('/api/alerts')).json();
      this.list = r.alerts ?? [];
      this.catalog = r.catalog ?? [];
    } catch {}
    this.render();
    this.loadLog();
    this.ctx.panes().forEach((p) => p.alertLines?.refresh());
  }
  async loadLog() {
    try {
      const log = await (await fetch('/api/alerts/log')).json();
      this.$('.al-tabs [data-t=log]').textContent = `Registro${log.length ? ` (${Math.min(log.length, 99)}${log.length > 99 ? '+' : ''})` : ''}`;
      this.$('.al-logn').textContent = log.length ? `${log.length} disparos` : '';
      this.$('.al-log').innerHTML = log.slice(0, 80).map((x) => `<li><div class="al-lt"><b>${esc(x.title)}</b><time>${new Date(x.time).toLocaleString((globalThis.CM_LOCALE || 'es-CO'), { hour12: false, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</time></div>${x.text && x.text !== x.title ? `<small>${esc(x.text).replace(/\n/g, '<br>')}</small>` : ''}</li>`).join('') || '<li class="empty">Sin disparos todavía</li>';
    } catch {}
  }

  /** Alertas de precio y de líneas de un símbolo (para dibujarlas en el gráfico). */
  levelsFor(symbol) {
    const out = [];
    for (const a of this.list) {
      if (!a.active || a.symbol !== symbol) continue;
      if (a.kind === 'price' && a.source !== 'lbank') out.push({ price: a.value, a });
    }
    return out;
  }

  describe(a) {
    const m = this.ctx.meta(a.symbol);
    const sym = m ? this.ctx.display(m) : a.symbol;
    const op = (arr) => (arr.find((o) => o[0] === a.op) ?? [, a.op])[1];
    let cond;
    if (a.kind === 'price') cond = `${a.source === 'lbank' ? 'Precio LBANK' : 'Precio'} · ${op(OPS.price)} ${a.value}`;
    else if (a.kind === 'drawing') cond = `${TYPE_NAMES[a.drawingType] ?? 'Dibujo'}${a.drawingText ? ` «${a.drawingText}»` : ''}${a.fibLevel !== undefined && a.drawingType === 'fib' ? ` ${a.fibLevel}` : ''} · ${op([...OPS.line, ...OPS.rect, ...OPS.vline])}`;
    else {
      const ind = this.catalog.find((c) => c.id === a.indicator);
      cond = `${ind?.title ?? a.indicator} · ${ind?.events.find((e) => e.id === a.event)?.label ?? a.event}`;
    }
    return { sym, cond, trig: (TRIGGERS.find((t) => t[0] === a.trigger) ?? [, a.trigger])[1] };
  }

  render() {
    const ic = { pause: '<path d="M7 5v10M13 5v10"/>', play: '<path d="M7 5l8 5-8 5z"/>', edit: '<path d="M4 16l1-4 8-8 3 3-8 8z"/>', del: '<path d="M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11"/>' };
    const svg = (k) => `<svg viewBox="0 0 20 20">${ic[k]}</svg>`;
    const act = this.list.filter((a) => a.active).length;
    this.$('.al-tabs [data-t=alerts]').textContent = `Alertas${this.list.length ? ` (${act}/${this.list.length})` : ''}`;
    this.$('.al-list').innerHTML = this.list.map((a) => {
      const d = this.describe(a);
      const m = this.ctx.meta(a.symbol);
      const st = a.status ? 'warn' : a.active ? 'on' : 'off';
      return `<li data-id="${a.id}" class="${a.active ? '' : 'off'}">
        <span class="al-dot ${st}" title="${a.status ? esc(a.status) : a.active ? 'Activa' : 'Pausada'}"></span>
        ${m && this.ctx.iconUrl ? `<img class="al-ico" src="${this.ctx.iconUrl(m)}" alt="">` : '<span class="al-ico"></span>'}
        <div class="al-body">
          <div class="al-l1"><b>${esc(d.sym)}</b><span class="muted">, ${tfLabel(a.tf)}</span>${a.name ? `<span class="al-name">${esc(a.name)}</span>` : ''}</div>
          <div class="al-l2">${esc(d.cond)}</div>
          <div class="al-l3">${esc(d.trig)}${a.fired ? ` · ${a.fired} disparo${a.fired > 1 ? 's' : ''}` : ''}${a.status ? ` · <i>${esc(a.status)}</i>` : ''}</div>
        </div>
        <div class="al-acts"><button data-a="toggle" title="${a.active ? 'Pausar' : 'Reactivar'}">${svg(a.active ? 'pause' : 'play')}</button><button data-a="edit" title="Editar">${svg('edit')}</button><button data-a="del" title="Eliminar">${svg('del')}</button></div></li>`;
    }).join('') || '<li class="empty"><b>Sin alertas</b><span>Crea una con ＋, Alt+A, clic derecho en el gráfico o en un dibujo, o con 🔔 en un indicador.</span></li>';
  }

  async onListClick(e) {
    const b = e.target.closest('button[data-a]');
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    const a = this.list.find((x) => x.id === li.dataset.id);
    if (!a) return;
    if (!b) { this.ctx.goto?.(a.symbol, a.tf); return; }
    if (b.dataset.a === 'toggle') await this.save({ ...a, active: !a.active }, a.id);
    else if (b.dataset.a === 'edit') this.open(a, a.id);
    else if (b.dataset.a === 'del' && await confirmBox('¿Eliminar esta alerta?', { title: 'Eliminar alerta', ok: 'Eliminar', danger: true })) { await fetch(`/api/alerts/${a.id}`, { method: 'DELETE' }); this.load(); }
  }

  async save(body, id) {
    const r = await fetch(id ? `/api/alerts/${id}` : '/api/alerts', { method: id ? 'PUT' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'no se pudo guardar');
    await this.load();
    return j;
  }

  // ---------- disparos ----------
  onFired(m) {
    const e = m.entry;
    if (m.app !== false) this.toast(e.title, e.text);
    if (m.sound !== false) ding();
    if (m.desktop !== false && 'Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
      try { new Notification(`MonitorMarket · ${e.title}`, { body: e.text, tag: e.id, requireInteraction: true }); } catch {}
    }
    this.loadLog();
  }

  toast(title, text) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.innerHTML = `<div class="t-head">🔔 <b>${esc(title)}</b><button title="Cerrar">✕</button></div>${text && text !== title ? `<div class="t-body">${esc(text).replace(/\n/g, '<br>')}</div>` : ''}`;
    t.querySelector('button').onclick = () => t.remove();
    this.toasts.prepend(t);
    while (this.toasts.children.length > 5) this.toasts.lastChild.remove();
    setTimeout(() => t.classList.add('fade'), 25_000);
    setTimeout(() => t.remove(), 26_000);
  }

  // ---------- diálogo ----------
  /** preset: {symbol, tf, kind, value, drawingId, indicator, event, inputs, ...} o una alerta existente (editar). */
  open(preset, editId) {
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
    const p = this.ctx.current();
    const a = {
      symbol: p?.symbol ?? 'BTCUSDT', tf: p?.tf ?? '15m', kind: 'price', source: 'exchange', op: 'cross', trigger: 'once',
      value: p?.bars.at(-1)?.c ?? '', message: '', note: '', name: '', expires: null,
      notify: { app: true, sound: true, windows: true, telegram: false, webhook: false }, webhookUrl: '', webhookBody: '',
      ...preset,
    };
    if (preset.kind === 'indicator' && !preset.trigger) a.trigger = 'close';
    const back = document.createElement('div');
    back.className = 'modal';
    const m0 = this.ctx.meta(a.symbol);
    const NOTIF = [
      ['app', 'Ventana emergente', 'Aviso dentro de MonitorMarket'],
      ['sound', 'Sonido', 'Dos tonos cortos'],
      ['windows', 'Notificación de Windows', 'También con la app cerrada (el servidor sigue vigilando)'],
      ['telegram', 'Telegram', 'Al bot configurado en ⚙ de Alertas'],
      ['webhook', 'Webhook', 'Misma URL y cuerpo que en TradingView'],
    ];
    const VARS = ['ticker', 'interval', 'close', 'price', 'level', 'exchange', 'event', 'direction', 'time', 'name'];
    back.innerHTML = `<div class="dialog alert-dlg">
      <div class="dialog-head"><b>${editId ? 'Editar alerta' : 'Crear alerta'} <span class="dlg-sub f-title">${esc(m0 ? this.ctx.display(m0) : a.symbol)}</span></b><span class="spacer"></span><button class="x">✕</button></div>
      <div class="dlg-tabs"><button data-tab="set" class="on">Ajustes</button><button data-tab="msg">Mensaje</button><button data-tab="notif">Notificaciones <i class="n-count"></i></button></div>
      <div class="settings-body">
        <div data-panel="set">
          <div class="set-row"><label>Símbolo</label><div class="set-ctl"><input class="f-symbol grow" list="al-syms" value="${esc(a.symbol)}" spellcheck="false"><select class="f-tf">${this.ctx.timeframes().map((t) => `<option value="${t}" ${t === a.tf ? 'selected' : ''}>${tfLabel(t)}</option>`).join('')}</select></div></div>
          <div class="set-row"><label>Condición</label><div class="set-ctl"><div class="seg f-kind-seg"><button data-v="price">Precio</button><button data-v="drawing">Dibujo</button><button data-v="indicator">Indicador</button></div></div></div>
          <select class="f-kind" hidden><option value="price"></option><option value="drawing"></option><option value="indicator"></option></select>
          <div class="k-price">
            ${SRC_LBANK ? `<div class="set-row"><label>Precio de</label><div class="set-ctl"><select class="f-source grow"><option value="exchange">El exchange del gráfico</option>${SRC_LBANK}</select></div></div>` : ''}
            <div class="set-row"><label></label><div class="set-ctl"><select class="f-op-price grow">${OPS.price.map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><input class="f-value" type="number" step="any" value="${esc(a.value)}"></div></div>
          </div>
          <div class="k-drawing">
            <div class="set-row"><label>Dibujo</label><div class="set-ctl"><select class="f-drawing grow"></select></div></div>
            <div class="set-row f-fibrow"><label>Nivel</label><div class="set-ctl"><select class="f-fib grow"></select></div></div>
            <div class="set-row"><label></label><div class="set-ctl"><select class="f-op-draw grow"></select></div></div>
          </div>
          <div class="k-indicator">
            <div class="set-row"><label>Indicador</label><div class="set-ctl"><select class="f-ind grow">${this.catalog.map((c) => `<option value="${c.id}">${esc(c.title)}</option>`).join('')}</select></div></div>
            <div class="set-row"><label>Evento</label><div class="set-ctl"><select class="f-event grow"></select></div></div>
          </div>
          <div class="set-sep"></div>
          <div class="set-row top"><label>Disparador</label><div class="set-ctl"><div class="opt-list f-trigger-list">${TRIGGERS.map(([k, v]) => `<button data-v="${k}">${v}</button>`).join('')}</div></div></div>
          <select class="f-trigger" hidden>${TRIGGERS.map(([k]) => `<option value="${k}" ${k === a.trigger ? 'selected' : ''}>${k}</option>`).join('')}</select>
          <div class="set-row"><label>Vencimiento</label><div class="set-ctl"><input class="f-expires grow" type="datetime-local" value="${a.expires ? toLocalInput(a.expires) : ''}"><button class="lnk f-noexp" title="Quitar el vencimiento">Sin vencimiento</button></div></div>
        </div>
        <div data-panel="msg" hidden>
          <div class="set-col"><label>Nombre de la alerta</label><input class="f-name" value="${esc(a.name)}" placeholder="Opcional"></div>
          <div class="set-col"><label>Mensaje</label><textarea class="f-message" rows="4" placeholder="Vacío = descripción automática">${esc(a.message)}</textarea>
            <div class="var-chips">${VARS.map((v) => `<button data-var="${v}" title="Insertar {{${v}}}">{{${v}}}</button>`).join('')}</div></div>
          <div class="set-col"><label>¿Qué hacer cuando salte?</label><textarea class="f-note" rows="3" placeholder="Recordatorio: para qué esperas esta alerta y qué hacer">${esc(a.note)}</textarea></div>
        </div>
        <div data-panel="notif" hidden>
          ${NOTIF.map(([k, t, d]) => `<label class="notif-row"><input type="checkbox" class="n-${k}" ${a.notify[k] ? 'checked' : ''}><span><b>${t}</b><small>${d}</small></span></label>`).join('')}
          <div class="k-webhook">
            <div class="set-col"><label>URL del webhook</label><input class="f-wurl" value="${esc(a.webhookUrl)}" placeholder="https://…"></div>
            <div class="set-col"><label>Cuerpo (JSON o texto)</label><textarea class="f-wbody" rows="4" placeholder='{"chat_id": "…", "text": "{{ticker}} {{interval}} · {{close}}"}'>${esc(a.webhookBody)}</textarea></div>
          </div>
        </div>
      </div>
      <div class="settings-foot"><div class="err"></div><span class="spacer"></span><button class="cancel">Cancelar</button><button class="ok">${editId ? 'Guardar' : 'Crear'}</button></div>
    </div>`;
    document.body.append(back);
    const $ = (s) => back.querySelector(s);
    // datalist de símbolos (los de las listas y del gráfico)
    const dl = document.createElement('datalist');
    dl.id = 'al-syms';
    dl.innerHTML = [...new Set([a.symbol, ...this.ctx.panes().map((x) => x.symbol)])].map((s) => `<option value="${s}">`).join('');
    back.append(dl);

    $('.f-kind').value = a.kind;
    if ($('.f-source')) $('.f-source').value = a.source;
    $('.f-op-price').value = a.kind === 'price' ? a.op : 'cross';
    const fillDrawings = () => {
      const list = DrawingStore.list(plain($('.f-symbol').value.trim().toUpperCase())).filter((d) => TYPE_NAMES[d.type]); // sin pincel, flecha de secuencia ni triángulo
      $('.f-drawing').innerHTML = list.length
        ? list.map((d) => `<option value="${d.id}" ${d.id === a.drawingId ? 'selected' : ''}>${TYPE_NAMES[d.type]}${d.text ? ` «${esc(d.text)}»` : ''} · ${d.points.map((q) => q.p).join(' → ')}</option>`).join('')
        : '<option value="">(sin dibujos en este símbolo)</option>';
      syncDrawing();
    };
    const syncDrawing = () => {
      const d = DrawingStore.list(plain($('.f-symbol').value.trim().toUpperCase())).find((x) => x.id === $('.f-drawing').value);
      const ops = !d ? OPS.line : ['rect', 'channel', 'pricerange', 'daterange', 'datepricerange'].includes(d.type) ? OPS.rect : d.type === 'vline' ? OPS.vline : OPS.line;
      $('.f-op-draw').innerHTML = ops.map(([k, v]) => `<option value="${k}" ${k === a.op ? 'selected' : ''}>${v}</option>`).join('');
      $('.f-fibrow').hidden = d?.type !== 'fib';
      if (d?.type === 'fib') $('.f-fib').innerHTML = d.levels.filter((l) => l.visible).sort((x, y) => x.coeff - y.coeff).map((l) => `<option value="${l.coeff}" ${l.coeff === a.fibLevel ? 'selected' : ''}>${l.coeff}</option>`).join('');
    };
    const fillEvents = () => {
      const ind = this.catalog.find((c) => c.id === $('.f-ind').value);
      $('.f-event').innerHTML = (ind?.events ?? []).map((e) => `<option value="${e.id}" ${e.id === a.event ? 'selected' : ''}>${esc(e.label)}</option>`).join('');
    };
    const syncKind = () => {
      const k = $('.f-kind').value;
      $('.k-price').hidden = k !== 'price';
      $('.k-drawing').hidden = k !== 'drawing';
      $('.k-indicator').hidden = k !== 'indicator';
      $('.k-webhook').hidden = !$('.n-webhook').checked;
    };
    if (a.indicator) $('.f-ind').value = a.indicator;
    wireTabs(back);
    const segSync = () => {
      back.querySelectorAll('.f-kind-seg button').forEach((b) => b.classList.toggle('on', b.dataset.v === $('.f-kind').value));
      back.querySelectorAll('.f-trigger-list button').forEach((b) => b.classList.toggle('on', b.dataset.v === $('.f-trigger').value));
      const n = back.querySelectorAll('[data-panel=notif] input[type=checkbox]:checked').length;
      $('.n-count').textContent = n ? String(n) : '';
    };
    back.querySelectorAll('.f-kind-seg button').forEach((b) => { b.onclick = () => { $('.f-kind').value = b.dataset.v; syncKind(); segSync(); }; });
    back.querySelectorAll('.f-trigger-list button').forEach((b) => { b.onclick = () => { $('.f-trigger').value = b.dataset.v; segSync(); }; });
    back.querySelectorAll('[data-panel=notif] input[type=checkbox]').forEach((c) => c.addEventListener('change', () => { syncKind(); segSync(); }));
    $('.f-noexp').onclick = () => { $('.f-expires').value = ''; };
    back.querySelectorAll('.var-chips button').forEach((b) => {
      b.onclick = () => {
        const t = $('.f-message'), ins = `{{${b.dataset.var}}}`, i = t.selectionStart ?? t.value.length;
        t.value = t.value.slice(0, i) + ins + t.value.slice(t.selectionEnd ?? i);
        t.focus(); t.selectionStart = t.selectionEnd = i + ins.length;
      };
    });
    $('.f-symbol').addEventListener('input', () => { const v = $('.f-symbol').value.trim().toUpperCase(); const m = this.ctx.meta(v); $('.f-title').textContent = m ? this.ctx.display(m) : v; });
    $('.f-symbol').onchange = () => { DrawingStore.load(plain($('.f-symbol').value.trim().toUpperCase())).then(fillDrawings); };
    $('.f-drawing').onchange = syncDrawing;
    $('.f-ind').onchange = fillEvents;
    DrawingStore.load(plain(a.symbol)).then(fillDrawings);
    fillEvents();
    syncKind();
    segSync();

    const close = () => back.remove();
    $('.x').onclick = close;
    $('.cancel').onclick = close;
    back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
    back.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    $('.ok').onclick = async () => {
      const k = $('.f-kind').value;
      const sym = $('.f-symbol').value.trim().toUpperCase();
      const body = {
        ...(editId ? a : {}), symbol: sym, tf: $('.f-tf').value, kind: k, trigger: $('.f-trigger').value,
        name: $('.f-name').value.trim(), message: $('.f-message').value, note: $('.f-note').value,
        expires: $('.f-expires').value ? new Date($('.f-expires').value).getTime() : null,
        notify: { app: $('.n-app').checked, sound: $('.n-sound').checked, windows: $('.n-windows').checked, telegram: $('.n-telegram').checked, webhook: $('.n-webhook').checked },
        webhookUrl: $('.f-wurl').value.trim(), webhookBody: $('.f-wbody').value, active: true,
      };
      if (k === 'price') Object.assign(body, { source: $('.f-source')?.value ?? 'exchange', op: $('.f-op-price').value, value: Number($('.f-value').value) });
      if (k === 'drawing') {
        const d = DrawingStore.list(plain(sym)).find((x) => x.id === $('.f-drawing').value);
        Object.assign(body, { drawingId: d?.id, drawingType: d?.type, drawingText: d?.text ?? '', op: $('.f-op-draw').value, fibLevel: d?.type === 'fib' ? Number($('.f-fib').value) : undefined, source: 'exchange' });
      }
      if (k === 'indicator') {
        const indId = $('.f-ind').value;
        const inst = this.ctx.panes().find((x) => x.symbol === sym)?.inds.find((x) => x.def.id === indId) ?? this.ctx.current()?.inds.find((x) => x.def.id === indId);
        Object.assign(body, { indicator: indId, event: $('.f-event').value, inputs: preset.inputs ?? inst?.inputs ?? {} });
      }
      try { await this.save(body, editId); close(); }
      catch (e) { $('.err').textContent = e.message; }
    };
  }

  async openSettings() {
    const s = await (await fetch('/api/alerts/settings')).json();
    const back = document.createElement('div');
    back.className = 'modal';
    back.innerHTML = `<div class="dialog alert-dlg small">
      <div class="dialog-head"><b>Avisos de alertas</b><span class="spacer"></span><button class="x">✕</button></div>
      <div class="settings-body">
        <label class="notif-row"><input type="checkbox" class="w" ${s.windows ? 'checked' : ''}><span><b>Notificación de Windows</b><small>Cuando MonitorMarket está cerrado (el servidor sigue vigilando)</small></span></label>
        <div class="set-sep"></div>
        <div class="set-title">Telegram</div>
        <div class="set-col"><label>Token del bot</label><input class="tok" type="password" placeholder="${s.telegram.hasToken ? '•••••• (guardado; escribe para cambiarlo)' : '123456:ABC…'}"></div>
        <div class="set-col"><label>Chat ID</label><input class="chat" value="${esc(s.telegram.chat)}"></div>
        <div class="hint">El token se guarda solo en este PC (data/state/alertsettings.json). Es el mismo bot al que envían tus webhooks de TradingView.</div>
        <div class="res"></div>
      </div>
      <div class="settings-foot"><button class="test">Enviar prueba</button><span class="spacer"></span><button class="cancel">Cancelar</button><button class="ok">Guardar</button></div></div>`;
    document.body.append(back);
    const $ = (q) => back.querySelector(q);
    const close = () => back.remove();
    $('.x').onclick = close;
    $('.cancel').onclick = close;
    back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
    const store = () => fetch('/api/alerts/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ windows: $('.w').checked, telegram: { chat: $('.chat').value.trim(), token: $('.tok').value.trim() || undefined } }) });
    $('.ok').onclick = async () => { await store(); close(); };
    $('.test').onclick = async () => {
      await store();
      const r = await (await fetch('/api/alerts/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ telegram: !!$('.chat').value.trim(), windows: false }) })).json();
      $('.res').textContent = r.telegram ? `Telegram: ${r.telegram === 'ok' ? '✓ enviado' : r.telegram}` : 'Prueba enviada a la ventana.';
    };
  }
}

/** Líneas de alertas de precio en el gráfico (punteadas, con 🔔 en la escala). */
export class AlertLines {
  constructor(pane, alerts) {
    this.pane = pane;
    this.alerts = alerts;
    const self = this;
    this.prim = {
      attached: ({ requestUpdate }) => { self.req = requestUpdate; },
      detached: () => {},
      updateAllViews: () => {},
      paneViews: () => [{ zOrder: () => 'top', renderer: () => ({ draw: (t) => self.draw(t) }) }],
      priceAxisViews: () => self.levels().map((l) => ({ coordinate: () => l.y, text: () => `🔔 ${l.text}`, textColor: () => '#131313', backColor: () => '#FF9800', visible: () => true, tickVisible: () => true })),
    };
    pane.candles.attachPrimitive(this.prim);
  }
  refresh() { this.req?.(); }
  levels() {
    const prec = this.pane.precision ?? 2;
    const nf = new Intl.NumberFormat((globalThis.CM_LOCALE || 'es-CO'), { minimumFractionDigits: prec, maximumFractionDigits: prec });
    return this.alerts.levelsFor(this.pane.symbol).map((l) => ({ y: this.pane.candles.priceToCoordinate(l.price), text: nf.format(l.price) })).filter((l) => l.y !== null);
  }
  draw(target) {
    const lv = this.levels();
    if (!lv.length) return;
    target.useMediaCoordinateSpace(({ context: g, mediaSize }) => {
      g.save();
      g.strokeStyle = 'rgba(255,152,0,0.8)';
      g.lineWidth = 1;
      g.setLineDash([2, 3]);
      for (const l of lv) { g.beginPath(); g.moveTo(0, Math.round(l.y) + 0.5); g.lineTo(mediaSize.width, Math.round(l.y) + 0.5); g.stroke(); }
      g.restore();
    });
  }
}

/** Sonido corto de aviso (dos tonos), sin archivos. */
let actx = null;
function ding() {
  try {
    actx ??= new AudioContext();
    const now = actx.currentTime;
    [[880, 0], [1320, 0.16]].forEach(([f, t0]) => {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, now + t0);
      g.gain.exponentialRampToValueAtTime(0.25, now + t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + t0 + 0.35);
      o.connect(g).connect(actx.destination);
      o.start(now + t0); o.stop(now + t0 + 0.4);
    });
  } catch {}
}

function toLocalInput(ms) {
  const d = new Date(ms);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
