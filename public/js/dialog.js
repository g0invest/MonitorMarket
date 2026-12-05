// Comportamiento común de las ventanas emergentes (como en TradingView): se arrastran por el título,
// Esc cierra, botón ✕ con icono, y foco en el primer campo. Se aplica solo a cada .modal que se añade.
const X_SVG = '<svg viewBox="0 0 18 18" width="18" height="18"><path d="M4.5 4.5l9 9m0-9l-9 9" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/></svg>';

export function enhanceDialog(back) {
  if (back.dataset.enh || back.id === 'search') return;
  const dlg = back.querySelector('.dialog');
  if (!dlg) return;
  back.dataset.enh = '1';
  const x = dlg.querySelector('.dialog-head .x');
  if (x) { x.innerHTML = X_SVG; x.title = 'Cerrar (Esc)'; }

  // Arrastrar por la cabecera
  const head = dlg.querySelector('.dialog-head');
  let dx = 0, dy = 0;
  head?.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button, input, select, textarea, a')) return;
    e.preventDefault();
    const sx = e.clientX - dx, sy = e.clientY - dy;
    const r = dlg.getBoundingClientRect();
    const bl = r.left - dx, bt = r.top - dy; // posición sin desplazamiento
    const move = (ev) => {
      // que la cabecera no salga de la pantalla
      dx = Math.max(120 - bl - r.width, Math.min(innerWidth - bl - 120, ev.clientX - sx));
      dy = Math.max(-bt, Math.min(innerHeight - bt - 40, ev.clientY - sy));
      dlg.style.transform = `translate(${dx}px, ${dy}px)`;
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); head.classList.remove('dragging'); };
    head.classList.add('dragging');
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  });

  // Esc cierra (si hay un menú desplegable abierto, primero se cierra ese)
  const onKey = (e) => {
    if (!back.isConnected) { removeEventListener('keydown', onKey, true); return; }
    if (e.key !== 'Escape' || document.querySelector('.menu.pop-menu, .clr-pop')) return;
    if (back !== [...document.querySelectorAll('.modal')].filter((m) => !m.hidden).at(-1)) return; // solo la de arriba
    e.stopPropagation();
    (x ?? dlg.querySelector('.cancel'))?.click();
    if (back.isConnected && !x) back.remove();
  };
  addEventListener('keydown', onKey, true);

  requestAnimationFrame(() => {
    dlg.classList.add('in');
    const f = dlg.querySelector('.settings-body input:not([type=checkbox]):not([type=color]):not([type=range]):not([readonly]), .settings-body textarea');
    if (f && dlg.classList.contains('autofocus')) f.focus();
  });
}

/** Mejora automáticamente cada ventana emergente que se añada al documento. */
export function watchDialogs() {
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1 && n.classList.contains('modal')) enhanceDialog(n);
  }).observe(document.body, { childList: true });
}

/** Pestañas dentro de un diálogo: botones [data-tab] en .dlg-tabs y paneles [data-panel]. */
export function wireTabs(root, onChange) {
  const tabs = root.querySelectorAll('.dlg-tabs [data-tab]');
  const show = (k) => {
    tabs.forEach((t) => t.classList.toggle('on', t.dataset.tab === k));
    root.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== k; });
    onChange?.(k);
  };
  tabs.forEach((t) => { t.onclick = () => show(t.dataset.tab); });
  return show;
}

const escH = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function miniDialog(title, bodyHtml, okLabel, danger, onOk) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modal';
    back.innerHTML = `<div class="dialog mini"><div class="dialog-head"><b>${escH(title)}</b><span class="spacer"></span><button class="x">✕</button></div>
      <div class="settings-body">${bodyHtml}</div>
      <div class="settings-foot"><span class="spacer"></span><button class="cancel">Cancelar</button><button class="ok${danger ? ' danger-ok' : ''}">${escH(okLabel)}</button></div></div>`;
    document.body.append(back);
    let done = false;
    const finish = (v) => { if (done) return; done = true; back.remove(); resolve(v); };
    back.querySelector('.x').onclick = () => finish(null);
    back.querySelector('.cancel').onclick = () => finish(null);
    back.addEventListener('pointerdown', (e) => { if (e.target === back) finish(null); });
    back.querySelector('.ok').onclick = () => finish(onOk(back));
    back.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); back.querySelector('.ok').click(); } });
    const inp = back.querySelector('input');
    requestAnimationFrame(() => { if (inp) { inp.focus(); inp.select(); } else back.querySelector('.ok').focus(); });
  });
}

/** Sustituto de prompt(): devuelve el texto o null si se cancela. */
export function ask(title, { value = '', placeholder = '', label = '', ok = 'Aceptar', type = 'text' } = {}) {
  return miniDialog(title, `<div class="set-col">${label ? `<label>${escH(label)}</label>` : ''}<input type="${type}" class="ask-in" value="${escH(value)}" placeholder="${escH(placeholder)}" ${type === 'number' ? 'step="any"' : ''}></div>`,
    ok, false, (b) => b.querySelector('.ask-in').value);
}

/** Sustituto de confirm(): devuelve true / false. */
export async function confirmBox(text, { title = 'Confirmar', ok = 'Aceptar', danger = false } = {}) {
  return (await miniDialog(title, `<p class="mini-text">${escH(text)}</p>`, ok, danger, () => true)) === true;
}

/** Sustituto de alert(). */
export function notice(text, title = 'MonitorMarket') {
  return miniDialog(title, `<p class="mini-text">${escH(text)}</p>`, 'Entendido', false, () => true);
}
