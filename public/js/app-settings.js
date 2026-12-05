// Configuración de MonitorMarket, con menú lateral: General · Gráfico · Mercados · Mi cuenta · Trading · Servicios y APIs ·
// Acerca de (con «Invítame a un café»).
import { mountInputs } from './settings.js';
import { wireTabs, confirmBox } from './dialog.js';
import { prefs, setPref } from './prefs.js';
import { setChartTimeZone } from './time.js';
import { VERSION, OFFICIAL } from './version.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const PC_TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return ''; } })();
const ZONES = ['UTC', 'America/Bogota', 'America/Mexico_City', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'America/Sao_Paulo', 'America/Argentina/Buenos_Aires',
  'Europe/London', 'Europe/Madrid', 'Europe/Berlin', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Hong_Kong', 'Asia/Tokyo', 'Australia/Sydney'];
const offLabel = (tz) => {
  try {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz || undefined, timeZoneName: 'shortOffset' }).formatToParts(new Date()).find((x) => x.type === 'timeZoneName')?.value ?? '';
    return p.replace('GMT', 'UTC') || 'UTC';
  } catch { return ''; }
};

/** Wallets de donación (las mismas de la app móvil). */
const WALLETS = [
  { id: 'sol', coin: 'SOL', title: 'Solana', network: 'Red Solana', accepts: 'SOL', address: '6uSWTzKc2jRGtGSEFAD2nVhwTx4pnLxxdwDVyHFbd8Yh' },
  { id: 'bnb', coin: 'BNB', title: 'BNB Chain', network: 'BNB Chain (BEP-20)', accepts: 'BNB, USDT o USDC', address: '0x9565A5C3Cb36A1CCfaEf7AE9283e7881F6079E13' },
];

/** Secciones: [id, título, icono (SVG 24×24), descripción corta] */
const SECTIONS = [
  ['general', 'General', '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>', 'Idioma, hora, multigráfico y buscador'],
  ['chart', 'Gráfico', '<path d="M4 20V4M4 20h16"/><path d="M8 15v-4M8 11h0M12 16V8M16 13V6M20 11V9"/>', 'Velas, colores, escalas y líneas de precio'],
  ['markets', 'Mercados', '<path d="M3 17l5-5 4 4 8-8"/><path d="M15 8h5v5"/>', 'Fuentes de datos y exchanges'],
  ['account', 'Mi cuenta', '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>', 'Conecta tu exchange (solo lectura)'],
  ['trading', 'Trading', '<path d="M7 4v16M17 4v16"/><rect x="4.5" y="8" width="5" height="7" rx="1"/><rect x="14.5" y="6" width="5" height="9" rx="1"/>', 'Cuenta demo y líneas en el gráfico'],
  ['apis', 'Servicios y APIs', '<path d="M9 7H6a3 3 0 0 0 0 6h3M15 7h3a3 3 0 0 1 0 6h-3M8 10h8"/><path d="M12 17v3"/>', 'Agenda, Telegram, IA y otras claves'],
  ['about', 'Acerca de', '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>', 'Versión, licencia, seguridad y donaciones'],
];

/**
 * @param {{tab?:string, chart:{inputs:any[], values:()=>object, onChange:(v:object)=>void, defaults:object}, toast:(t:string,x?:string)=>void}} o
 */
export function openAppSettings(o) {
  document.querySelector('.dialog.app-cfg')?.closest('.modal')?.remove();
  const back = document.createElement('div');
  back.className = 'modal';
  back.innerHTML = `<div class="dialog app-cfg">
    <div class="dialog-head"><b>Configuración</b><span class="spacer"></span><button class="x">✕</button></div>
    <div class="cfg-wrap">
      <nav class="dlg-tabs cfg-nav">${SECTIONS.map(([k, l, ico]) => `<button data-tab="${k}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ico}</svg><span>${l}</span></button>`).join('')}</nav>
      <div class="settings-body cfg-body">${SECTIONS.map(([k, l, , d]) => `<div data-panel="${k}"><div class="cfg-title"><b>${l}</b><span class="muted">${d}</span></div><div class="cfg-in"></div></div>`).join('')}</div>
    </div>
    <div class="settings-foot"><span class="cfg-note muted"></span><span class="spacer"></span><button class="ok">Cerrar</button></div>
  </div>`;
  document.body.append(back);
  const $ = (s) => back.querySelector(s);
  const close = () => back.remove();
  $('.x').onclick = close;
  $('.ok').onclick = close;
  back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });

  const panel = (k) => $(`[data-panel=${k}] .cfg-in`);
  renderGeneral(panel('general'));
  renderTrading(panel('trading'));
  // Gráfico: el mismo formulario que antes abría ⚙, aplicado en vivo
  const cur = { ...o.chart.values() };
  const chartBox = panel('chart');
  const render = mountInputs(chartBox, { inputs: o.chart.inputs }, cur, (id, v) => { cur[id] = v; o.chart.onChange({ ...cur }); });
  const reset = document.createElement('button');
  reset.className = 'lnk cfg-reset';
  reset.textContent = 'Valores predeterminados';
  reset.onclick = () => { Object.assign(cur, o.chart.defaults); o.chart.onChange({ ...cur }); render(); chartBox.append(reset); };
  chartBox.append(reset);
  const loaded = new Map(); // pestaña → promesa de su contenido (se cargan al abrirlas)
  const LAZY = { apis: renderApis, markets: renderMarkets, account: renderAccount };
  const NOTES = {
    apis: 'Las claves se guardan solo en este PC y solo se envían a su propio servicio.',
    chart: 'Los cambios se aplican al instante en todos los gráficos.',
    account: 'Solo lectura: la app no puede operar, cancelar ni retirar con estas claves.',
    markets: 'Los datos públicos no necesitan cuenta ni clave.',
  };
  const show = wireTabs(back, (k) => {
    $('.cfg-note').textContent = NOTES[k] ?? '';
    if (LAZY[k] && !loaded.has(k)) loaded.set(k, LAZY[k](panel(k), o.toast));
    localStorage.setItem('cm.cfgTab', k);
  });
  renderAbout(panel('about'), o.toast);
  const want = o.tab ?? localStorage.getItem('cm.cfgTab') ?? 'general';
  show(SECTIONS.some(([k]) => k === want) ? want : 'general');
  // p. ej. desde el asistente IA: baja directo a la tarjeta de ese servicio y deja el cursor en su clave
  if (o.focus) Promise.resolve(loaded.get(want)).then(() => {
    const c = back.isConnected && back.querySelector(`.api-card[data-id="${o.focus}"]`);
    if (!c) return;
    c.scrollIntoView({ block: 'center' });
    c.classList.add('flash');
    setTimeout(() => c.classList.remove('flash'), 1800);
    c.querySelector('input[type="password"], input')?.focus({ preventScroll: true });
  });
}

// ---------- General ----------
function renderGeneral(box) {
  const opt = (v, l, sel) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(l)}</option>`;
  box.innerHTML = `
    <div class="set-group">Idioma</div>
    <div class="set-row"><label>Idioma de la app</label><div class="set-ctl"><select class="p-lang">${opt('es', 'Español', prefs.lang || 'es')}${opt('en', 'English', prefs.lang || 'es')}</select></div></div>
    <div class="set-group">Hora</div>
    <div class="set-row"><label title="Hora de las velas, del eje de tiempo y de los dibujos">Zona horaria del gráfico</label><div class="set-ctl"><select class="p-tz">
      ${opt('', `Del PC · ${PC_TZ || 'local'} (${offLabel('')})`, prefs.tz)}${ZONES.filter((z) => z !== PC_TZ).map((z) => opt(z, `${z.replace(/_/g, ' ')} (${offLabel(z)})`, prefs.tz)).join('')}</select></div></div>
    <div class="set-group">Multigráfico</div>
    <div class="set-row only-chk"><label></label><div class="set-ctl"><label class="chk" title="Al pasar el cursor por un gráfico, los demás marcan la misma fecha y hora (y el mismo precio si es el mismo activo)"><input type="checkbox" class="p-xhair" ${prefs.syncCrosshair !== false ? 'checked' : ''}><span>Sincronizar la cruceta en todos los gráficos</span></label></div></div>
    <div class="set-group">Buscador de símbolos</div>
    <div class="set-row"><label>Filtro al abrir</label><div class="set-ctl"><select class="p-search">${opt('Todos', 'Todos', prefs.searchFilter)}</select></div></div>`;
  // las fuentes activas las dice el servidor (Mercados, exchanges añadidos…)
  fetch('/api/symbols').then((r) => r.json()).then((j) => {
    const sel = box.querySelector('.p-search');
    sel.innerHTML = ['Todos', ...(j.exchanges ?? [])].map((x) => opt(x, x, prefs.searchFilter || 'Todos')).join('');
  }).catch(() => {});
  box.querySelector('.p-lang').onchange = async (e) => {
    setPref('lang', e.target.value);
    if (await confirmBox(e.target.value === 'en' ? 'The app will reload to apply the language. Reload now?' : 'La app se recargará para aplicar el idioma. ¿Recargar ahora?', { title: e.target.value === 'en' ? 'Language' : 'Idioma', ok: e.target.value === 'en' ? 'Reload' : 'Recargar' })) location.reload();
  };
  box.querySelector('.p-tz').onchange = async (e) => {
    const v = e.target.value;
    setPref('tz', v);
    setChartTimeZone(v);
    if (await confirmBox('Para mover todas las velas a la nueva zona horaria hay que recargar los gráficos. ¿Recargar ahora?', { title: 'Zona horaria', ok: 'Recargar' })) location.reload();
  };
  box.querySelector('.p-search').onchange = (e) => setPref('searchFilter', e.target.value);
  box.querySelector('.p-xhair').onchange = (e) => setPref('syncCrosshair', e.target.checked);
}

// ---------- Trading ----------
function renderTrading(box) {
  box.innerHTML = `
    <div class="set-group">Cuenta demo</div>
    <div class="set-row only-chk"><label></label><div class="set-ctl"><label class="chk"><input type="checkbox" class="p-lines" ${prefs.tradeLines ? 'checked' : ''}><span>Mostrar posiciones y órdenes en el gráfico</span></label></div></div>
    <div class="set-row only-chk"><label></label><div class="set-ctl"><label class="chk" title="Arrastra la línea de TP, SL u orden límite; o los botones TP / SL de la posición para crearlos"><input type="checkbox" class="p-drag" ${prefs.tradeDrag ? 'checked' : ''}><span>Arrastrar TP, SL y órdenes en el gráfico</span></label></div></div>
    <div class="set-row only-chk"><label></label><div class="set-ctl"><label class="chk"><input type="checkbox" class="p-confirm" ${prefs.confirmClose ? 'checked' : ''}><span>Confirmar antes de cerrar o cancelar con la ✕ del gráfico</span></label></div></div>
    <div class="cfg-hint muted">La cuenta demo usa precios reales y dinero ficticio: ideal para practicar sin riesgo. La app no envía órdenes a ningún exchange.</div>`;
  box.querySelector('.p-lines').onchange = (e) => setPref('tradeLines', e.target.checked);
  box.querySelector('.p-drag').onchange = (e) => setPref('tradeDrag', e.target.checked);
  box.querySelector('.p-confirm').onchange = (e) => setPref('confirmClose', e.target.checked);
}

// ---------- Mercados ----------
const BUILTIN = [
  ['Binance', 'Perpetuos USDⓈ-M · tiempo real por WebSocket', 'Cripto'],
  ['Bybit', 'Perpetuos lineales USDT · prefijo BYBIT:', 'Cripto'],
  ['Mercados (Yahoo Finance)', 'Forex, acciones, índices, ETF, futuros y materias primas de todo el mundo · búscalos por nombre o ticker', 'Multimercado'],
  ['Contexto', 'DXY, bonos de EE. UU., VIX, NQ/ES, oro, petróleo, dominancia BTC.D / USDT.D', 'Macro'],
];
async function renderMarkets(box, toast) {
  box.innerHTML = `<div class="set-group">Incluidos</div>
    <div class="mk-list">${BUILTIN.map(([n, d, t]) => `<div class="mk-it on"><div><b>${esc(n)}</b><div class="muted">${esc(d)}</div></div><span class="mk-tag">${esc(t)}</span></div>`).join('')}</div>
    <div class="set-group">Más exchanges</div>
    <div class="cfg-hint muted">Activa los exchanges que uses para ver sus instrumentos exactos (spot y perpetuos). Datos públicos: no hace falta cuenta. Precio actualizado cada pocos segundos.</div>
    <input class="mk-q" type="search" placeholder="Buscar exchange: OKX, Bitget, KuCoin, Kraken…" spellcheck="false">
    <div class="mk-ex muted">Cargando…</div>`;
  let st;
  try { st = await (await fetch('/api/exchanges')).json(); } catch { box.querySelector('.mk-ex').textContent = 'No pude leer la lista de exchanges'; return; }
  const on = new Set(st.enabled);
  const POP = ['okx', 'bitget', 'kucoin', 'gate', 'mexc', 'kraken', 'coinbase', 'bingx', 'htx', 'bitmart', 'lbank', 'cryptocom'];
  const draw = () => {
    const q = box.querySelector('.mk-q').value.trim().toLowerCase();
    const items = st.available.filter((x) => (q ? (x.name + ' ' + x.id).toLowerCase().includes(q) : on.has(x.id) || POP.includes(x.id)))
      .sort((a, b) => on.has(b.id) - on.has(a.id) || (q ? 0 : POP.indexOf(a.id) - POP.indexOf(b.id)));
    box.querySelector('.mk-ex').innerHTML = items.slice(0, 40).map((x) => `<label class="mk-it ${on.has(x.id) ? 'on' : ''}"><div><b>${esc(x.name)}</b><div class="muted">${[x.spot && 'Spot', x.swap && 'Perpetuos'].filter(Boolean).join(' · ')} · prefijo ${esc(x.id.toUpperCase())}:</div></div>
      <span class="sw"><input type="checkbox" data-ex="${esc(x.id)}" ${on.has(x.id) ? 'checked' : ''}><i></i></span></label>`).join('')
      + (q ? '' : `<div class="muted mk-more">${st.available.length} exchanges disponibles: escribe arriba para buscar el tuyo.</div>`);
  };
  draw();
  box.querySelector('.mk-q').oninput = draw;
  box.querySelector('.mk-ex').onchange = async (e) => {
    const cb = e.target.closest('input[data-ex]');
    if (!cb) return;
    const want = new Set(on);
    if (cb.checked) want.add(cb.dataset.ex); else want.delete(cb.dataset.ex);
    cb.disabled = true;
    try {
      const r = await (await fetch('/api/exchanges', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: [...want] }) })).json();
      if (r.error) throw new Error(r.error);
      on.clear(); r.enabled.forEach((x) => on.add(x));
      draw();
      if (await confirmBox('Para ver los instrumentos en el buscador hay que recargar la app. ¿Recargar ahora?', { title: 'Mercados', ok: 'Recargar' })) location.reload();
    } catch (err) { toast?.('Mercados', err.message); cb.checked = !cb.checked; cb.disabled = false; }
  };
}

// ---------- Mi cuenta (solo lectura) ----------
const num = (v, d = 2) => (Number.isFinite(v) ? Number(v).toLocaleString(undefined, { maximumFractionDigits: d }) : '—');
async function renderAccount(box, toast) {
  box.innerHTML = '<div class="muted">Cargando…</div>';
  let st;
  try { st = await (await fetch('/api/account')).json(); } catch { box.innerHTML = '<div class="down">No pude leer las cuentas</div>'; return; }
  const draw = () => {
    box.innerHTML = `<div class="acc-warn"><b>🔒 Solo lectura.</b> Crea en tu exchange una clave de API <b>solo de lectura</b>: sin permiso de operar ni de retirar y, si se puede, limitada a tu IP. La clave se guarda cifrada en este PC y nunca sale de él salvo hacia tu exchange.</div>
      <div class="set-group">Cuentas conectadas</div>
      <div class="acc-list">${st.connected.length ? st.connected.map((c) => `<div class="acc-card" data-ex="${esc(c.ex)}"><div class="acc-h"><b>${esc(c.name)}</b><span class="muted">clave ${esc(c.hint)}</span><span class="spacer"></span>
        <button data-a="view">Ver saldo y posiciones</button><button data-a="del" class="danger-lnk">Desconectar</button></div><div class="acc-sum" hidden></div></div>`).join('') : '<div class="muted">Ninguna todavía.</div>'}</div>
      <div class="set-group">Conectar un exchange</div>
      <div class="acc-form">
        <label class="api-f"><span>Exchange</span><select class="a-ex">${st.available.map((x) => `<option value="${esc(x.id)}" ${x.id === 'binance' ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
        <label class="api-f"><span>Clave de API (API key)</span><input class="a-key" type="password" autocomplete="off" spellcheck="false"></label>
        <label class="api-f"><span>Secreto (secret)</span><input class="a-sec" type="password" autocomplete="off" spellcheck="false"></label>
        <label class="api-f a-pwd-row" hidden><span>Frase de la clave (passphrase)</span><input class="a-pwd" type="password" autocomplete="off" spellcheck="false"></label>
        <label class="api-f a-uid-row" hidden><span>UID / ID de usuario</span><input class="a-uid" type="text" autocomplete="off" spellcheck="false"></label>
        <div class="api-a"><span class="api-msg"></span><span class="spacer"></span><button class="a-go">Probar y conectar</button></div>
      </div>`;
    const exSel = box.querySelector('.a-ex');
    const sync = () => { const a = st.available.find((x) => x.id === exSel.value); box.querySelector('.a-pwd-row').hidden = !a?.password; box.querySelector('.a-uid-row').hidden = !a?.uid; };
    exSel.onchange = sync; sync();
    box.querySelector('.a-go').onclick = async (e) => {
      const msg = box.querySelector('.acc-form .api-msg');
      e.target.disabled = true; msg.className = 'api-msg muted'; msg.textContent = 'Comprobando la clave…';
      try {
        const body = { apiKey: box.querySelector('.a-key').value, secret: box.querySelector('.a-sec').value, password: box.querySelector('.a-pwd').value, uid: box.querySelector('.a-uid').value };
        const r = await (await fetch(`/api/account/${exSel.value}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
        if (r.error) throw new Error(r.error);
        st.connected = r.connected;
        toast?.('Mi cuenta', 'Exchange conectado (solo lectura)');
        draw();
      } catch (err) { msg.className = 'api-msg down'; msg.textContent = err.message; e.target.disabled = false; }
    };
  };
  draw();
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('.acc-card button[data-a]');
    if (!b) return;
    const card = b.closest('.acc-card'), ex = card.dataset.ex;
    if (b.dataset.a === 'del') {
      if (!(await confirmBox('¿Desconectar esta cuenta? Se borra la clave guardada en este PC.', { title: 'Mi cuenta', ok: 'Desconectar', danger: true }))) return;
      await fetch(`/api/account/${ex}`, { method: 'DELETE' });
      st.connected = st.connected.filter((c) => c.ex !== ex);
      draw();
      return;
    }
    const sum = card.querySelector('.acc-sum');
    sum.hidden = false; sum.innerHTML = '<div class="muted">Consultando…</div>';
    try {
      const r = await (await fetch(`/api/account/${ex}/summary?fresh=1`)).json();
      if (r.error) throw new Error(r.error);
      const open = (id) => (id ? `<button class="lnk acc-open" data-id="${esc(id)}">gráfico</button>` : '');
      sum.innerHTML = `
        <div class="acc-sub">Saldos</div>${r.balances.length ? `<table class="acc-t"><tr><th>Cartera</th><th>Activo</th><th>Total</th><th>Libre</th><th>En uso</th></tr>${r.balances.map((x) => `<tr><td>${esc(x.wallet)}</td><td>${esc(x.asset)}</td><td>${num(x.total, 8)}</td><td>${num(x.free, 8)}</td><td>${num(x.used, 8)}</td></tr>`).join('')}</table>` : '<div class="muted">Sin saldo.</div>'}
        <div class="acc-sub">Posiciones abiertas</div>${r.positions.length ? `<table class="acc-t"><tr><th>Instrumento</th><th>Lado</th><th>Tamaño</th><th>Entrada</th><th>Marca</th><th>PnL</th><th>Liq.</th><th></th></tr>${r.positions.map((x) => `<tr><td>${esc(x.symbol)}</td><td class="${x.side === 'long' ? 'up' : 'down'}">${x.side === 'long' ? 'Larga' : 'Corta'}</td><td>${num(x.size, 6)}</td><td>${num(x.entry, 6)}</td><td>${num(x.mark, 6)}</td><td class="${x.pnl >= 0 ? 'up' : 'down'}">${num(x.pnl)}</td><td>${num(x.liq, 6)}</td><td>${open(x.id)}</td></tr>`).join('')}</table>` : '<div class="muted">Ninguna.</div>'}
        <div class="acc-sub">Órdenes abiertas</div>${r.orders.length ? `<table class="acc-t"><tr><th>Instrumento</th><th>Lado</th><th>Tipo</th><th>Precio</th><th>Cantidad</th><th></th></tr>${r.orders.map((x) => `<tr><td>${esc(x.symbol)}</td><td class="${x.side === 'buy' ? 'up' : 'down'}">${x.side === 'buy' ? 'Compra' : 'Venta'}</td><td>${esc(x.type)}</td><td>${num(x.price, 6)}</td><td>${num(x.amount, 6)}</td><td>${open(x.id)}</td></tr>`).join('')}</table>` : '<div class="muted">Ninguna.</div>'}
        ${r.notes.length ? `<div class="muted acc-notes">${r.notes.map(esc).join('<br>')}</div>` : ''}`;
    } catch (err) { sum.innerHTML = `<div class="down">${esc(err.message)}</div>`; }
  });
  box.addEventListener('click', (e) => {
    const b = e.target.closest('.acc-open');
    if (b) window.dispatchEvent(new CustomEvent('cm:open-symbol', { detail: b.dataset.id }));
  });
}

// ---------- APIs ----------
const CATS = [['free', 'Públicas · sin clave', 'Funcionan tal cual; aquí puedes comprobar la conexión.'], ['key', 'Con clave gratuita', 'Regístrate en el servicio, pega tu clave y pulsa Guardar.'], ['paid', 'De pago u opcionales', 'Para funciones próximas: puedes dejar tu clave lista y comprobarla.']];
async function renderApis(box, toast) {
  box.innerHTML = '<div class="muted">Cargando…</div>';
  let list;
  try { list = (await (await fetch('/api/apis')).json()).providers; } catch { box.innerHTML = '<div class="down">No pude leer la configuración de APIs</div>'; return; }
  const card = (p) => {
    const st = p.status;
    const dot = st ? (st.ok ? 'ok' : 'bad') : p.fields.length && !p.configured ? 'off' : 'idle';
    return `<div class="api-card" data-id="${p.id}">
      <div class="api-h"><i class="api-dot ${dot}" title="${st ? esc(st.msg) : p.configured ? 'Sin comprobar' : 'Sin configurar'}"></i><b>${esc(p.name)}</b>${p.soon ? '<span class="api-soon">próximamente</span>' : ''}<span class="spacer"></span>
        ${p.url ? `<a class="lnk" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${p.fields.some((f) => f.secret) ? 'Obtener clave ↗' : 'Web ↗'}</a>` : ''}</div>
      <div class="api-use muted">${esc(p.use)}</div>
      ${p.fields.length ? `<div class="api-fields">${p.fields.map((f) => `<label class="api-f"><span>${esc(f.label)}</span>${f.type === 'select'
        ? `<select data-f="${f.id}">${f.options.map(([v, l]) => `<option value="${esc(v)}" ${v === f.value ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
        : `<input data-f="${f.id}" type="${f.secret ? 'password' : 'text'}" autocomplete="off" spellcheck="false" ${f.secret ? `placeholder="${f.set ? `guardada · ${esc(f.hint)} (escribe para cambiarla)` : esc(f.placeholder ?? '')}"` : `value="${esc(f.value)}" placeholder="${esc(f.placeholder ?? '')}"`}>`}</label>`).join('')}</div>` : ''}
      <div class="api-a"><span class="api-msg ${st ? (st.ok ? 'up' : 'down') : ''}">${st ? esc(st.msg) : ''}</span><span class="spacer"></span>
        ${p.fields.length && p.configured ? '<button data-a="clear" class="danger-lnk">Borrar</button>' : ''}${p.fields.length ? '<button data-a="save">Guardar</button>' : ''}<button data-a="test">Probar</button></div>
    </div>`;
  };
  const draw = () => {
    box.innerHTML = CATS.map(([k, t, d]) => `<div class="api-sec"><div class="set-group">${t}</div><div class="api-sec-d muted">${d}</div>${list.filter((p) => p.cat === k).map(card).join('')}</div>`).join('')
      + '<div class="api-foot muted">La agenda (⚙) y las alertas (⚙ → Telegram) usan estas mismas claves. Las de pago se cobran en tu cuenta del proveedor.</div>';
  };
  draw();
  const replace = (p) => { const i = list.findIndex((x) => x.id === p.id); if (i >= 0) list[i] = p; draw(); };
  box.onclick = async (e) => {
    const b = e.target.closest('button[data-a]');
    if (!b) return;
    const c = b.closest('.api-card'), id = c.dataset.id, a = b.dataset.a;
    const msg = c.querySelector('.api-msg');
    b.disabled = true;
    try {
      if (a === 'save' || a === 'clear') {
        if (a === 'clear' && !(await confirmBox(`¿Borrar la configuración de ${list.find((p) => p.id === id).name}?`, { title: 'APIs', ok: 'Borrar', danger: true }))) { b.disabled = false; return; }
        const values = Object.fromEntries([...c.querySelectorAll('[data-f]')].map((x) => [x.dataset.f, x.value]));
        const r = await (await fetch(`/api/apis/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(a === 'clear' ? { clear: true } : { values }) })).json();
        if (r.error) throw new Error(r.error);
        replace(r.provider);
        window.dispatchEvent(new Event('cm-apis-changed')); // p. ej. el asistente IA aparece al guardar su clave
        if (a === 'save') { toast?.('APIs', `${r.provider.name}: guardado`); box.querySelector(`.api-card[data-id="${id}"] [data-a=test]`)?.click(); }
        return;
      }
      msg.className = 'api-msg muted';
      msg.textContent = 'Probando…';
      const st = await (await fetch(`/api/apis/${id}/test`, { method: 'POST' })).json();
      const p = list.find((x) => x.id === id);
      p.status = st;
      replace(p);
    } catch (err) { msg.className = 'api-msg down'; msg.textContent = err.message; }
    finally { b.disabled = false; }
  };
}

// ---------- Acerca de ----------
function renderAbout(box, toast) {
  box.innerHTML = `
    <div class="about-h"><img src="/favicon.svg" alt=""><div><b>MonitorMarket</b> <span class="muted">By G0Invest · v${esc(VERSION)}</span><div class="muted">Análisis técnico local para cripto, forex, acciones, índices y materias primas: gráficos, indicadores en Pine, dibujos, alertas, agenda y cuenta demo.</div></div></div>
    <div class="set-group">Licencia y créditos</div>
    <ul class="about-list">
      <li>Uso libre y gratuito. <b>Prohibido venderla</b> o cobrar por ella.</li>
      <li>Gráficos: <a class="lnk" href="https://github.com/tradingview/lightweight-charts" target="_blank" rel="noopener noreferrer">TradingView Lightweight Charts</a> (Apache 2.0).</li>
      <li>Datos: Binance, Bybit, LBANK, Yahoo Finance, CoinGecko, Forex Factory, BLS, FRED, EIA, la Fed y los exchanges que actives vía <a class="lnk" href="https://github.com/ccxt/ccxt" target="_blank" rel="noopener noreferrer">CCXT</a> (MIT). Sus condiciones de uso aplican.</li>
      <li>Los indicadores que importes son de sus autores: importa solo los que tengas derecho a usar.</li>
    </ul>
    <div class="set-group">Versión oficial y seguridad</div>
    <ul class="about-list">
      <li>Descárgala solo desde los perfiles oficiales: <a class="lnk" href="${esc(OFFICIAL.url)}" target="_blank" rel="noopener noreferrer"><b>${esc(OFFICIAL.handle)}</b> (X)</a> · <a class="lnk" href="${esc(OFFICIAL.github)}" target="_blank" rel="noopener noreferrer"><b>${esc(OFFICIAL.githubUser)}</b> (GitHub)</a>. Ahí también se publican el <b>SHA-256</b> de cada versión y las direcciones de donación.</li>
      <li><b>Antes de donar</b>, comprueba que la dirección sea idéntica a la publicada en esos perfiles. Si no coincide, tu copia fue modificada por otra persona: no envíes nada, evalúa tomar precauciones (cambia las claves de API que hayas puesto en ella) y desinstala esta versión (borra el .exe y su carpeta de datos).</li>
      <li>Claves de API: siempre de <b>solo lectura</b>, sin permiso de retiro y, si el exchange lo permite, limitadas a tu IP. Se guardan solo en tu PC.</li>
    </ul>
    <div class="set-group">¿Te es útil? Invítame a un café ☕</div>
    <div class="muted about-don">Tu apoyo es voluntario, pero sería de gran ayuda para mejorar.</div>
    <div class="don-btns">${WALLETS.map((w) => `<button class="don-btn" data-w="${w.id}" title="${esc(w.title)} · ver código QR y dirección"><img src="/api/icon?sym=${w.coin}&kind=crypto" alt=""><span>${w.coin}</span></button>`).join('')}</div>`;
  box.querySelector('.don-btns').onclick = (e) => {
    const b = e.target.closest('[data-w]');
    if (b) openWallet(WALLETS.find((x) => x.id === b.dataset.w), toast);
  };
}

/** Ventana de una wallet (como en la app móvil): QR grande, red, dirección para copiar y Cerrar. */
function openWallet(w, toast) {
  if (!w) return;
  document.querySelector('.modal.don-modal')?.remove();
  const back = document.createElement('div');
  back.className = 'modal don-modal';
  back.innerHTML = `<div class="dialog don-dlg">
    <div class="dialog-head"><img class="don-ico" src="/api/icon?sym=${w.coin}&kind=crypto" alt=""><b>${esc(w.title)}</b><span class="spacer"></span><button class="x" title="Cerrar">✕</button></div>
    <div class="settings-body">
      <div class="don-qr big"><img src="/img/donate-${w.id}.svg" alt="Código QR de la dirección ${esc(w.title)}"></div>
      <div class="don-net">${esc(w.network)}</div>
      <code class="don-addr">${esc(w.address)}</code>
      <button class="don-copy">Copiar dirección</button>
      <div class="muted don-warn">Envía solo ${esc(w.accepts)} por ${esc(w.network)}. Comprueba que la dirección coincida con la publicada por ${esc(OFFICIAL.handle)} en X o GitHub. Si no coincide, no envíes nada.</div>
    </div>
    <div class="settings-foot"><span class="spacer"></span><button class="ok">Cerrar</button></div>
  </div>`;
  document.body.append(back);
  const close = () => back.remove();
  back.querySelector('.x').onclick = close;
  back.querySelector('.ok').onclick = close;
  back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
  back.querySelector('.don-copy').onclick = async (ev) => {
    try { await navigator.clipboard.writeText(w.address); ev.target.textContent = '✓ Copiada · ¡gracias!'; toast?.('Dirección copiada', '¡Gracias!'); }
    catch { const r = document.createRange(); r.selectNodeContents(back.querySelector('.don-addr')); getSelection().removeAllRanges(); getSelection().addRange(r); ev.target.textContent = 'Selecciona y copia (Ctrl+C)'; }
  };
}
