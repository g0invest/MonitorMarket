// Diálogo de ajustes de un indicador, generado desde su lista de inputs (como "Configuración" en TradingView).
const TF_OPTIONS = [['', 'Gráfico'], ['1', '1m'], ['3', '3m'], ['5', '5m'], ['15', '15m'], ['30', '30m'], ['60', '1H'], ['120', '2H'], ['240', '4H'], ['360', '6H'], ['720', '12H'], ['D', '1D'], ['W', '1S']];

function toHexAlpha(css) {
  const m = /rgba?\(([^)]+)\)/.exec(css);
  if (m) {
    const [r, g, b, a = 1] = m[1].split(',').map((s) => parseFloat(s));
    return { hex: '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join(''), alpha: Math.round(a * 100) };
  }
  const h = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(css || '');
  if (h) return { hex: '#' + h[1], alpha: h[2] ? Math.round((parseInt(h[2], 16) / 255) * 100) : 100 };
  return { hex: '#ffffff', alpha: 100 };
}
const escA = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fromHexAlpha = (hex, alpha) => {
  const v = parseInt(hex.slice(1), 16);
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${alpha / 100})`;
};

/**
 * Formulario de inputs (grupos, filas inline, casillas a la izquierda) dentro de `body`.
 * Lo usan los ajustes de cada indicador y la pestaña «Gráfico» de la Configuración.
 * @returns {() => void} render (vuelve a pintar con los valores actuales de `cur`)
 */
export function mountInputs(body, def, cur, set) {
  const render = () => {
    body.innerHTML = '';
    let row = null, rowInline = null;
    for (const inp of def.inputs) {
      if (inp.group) {
        const h = document.createElement('div');
        h.className = 'set-group';
        h.textContent = inp.group;
        body.append(h);
        row = null;
        continue;
      }
      if (!inp.inline || inp.inline !== rowInline || !row) {
        row = document.createElement('div');
        row.className = 'set-row';
        const lab = document.createElement('label');
        lab.textContent = inp.type === 'bool' ? '' : inp.label;
        if (inp.tooltip && inp.type !== 'bool') { lab.title = inp.tooltip; lab.classList.add('has-tip'); }
        row.append(lab);
        const ctl = document.createElement('div');
        ctl.className = 'set-ctl';
        row.append(ctl);
        body.append(row);
        rowInline = inp.inline ?? null;
      }
      row.querySelector('.set-ctl').append(control(inp));
    }
    // filas que solo tienen una casilla: la casilla va a la izquierda, como en TradingView
    for (const r of body.querySelectorAll('.set-row')) {
      const ctl = r.querySelector('.set-ctl');
      if (!r.firstChild.textContent && ctl.children.length && [...ctl.children].every((c) => c.classList.contains('chk'))) r.classList.add('only-chk');
    }
  };


  function control(inp) {
    const v = cur[inp.id];
    let el;
    switch (inp.type) {
      case 'bool': {
        el = document.createElement('label');
        el.className = 'chk';
        el.innerHTML = `<input type="checkbox" ${v ? 'checked' : ''}><span>${escA(inp.label)}</span>`;
        if (inp.tooltip) el.title = inp.tooltip;
        el.querySelector('input').onchange = (e) => set(inp.id, e.target.checked);
        break;
      }
      case 'int': case 'float': {
        el = document.createElement('input');
        el.type = 'number';
        el.value = v;
        if (inp.min !== undefined) el.min = inp.min;
        if (inp.max !== undefined) el.max = inp.max;
        el.step = inp.step ?? (inp.type === 'int' ? 1 : 'any');
        el.onchange = () => {
          let n = inp.type === 'int' ? parseInt(el.value, 10) : parseFloat(el.value);
          if (Number.isNaN(n)) n = inp.def;
          if (inp.min !== undefined) n = Math.max(inp.min, n);
          if (inp.max !== undefined) n = Math.min(inp.max, n);
          el.value = n;
          set(inp.id, n);
        };
        break;
      }
      case 'string': case 'timeframe': {
        el = document.createElement('select');
        const opts = inp.type === 'timeframe' ? TF_OPTIONS : inp.options.map((o) => (Array.isArray(o) ? [String(o[0]), String(o[1])] : [String(o), String(o)]));
        el.innerHTML = opts.map(([val, lab]) => `<option value="${escA(val)}" ${val === String(v) ? 'selected' : ''}>${escA(lab)}</option>`).join('');
        el.onchange = () => set(inp.id, inp.numeric ? Number(el.value) : el.value);
        break;
      }
      case 'text': {
        el = document.createElement('input');
        el.type = 'text';
        el.value = v ?? '';
        el.className = 'txt';
        el.oninput = () => set(inp.id, el.value);
        break;
      }
      case 'datetime': {
        el = document.createElement('input');
        el.type = 'datetime-local';
        el.step = 60;
        el.value = v ?? '';
        el.className = 'dt';
        if (inp.tooltip) el.title = inp.tooltip;
        el.onchange = () => { if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(el.value)) set(inp.id, el.value.slice(0, 16)); else el.value = cur[inp.id] ?? ''; };
        break;
      }
      case 'session': {
        el = document.createElement('input');
        el.type = 'text';
        el.value = v;
        el.className = 'sess';
        el.title = 'HHMM-HHMM (opcional :días, p. ej. 0930-1600:23456)';
        el.onchange = () => { if (/^\d{4}-\d{4}(,\d{4}-\d{4})*(:[1-7]+)?$/.test(el.value)) set(inp.id, el.value); else el.value = cur[inp.id]; };
        break;
      }
      case 'color': {
        el = document.createElement('button');
        el.type = 'button';
        el.className = 'clr-sw';
        el.title = 'Color y opacidad';
        el.innerHTML = `<i style="background:${escA(v)}"></i>`;
        el.onclick = () => colorPicker(el, cur[inp.id], (c) => { el.firstChild.style.background = c; set(inp.id, c); });
        break;
      }
      default:
        el = document.createElement('span');
    }
    if (inp.cls) el.classList.add(...inp.cls.split(' '));
    return el;
  }

  render();
  return render;
}

/**
 * @param {object} def   módulo del indicador
 * @param {object} values valores actuales (completos)
 * @param {(v:object)=>void} onChange se llama en cada cambio (aplica en vivo)
 * @param {object} defaults valores por defecto del código
 */
export function openSettings(def, values, onChange, defaults, extra = []) {
  const opts = Array.isArray(extra) ? { buttons: extra } : extra;
  const buttons = opts.buttons ?? [];
  const cur = { ...values };
  const initial = { ...values };
  // pestañas: marcadores {tab:'Estilo'} en la lista de inputs (como el diálogo de dibujos de TradingView)
  const byTab = new Map();
  let tabName = null;
  for (const inp of def.inputs) {
    if (inp.tab) { tabName = inp.tab; byTab.set(tabName, []); continue; }
    if (tabName) byTab.get(tabName).push(inp);
  }
  const tabs = [...byTab.keys()].filter((t) => byTab.get(t).length);
  let tab = tabs.includes(opts.tab) ? opts.tab : tabs[0];
  const view = tabs.length ? { get inputs() { return byTab.get(tab); } } : def;
  const back = document.createElement('div');
  back.className = 'modal';
  back.innerHTML = `<div class="dialog settings ${opts.cls ?? ''}">
    <div class="dialog-head"><b>${escA(def.shortTitle ?? def.title)}</b><span class="spacer"></span><button class="x" title="Cerrar">✕</button></div>
    ${tabs.length > 1 ? `<div class="dlg-tabs">${tabs.map((t) => `<button data-t="${escA(t)}" class="${t === tab ? 'on' : ''}">${escA(t)}</button>`).join('')}</div>` : ''}
    <div class="settings-body"></div>
    <div class="settings-foot">${opts.noReset ? '' : `<button class="reset" title="${buttons.length ? 'Volver a como estaba al abrir' : 'Valores por defecto del código'}">${buttons.length ? 'Deshacer cambios' : 'Valores predeterminados'}</button>`}<span class="extra"></span><span class="spacer"></span><button class="cancel" title="Descartar los cambios">Cancelar</button><button class="ok">Aceptar</button></div>
  </div>`;
  document.body.append(back);
  const body = back.querySelector('.settings-body');

  const set = (id, v) => { cur[id] = v; onChange({ ...cur }); };
  const render = mountInputs(body, view, cur, set);
  back.querySelector('.dlg-tabs')?.addEventListener('click', (e) => {
    const t = e.target.closest('[data-t]')?.dataset.t;
    if (!t || t === tab) return;
    tab = t;
    back.querySelectorAll('.dlg-tabs [data-t]').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
    opts.onTab?.(t);
    render();
  });
  let closed = false;
  const close = () => { back.remove(); document.querySelectorAll('.menu.pop-menu').forEach((m) => m.remove()); if (!closed) { closed = true; opts.onClose?.(); } };
  const api = {
    close,
    tab: () => tab,
    /** Valores que había al abrir (Cancelar vuelve a ellos). */
    initial: () => ({ ...initial }),
    /** Reemplaza todos los valores (p. ej. al aplicar una plantilla) y los aplica. */
    setValues(v) { Object.assign(cur, v); render(); onChange({ ...cur }); },
    values: () => ({ ...cur }),
  };
  for (const b of buttons) {
    const el = document.createElement('button');
    el.textContent = b.label;
    el.onclick = (e) => {
      const r = b.onClick({ ...cur }, api, el, e);
      if (r === 'close') close();
      else if (r !== 'menu') { el.textContent = '✓ ' + b.label; setTimeout(() => { el.textContent = b.label; }, 1200); }
    };
    back.querySelector('.extra').append(el);
  }
  back.querySelector('.x').onclick = close;
  back.querySelector('.ok').onclick = close;
  back.querySelector('.cancel').onclick = () => {
    if (opts.onCancel) opts.onCancel();
    else if (JSON.stringify(cur) !== JSON.stringify(initial)) { Object.assign(cur, initial); onChange({ ...cur }); }
    close();
  };
  if (!opts.noReset) back.querySelector('.reset').onclick = () => {
    Object.assign(cur, defaults);
    onChange({ ...cur });
    render();
  };
  back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
  back.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.querySelector('.clr-pop')) close(); });
  return api;
}

/** Menú emergente sencillo. items: [{label, onClick, danger?, disabled?} | '-'] */
export function popMenu(x, y, items) {
  document.querySelectorAll('.menu.pop-menu').forEach((m) => m.remove());
  const m = document.createElement('div');
  m.className = 'menu pop-menu';
  for (const it of items) {
    if (it === '-') { const s = document.createElement('div'); s.className = 'menu-sep'; m.append(s); continue; }
    if (it.head) { const h = document.createElement('div'); h.className = 'menu-head'; h.innerHTML = it.head; m.append(h); continue; }
    const b = document.createElement('button');
    b.innerHTML = `<span class="mi-l">${it.label}</span>`;
    if (it.danger) b.classList.add('danger');
    if (it.disabled) b.disabled = true;
    if (it.cls) b.classList.add(it.cls);
    b.onclick = (e) => { e.stopPropagation(); m.remove(); it.onClick?.(); };
    if (it.del) {
      const x = document.createElement('span');
      x.className = 'mi-del';
      x.title = it.delTitle ?? 'Borrar';
      x.innerHTML = '<svg viewBox="0 0 12 12" width="11" height="11"><path d="M2.5 2.5l7 7m0-7l-7 7" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/></svg>';
      x.onclick = (e) => { e.stopPropagation(); m.remove(); it.del(); };
      b.append(x);
    }
    m.append(b);
  }
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = `${Math.min(x, innerWidth - r.width - 6)}px`;
  m.style.top = `${Math.min(y, innerHeight - r.height - 6)}px`;
  const off = (e) => { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('pointerdown', off, true); } };
  setTimeout(() => document.addEventListener('pointerdown', off, true), 0);
  const esc = (e) => { if (e.key === 'Escape') { m.remove(); document.removeEventListener('keydown', esc, true); } };
  document.addEventListener('keydown', esc, true);
  return m;
}

// ═══════════ Selector de color (paleta como TradingView + opacidad + color propio) ═══════════
const PAL_GRAYS = ['#ffffff', '#d1d4dc', '#b2b5be', '#9598a1', '#787b86', '#5d606b', '#434651', '#2a2e39', '#131722', '#000000'];
const PAL_BASE = ['#f23645', '#ff9800', '#ffeb3b', '#4caf50', '#089981', '#00bcd4', '#2962ff', '#673ab7', '#9c27b0', '#e91e63'];
const mix = (hex, to, k) => {
  const a = parseInt(hex.slice(1), 16), b = to === 'w' ? 255 : 0;
  const ch = (sh) => Math.round(((a >> sh) & 255) * (1 - k) + b * k).toString(16).padStart(2, '0');
  return `#${ch(16)}${ch(8)}${ch(0)}`;
};
const PALETTE = [PAL_GRAYS, PAL_BASE, ...[0.8, 0.6, 0.4, 0.2].map((k) => PAL_BASE.map((c) => mix(c, 'w', k))), ...[0.25, 0.5].map((k) => PAL_BASE.map((c) => mix(c, 'b', k)))];
const RECENT_KEY = 'cm.recentColors';

/** Abre la paleta bajo `anchor`. onInput(rgba) en cada cambio; onDone() al cerrar. */
export function colorPicker(anchor, value, onInput, onDone) {
  document.querySelectorAll('.clr-pop').forEach((p) => p.close?.());
  let { hex, alpha } = toHexAlpha(value);
  const recent = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
  const pop = document.createElement('div');
  pop.className = 'clr-pop';
  const sw = (c) => `<button type="button" data-c="${c}" style="background:${c}" class="${c.toLowerCase() === hex.toLowerCase() ? 'on' : ''}" title="${c}"></button>`;
  pop.innerHTML = `<div class="clr-grid">${PALETTE.map((row) => row.map(sw).join('')).join('')}</div>
    <div class="clr-recent">${recent.map(sw).join('')}<label class="clr-add" title="Color personalizado">+<input type="color" value="${hex}"></label></div>
    <div class="clr-op"><span>Opacidad</span><input type="range" min="0" max="100" value="${alpha}"><b>${alpha}%</b></div>`;
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  const pr = pop.getBoundingClientRect();
  pop.style.left = `${Math.max(6, Math.min(r.left, innerWidth - pr.width - 6))}px`;
  pop.style.top = `${r.bottom + 4 + pr.height > innerHeight ? Math.max(6, r.top - pr.height - 4) : r.bottom + 4}px`;
  const emit = () => {
    pop.querySelectorAll('[data-c]').forEach((b) => b.classList.toggle('on', b.dataset.c.toLowerCase() === hex.toLowerCase()));
    pop.querySelector('.clr-op b').textContent = `${alpha}%`;
    pop.querySelector('.clr-op input').style.setProperty('--c', hex);
    onInput(fromHexAlpha(hex, alpha));
  };
  pop.querySelector('.clr-op input').style.setProperty('--c', hex);
  pop.onclick = (e) => { const c = e.target.closest('[data-c]')?.dataset.c; if (c) { hex = c; emit(); } };
  pop.querySelector('.clr-add input').oninput = (e) => { hex = e.target.value; emit(); };
  pop.querySelector('.clr-add input').onchange = (e) => {
    const c = e.target.value;
    localStorage.setItem(RECENT_KEY, JSON.stringify([c, ...recent.filter((x) => x !== c)].slice(0, 9)));
  };
  pop.querySelector('.clr-op input').oninput = (e) => { alpha = Number(e.target.value); emit(); };
  const off = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const close = () => {
    pop.remove();
    document.removeEventListener('pointerdown', off, true);
    document.removeEventListener('keydown', key, true);
    onDone?.();
  };
  pop.close = close;
  setTimeout(() => document.addEventListener('pointerdown', off, true), 0);
  document.addEventListener('keydown', key, true);
  return pop;
}
