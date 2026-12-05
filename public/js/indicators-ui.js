// Diálogo de indicadores (como el de TradingView): categorías, búsqueda, favoritos, scripts propios en Pine,
// editor con compilación y errores por línea, e importar / exportar (.pine o paquete .cmind.json).
import { catalog, getDef, defError, getScripts, getScript, setScripts, defaults, byId } from './ind/registry.js';
import { compilePine } from './pine/engine.js';
import { STD } from './pine/std.js';
import { popMenu } from './settings.js';
import { confirmBox, ask } from './dialog.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const CATS = ['Favoritos', 'Mis scripts', 'MonitorMarket', 'Tendencia', 'Osciladores', 'Volatilidad', 'Volumen', 'Estructura'];
const PKG = 'monitormarket-indicator';
const PKG_OLD = 'cryptomonitor-indicator'; // paquetes exportados antes del cambio de nombre

let app = null; // {current, panes, onChange, toast, ai?: {ready(), create(), ask({source, error?, line?, request?, target?, name?})}}
let favs = new Set();
let lastCat = 'MonitorMarket';

export async function initIndicatorsUI(a) {
  app = a;
  try { const f = await (await fetch('/api/state/indfavs')).json(); if (Array.isArray(f)) favs = new Set(f); } catch {}
}
const saveFavs = () => fetch('/api/state/indfavs', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify([...favs]) }).catch(() => {});

/** Recarga la lista de scripts del servidor y refresca los gráficos que usan `changedId`. */
async function refreshScripts(changedId) {
  const { scripts } = await (await fetch('/api/scripts')).json();
  setScripts(scripts);
  if (changedId) for (const p of app.panes()) if (p.hasIndicator(changedId)) p.reloadIndicator(changedId);
}

async function saveScript(id, name, source, desc) {
  const r = await fetch(`/api/scripts/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, source, desc: desc ?? getScript(id)?.desc ?? '' }) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`);
  await refreshScripts(id);
}

const newId = (name) => `pine:${(String(name).normalize('NFD').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 28) || 'script')}-${Math.random().toString(36).slice(2, 7)}`;
export const titleOf = (src) => /\b(?:indicator|study|strategy)\s*\(\s*(?:title\s*=\s*)?(["'])(.*?)\1/.exec(src)?.[2] ?? null;

function download(name, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name.replace(/[\\/:*?"<>|]+/g, '_');
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/** Paquete exportable: código + (opcional) los ajustes con que está en el gráfico activo. */
function packageOf(id) {
  const s = getScript(id);
  const std = id.startsWith('std:') ? STD.find((x) => `std:${x.id}` === id) : null;
  const inst = app.current()?.inds.find((x) => x.def.id === id);
  const def = getDef(id);
  const inputs = inst ? Object.fromEntries(Object.entries(inst.inputs).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(defaults(def)[k]))) : {};
  return { format: PKG, version: 1, name: s?.name ?? def?.title ?? id, desc: s?.desc ?? std?.desc ?? '', source: s?.source ?? std?.src ?? '', inputs, exported: new Date().toISOString() };
}
function exportScript(id, kind) {
  const p = packageOf(id);
  if (kind === 'pine') download(`${p.name}.pine`, p.source);
  else download(`${p.name}.cmind.json`, JSON.stringify(p, null, 2), 'application/json');
}
function exportAll() {
  const list = getScripts().map((s) => packageOf(s.id));
  if (!list.length) { app.toast('Exportar', 'Aún no tienes scripts propios'); return; }
  download(`mis-indicadores-${new Date().toISOString().slice(0, 10)}.cmind.json`, JSON.stringify({ format: PKG, version: 1, scripts: list }, null, 2), 'application/json');
}

// ---------- Diálogo principal ----------
export function openIndicators() {
  document.querySelector('.modal .dialog.ind-dlg')?.closest('.modal').remove();
  const back = document.createElement('div');
  back.className = 'modal';
  back.innerHTML = `<div class="dialog ind-dlg">
    <div class="dialog-head"><b>Indicadores</b><span class="spacer"></span><button class="x" title="Cerrar">✕</button></div>
    <div class="ind-top">
      <div class="ind-search"><svg viewBox="0 0 20 20"><circle cx="8.5" cy="8.5" r="5.5"/><path d="M13 13l4.5 4.5"/></svg><input placeholder="Buscar indicador" spellcheck="false"></div>
      <button class="ind-act" data-act="new" title="Escribir un indicador nuevo en Pine Script">＋ Nuevo</button>
      <button class="ind-act" data-act="import" title="Importar Pine (.pine / .txt) o un paquete .cmind.json">⤓ Importar</button>
      ${aiReady() ? '<button class="ind-act ai" data-act="ai" title="Descríbele a la IA el indicador que quieres: lo escribe en Pine y lo añades al gráfico con un clic">✦ Crear con IA</button>' : ''}
    </div>
    <div class="ind-body"><nav class="ind-cats"></nav><div class="ind-list"></div></div>
    <div class="ind-foot"><span class="muted">Clic: añadir al gráfico activo · ☆ favoritos · los scripts de Pine pueden añadirse varias veces</span><span class="spacer"></span><button class="lnk" data-act="exportall" title="Todos tus scripts en un solo archivo">Exportar mis scripts</button></div>
  </div>`;
  document.body.append(back);
  const q = back.querySelector('.ind-search input');
  const cats = back.querySelector('.ind-cats');
  const list = back.querySelector('.ind-list');
  let cat = lastCat;
  const close = () => back.remove();

  const render = () => {
    const all = catalog();
    const query = q.value.trim().toLowerCase();
    const count = (c) => all.filter((x) => inCat(x, c)).length;
    cats.innerHTML = CATS.map((c) => `<button data-cat="${c}" class="${c === cat && !query ? 'on' : ''}">${c === 'Favoritos' ? '★ ' : ''}${c}<i>${count(c) || ''}</i></button>`).join('');
    const rows = query
      ? all.filter((x) => `${x.title} ${x.short ?? ''} ${x.desc} ${x.cat}`.toLowerCase().includes(query))
      : all.filter((x) => inCat(x, cat));
    const p = app.current();
    list.innerHTML = rows.map((x) => {
      const n = p ? p.inds.filter((i) => i.def.id === x.id).length : 0;
      const star = favs.has(x.id);
      return `<div class="ind-row${x.error ? ' bad' : ''}" data-id="${esc(x.id)}">
        <button class="ind-star${star ? ' on' : ''}" data-act="fav" title="${star ? 'Quitar de favoritos' : 'Añadir a favoritos'}">${star ? '★' : '☆'}</button>
        <div class="ind-txt"><b>${esc(x.title)}</b>${x.short && x.short !== x.title ? `<span class="ind-short">${esc(x.short)}</span>` : ''}<small>${x.error ? `⚠ ${esc(x.error)}` : esc(x.desc)}</small></div>
        ${n ? `<span class="ind-on" title="En el gráfico activo">${x.kind === 'native' ? '✓' : `✓ ${n}`}</span>` : ''}
        <span class="ind-kind ${x.kind}">${{ native: 'Nativo', std: 'Pine', user: 'Mío' }[x.kind]}</span>
        <span class="ind-btns">${x.kind === 'user' ? '<button data-act="edit" title="Editar el código">✎</button>' : x.kind === 'std' ? '<button data-act="view" title="Ver el código (y guardar una copia editable)">{ }</button>' : ''}${x.kind !== 'native' ? '<button data-act="menu" title="Más">⋯</button>' : ''}</span>
      </div>`;
    }).join('') || `<div class="ind-empty">${query ? 'Sin resultados' : cat === 'Favoritos' ? 'Marca indicadores con ☆ para tenerlos aquí' : cat === 'Mis scripts' ? (aiReady() ? 'Aún no tienes scripts: pulsa «＋ Nuevo», «⤓ Importar» o «✦ Crear con IA»' : 'Aún no tienes scripts: pulsa «＋ Nuevo» o «⤓ Importar»') : 'Vacío'}</div>`;
  };
  const inCat = (x, c) => (c === 'Favoritos' ? favs.has(x.id) : x.cat === c);

  cats.onclick = (e) => { const b = e.target.closest('[data-cat]'); if (!b) return; cat = lastCat = b.dataset.cat; q.value = ''; render(); };
  q.oninput = render;
  back.querySelector('.ind-top').onclick = (e) => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'new') openPineEditor(null);
    else if (a === 'import') openImport();
    else if (a === 'ai') { close(); app.ai.create(); }
  };
  back.querySelector('[data-act=exportall]').onclick = exportAll;
  list.onclick = (e) => {
    const row = e.target.closest('.ind-row');
    if (!row) return;
    const id = row.dataset.id;
    const act = e.target.closest('[data-act]')?.dataset.act;
    const x = catalog().find((c) => c.id === id);
    if (act === 'fav') { if (favs.has(id)) favs.delete(id); else favs.add(id); saveFavs(); render(); return; }
    if (act === 'edit') { openPineEditor(id); return; }
    if (act === 'view') { const s = STD.find((t) => `std:${t.id}` === id); openPineEditor(null, { source: s.src, name: `${x.title} (copia)` }); return; }
    if (act === 'menu') { rowMenu(e.target.getBoundingClientRect(), x, render); return; }
    if (x.error) { showError(getDef(id) ?? { id, title: x.title }, x.error); return; }
    const p = app.current();
    if (!p) return;
    if (x.kind === 'native' && p.hasIndicator(id)) p.removeIndicator(id);
    else if (!p.addIndicator({ id })) { app.toast('Indicadores', `No se pudo añadir «${x.title}»`); return; }
    app.onChange();
    render();
  };
  back.querySelector('.x').onclick = close;
  back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
  back.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  render();
  // pestaña de la categoría con resultados (si la recordada está vacía, la primera que tenga algo)
  requestAnimationFrame(() => q.focus());
  return { close, render };
}

function rowMenu(r, x, rerender) {
  const items = [];
  if (x.kind === 'user') {
    items.push({ label: '✎ Editar código', onClick: () => openPineEditor(x.id) });
    items.push({ label: 'Renombrar…', onClick: async () => {
      const s = getScript(x.id);
      const v = (await ask('Renombrar script', { label: 'Nombre', value: s.name, ok: 'Guardar' }))?.trim();
      if (v) { await saveScript(x.id, v, s.source); rerender(); }
    } });
    items.push({ label: 'Descripción…', onClick: async () => {
      const s = getScript(x.id);
      const v = await ask('Descripción del script', { label: 'Texto corto (se ve en la lista)', value: s.desc ?? '', ok: 'Guardar' });
      if (v !== null) { await saveScript(x.id, s.name, s.source, v.trim()); rerender(); }
    } });
    items.push({ label: 'Duplicar', onClick: async () => { const s = getScript(x.id); await saveScript(newId(s.name), `${s.name} (copia)`, s.source, s.desc); rerender(); } });
  }
  items.push('-');
  items.push({ label: 'Exportar código (.pine)', onClick: () => exportScript(x.id, 'pine') });
  items.push({ label: 'Exportar paquete (.cmind.json) <span class="muted">código + ajustes</span>', onClick: () => exportScript(x.id, 'pkg') });
  if (x.kind === 'user') {
    items.push('-');
    items.push({ label: 'Eliminar script…', danger: true, onClick: async () => {
      const used = app.panes().filter((p) => p.hasIndicator(x.id)).length;
      if (!(await confirmBox(`¿Eliminar «${x.title}»?${used ? ` Se quitará de ${used} gráfico(s).` : ''} Exporta antes si quieres conservarlo.`, { title: 'Eliminar script', ok: 'Eliminar', danger: true }))) return;
      for (const p of app.panes()) while (p.hasIndicator(x.id)) p.removeIndicator(x.id, true);
      await fetch(`/api/scripts/${encodeURIComponent(x.id)}`, { method: 'DELETE' });
      favs.delete(x.id); saveFavs();
      await refreshScripts();
      for (const p of app.panes()) { p.renderIndicatorLegend(); p.compute(true); }
      app.onChange();
      rerender();
    } });
  }
  popMenu(r.left - 200, r.bottom + 2, items);
}

// ---------- Importar ----------
function openImport() {
  const back = document.createElement('div');
  back.className = 'modal';
  back.innerHTML = `<div class="dialog settings imp-dlg">
    <div class="dialog-head"><b>Importar indicador</b><span class="spacer"></span><button class="x">✕</button></div>
    <div class="settings-body">
      <p class="muted imp-note">Pega el código de Pine Script (v4, v5 o v6) o elige un archivo <b>.pine</b>, <b>.txt</b> o un paquete <b>.cmind.json</b> exportado desde MonitorMarket. Solo importa scripts que tengas derecho a usar.</p>
      <div class="imp-row"><label>Nombre</label><input type="text" class="imp-name" placeholder="(se toma del indicator(…))"></div>
      <textarea class="imp-src" spellcheck="false" placeholder="//@version=6&#10;indicator(&quot;Mi indicador&quot;, overlay=true)&#10;plot(ta.ema(close, 21))"></textarea>
      <div class="imp-check"></div>
    </div>
    <div class="settings-foot"><button class="file">Elegir archivo…</button><input type="file" accept=".pine,.txt,.json,.cmind" hidden><span class="err"></span><span class="spacer"></span><button class="cancel">Cancelar</button><button class="ok">Importar</button></div>
  </div>`;
  document.body.append(back);
  const name = back.querySelector('.imp-name'), src = back.querySelector('.imp-src'), err = back.querySelector('.err'), file = back.querySelector('input[type=file]');
  const chk = back.querySelector('.imp-check');
  let pkgs = null; // paquete(s) .cmind.json leídos
  const close = () => back.remove();
  // comprobación en vivo: se compila y se prueba con las velas del gráfico activo mientras pegas o eliges el archivo
  let chkTimer = 0, lastChk = null;
  const runCheck = () => {
    clearTimeout(chkTimer);
    chkTimer = setTimeout(() => {
      const code = pkgs ? (pkgs.length === 1 ? pkgs[0].source : '') : src.value;
      if (!code.trim()) { chk.innerHTML = ''; lastChk = null; return; }
      lastChk = checkPine(code);
      chk.innerHTML = lastChk.ok
        ? `<span class="good">✓ Compila · «${esc(lastChk.def.title)}» · ${lastChk.def.overlay === false ? 'panel propio' : 'sobre el precio'}</span>`
        : `<span class="bad">✗ ${lastChk.line ? `línea ${lastChk.line} · ` : ''}${esc(lastChk.error)}</span>${aiReady() ? '<button class="pe-ai" title="La IA lo corrige y te lo devuelve listo para añadir">✦ Corregir con IA</button>' : ''}`;
    }, 350);
  };
  chk.onclick = (e) => {
    if (!e.target.closest('.pe-ai') || !lastChk || lastChk.ok) return;
    const code = pkgs?.length === 1 ? pkgs[0].source : src.value;
    close();
    app.ai.ask({ source: code, error: lastChk.error, line: lastChk.line, name: name.value.trim() || titleOf(code) || '' });
  };
  src.oninput = () => { pkgs = null; if (!name.dataset.touched) name.value = titleOf(src.value) ?? ''; err.textContent = ''; runCheck(); };
  name.oninput = () => { name.dataset.touched = '1'; };
  back.querySelector('.file').onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0];
    if (!f) return;
    const text = await f.text();
    err.textContent = '';
    pkgs = null;
    if (/\.json$|\.cmind$/i.test(f.name) || /^\s*\{/.test(text)) {
      try {
        const j = JSON.parse(text);
        if (j.format !== PKG && j.format !== PKG_OLD) throw new Error('no es un paquete de MonitorMarket');
        pkgs = Array.isArray(j.scripts) ? j.scripts : [j];
        if (pkgs.length === 1) { src.value = pkgs[0].source; name.value = pkgs[0].name ?? ''; }
        else { src.value = pkgs.map((p) => `// ── ${p.name} ──`).join('\n'); name.value = `${pkgs.length} scripts`; }
      } catch (e) { err.textContent = `Archivo no válido: ${e.message}`; }
    } else {
      src.value = text;
      name.value = titleOf(text) ?? f.name.replace(/\.[^.]+$/, '');
    }
    runCheck();
  };
  back.querySelector('.cancel').onclick = close;
  back.querySelector('.x').onclick = close;
  back.querySelector('.ok').onclick = async () => {
    const list = pkgs ?? [{ name: name.value.trim() || titleOf(src.value) || 'Mi indicador', source: src.value }];
    if (!list[0]?.source?.trim()) { err.textContent = 'No hay código'; return; }
    const bad = [];
    let lastId = null;
    for (const p of list) {
      try { compilePine(p.source, { id: 'pine:check' }); } catch (e) { bad.push(`${p.name}: ${e.message}`); }
      lastId = newId(p.name);
      try { await saveScript(lastId, p.name ?? 'Script', p.source, p.desc ?? ''); } catch (e) { err.textContent = e.message; return; }
      if (pkgs && p.inputs && Object.keys(p.inputs).length) pendingInputs.set(lastId, p.inputs);
    }
    close();
    lastCat = 'Mis scripts';
    document.querySelector('.ind-dlg') && openIndicators();
    if (bad.length) { app.toast('Importado con errores', 'Ábrelo en el editor para ver la línea'); if (list.length === 1) openPineEditor(lastId); }
    else if (list.length === 1 && (await confirmBox(`«${list[0].name}» importado. ¿Añadirlo al gráfico activo?`, { title: 'Importar', ok: 'Añadir' }))) addToCurrent(lastId);
    else app.toast('Importar', `${list.length} script(s) en «Mis scripts»`);
  };
  requestAnimationFrame(() => src.focus());
}
const pendingInputs = new Map(); // ajustes de un paquete importado: se aplican la primera vez que se añade

function addToCurrent(id) {
  const p = app.current();
  if (!p) return;
  const inputs = pendingInputs.get(id);
  pendingInputs.delete(id);
  if (p.addIndicator({ id, inputs })) app.onChange();
  document.querySelector('.ind-dlg') && openIndicators();
}

// ---------- Editor de Pine ----------
const errLine_ = (e) => e?.pineLine ?? (Number(/^l[ií]nea (\d+)/i.exec(e?.message ?? '')?.[1]) || undefined);
const errText = (e) => e?.raw ?? String(e?.message ?? e).replace(/^l[ií]nea \d+:\s*/i, '');
/**
 * @param {string|null} id   script del usuario a editar (null = nuevo)
 * @param {{source?:string,name?:string}} seed código inicial (nuevo o copia de uno estándar)
 */
export function openPineEditor(id, seed = {}) {
  const s = id ? getScript(id) : null;
  const back = document.createElement('div');
  back.className = 'modal';
  back.innerHTML = `<div class="dialog pine-dlg">
    <div class="dialog-head"><b>Editor de Pine</b><input type="text" class="pe-name" placeholder="Nombre" spellcheck="false"><span class="spacer"></span><button class="x">✕</button></div>
    <div class="pe-wrap"><pre class="pe-gutter"></pre><textarea class="pe-src" spellcheck="false" wrap="off"></textarea></div>
    <div class="pe-msgs"></div>
    <div class="settings-foot"><button class="pe-check" title="Compilar y probar con las velas del gráfico activo (Ctrl+Enter)">Compilar</button>${aiReady() ? '<button class="pe-ai-edit" title="Pídele a la IA un cambio en este script (añadir alertas, otra media, colores…)">✦ Pedir a la IA</button>' : ''}<span class="pe-pos muted"></span><span class="spacer"></span><button class="cancel">Cerrar</button><button class="pe-save" title="Ctrl+S">Guardar</button><button class="ok">Guardar y añadir</button></div>
  </div>`;
  document.body.append(back);
  const ta = back.querySelector('.pe-src'), gut = back.querySelector('.pe-gutter'), msgs = back.querySelector('.pe-msgs'), name = back.querySelector('.pe-name'), pos = back.querySelector('.pe-pos');
  ta.value = (seed.replace ? seed.source : null) ?? s?.source ?? seed.source ?? '//@version=6\nindicator("Mi indicador", overlay = true)\n\nlen = input.int(21, "Longitud", minval = 1)\nplot(ta.ema(close, len), "EMA", color.orange, 2)\n';
  name.value = s?.name ?? seed.name ?? titleOf(ta.value) ?? 'Mi indicador';
  let curId = id;
  let dirty = !!(seed.replace && s && seed.source !== s.source); // versión nueva de la IA aún sin guardar
  let errLine = 0;
  const lines = () => ta.value.split('\n').length;
  const paintGutter = () => {
    const n = lines();
    let h = '';
    for (let i = 1; i <= n; i++) h += i === errLine ? `<b>${i}</b>\n` : `${i}\n`;
    gut.innerHTML = h;
    gut.scrollTop = ta.scrollTop;
  };
  const caret = () => {
    const before = ta.value.slice(0, ta.selectionStart);
    const ln = before.split('\n').length, col = ta.selectionStart - before.lastIndexOf('\n');
    pos.textContent = `Ln ${ln}, Col ${col}`;
  };
  const gotoLine = (ln) => {
    const L = ta.value.split('\n');
    let off = 0;
    for (let i = 0; i < ln - 1 && i < L.length; i++) off += L[i].length + 1;
    ta.focus();
    ta.setSelectionRange(off, off + (L[ln - 1]?.length ?? 0));
    ta.scrollTop = Math.max(0, (ln - 5) * parseFloat(getComputedStyle(ta).lineHeight));
    caret();
  };
  const show = (kind, text, line) => {
    errLine = kind === 'err' ? line ?? 0 : 0;
    msgs.innerHTML = `<div class="pe-msg ${kind}">${line ? `<a data-ln="${line}">línea ${line}</a> · ` : ''}${esc(text)}${kind === 'err' && aiReady() ? '<button class="pe-ai" title="La IA lo corrige y te lo devuelve listo para aplicar">✦ Corregir con IA</button>' : ''}</div>`;
    lastErr = kind === 'err' ? { error: text, line } : null;
    paintGutter();
  };
  let lastErr = null;
  // a la IA (panel derecho): se cierra el editor sin guardar; el código va en el mensaje y la respuesta trae
  // «Aplicar» para guardarlo en este mismo script
  const toAi = (extra) => {
    back.remove();
    app.ai.ask({ source: ta.value, target: curId, name: name.value.trim() || titleOf(ta.value) || '', ...extra });
  };
  msgs.onclick = (e) => {
    const a = e.target.closest('[data-ln]');
    if (a) gotoLine(Number(a.dataset.ln));
    else if (e.target.closest('.pe-ai') && lastErr) toAi(lastErr);
  };
  const aiEdit = back.querySelector('.pe-ai-edit');
  if (aiEdit) aiEdit.onclick = async () => {
    const r = (await ask('Pedir a la IA', { label: '¿Qué quieres cambiar en el script?', value: '', ok: 'Enviar a la IA', placeholder: 'p. ej. añade una alerta cuando cruce el nivel 70' }))?.trim();
    if (r) toAi({ request: r });
  };

  /** Compila y lo prueba con las velas del gráfico activo. Devuelve true si no hay errores. */
  const check = () => {
    let def;
    const t0 = performance.now();
    try { def = compilePine(ta.value, { id: curId ?? 'pine:nuevo' }); } catch (e) { show('err', errText(e), errLine_(e)); return false; }
    const p = app.current();
    if (p?.bars?.length) {
      try {
        def.compute({ bars: p.bars, tf: p.tf, inputs: defaults(def), symbol: p.symbol, mintick: p.ctx.meta(p.symbol)?.tick ?? 10 ** -(p.precision ?? 2), series: (k) => p.seriesFor(k) });
      } catch (e) { show('err', `al ejecutar: ${errText(e)}`, errLine_(e)); return false; }
    }
    const ms = Math.round(performance.now() - t0);
    show('ok', `Sin errores · «${def.title}» · ${def.overlay === false ? 'panel propio' : 'sobre el precio'} · ${def.inputs.filter((i) => i.id).length} ajustes · ${def.plots.length} plots${p?.bars?.length ? ` · ${p.bars.length} velas en ${ms} ms` : ''}`);
    return true;
  };
  const save = async (andAdd) => {
    const ok = check();
    const nm = name.value.trim() || titleOf(ta.value) || 'Mi indicador';
    if (!curId) curId = newId(nm);
    try { await saveScript(curId, nm, ta.value); } catch (e) { show('err', `No se pudo guardar: ${e.message}`); return; }
    dirty = false;
    if (ok) msgs.querySelector('.pe-msg')?.append(' · guardado ✓');
    else app.toast('Guardado con errores', 'El indicador mostrará «⚠ error» hasta que lo corrijas');
    if (andAdd && ok) { addToCurrent(curId); close(true); }
    document.querySelector('.ind-dlg') && openIndicators();
  };
  const close = async (force) => {
    if (!force && dirty && !(await confirmBox('Hay cambios sin guardar. ¿Cerrar igualmente?', { title: 'Editor de Pine', ok: 'Cerrar sin guardar', danger: true }))) return;
    back.remove();
  };

  let nameTouched = !!id;
  ta.addEventListener('input', () => { dirty = true; errLine = 0; paintGutter(); caret(); if (!nameTouched) name.value = titleOf(ta.value) ?? name.value; });
  ta.addEventListener('scroll', () => { gut.scrollTop = ta.scrollTop; });
  ta.addEventListener('click', caret);
  ta.addEventListener('keyup', caret);
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const a = ta.selectionStart, b = ta.selectionEnd, v = ta.value;
      const ls = v.lastIndexOf('\n', a - 1) + 1;
      if (a === b && !e.shiftKey) { ta.setRangeText('    ', a, b, 'end'); }
      else {
        const le = v.indexOf('\n', b - 1) === -1 ? v.length : v.indexOf('\n', b - (b > a && v[b - 1] === '\n' ? 1 : 0));
        const block = v.slice(ls, le);
        const out = e.shiftKey ? block.replace(/^( {1,4}|\t)/gm, '') : block.replace(/^/gm, '    ');
        ta.setRangeText(out, ls, le, 'select');
      }
      ta.dispatchEvent(new Event('input'));
    } else if (e.key === 'Enter' && !e.ctrlKey) {
      // mantener la sangría (y añadir un nivel tras if/for/while/=>/switch…)
      e.preventDefault();
      const a = ta.selectionStart, v = ta.value;
      const line = v.slice(v.lastIndexOf('\n', a - 1) + 1, a);
      let ind = /^\s*/.exec(line)[0];
      if (/(=>\s*$)|^\s*(if|else|for|while|switch|type|method)\b/.test(line) || /=\s*(if|switch|for|while)\b/.test(line)) ind += '    ';
      ta.setRangeText('\n' + ind, a, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
    } else if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(false); }
    else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); check(); }
  });
  name.addEventListener('input', () => { dirty = true; nameTouched = true; });
  back.querySelector('.pe-check').onclick = check;
  back.querySelector('.pe-save').onclick = () => save(false);
  back.querySelector('.ok').onclick = () => save(true);
  back.querySelector('.cancel').onclick = () => close();
  // el ✕ de la cabecera lo usa también Esc (dialog.js): que pregunte si hay cambios
  back.querySelector('.x').onclick = () => close();
  paintGutter();
  if (seed.replace) check();
  else if (id && defError(id)) check();
  requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(0, 0); caret(); });
}

// ---------- Pine escrito por la IA (asistente del panel derecho) ----------
const aiReady = () => !!app?.ai?.ready();
/** Compila el script y lo prueba con las velas del gráfico activo. → {ok:true, def} | {ok:false, error, line} */
export function checkPine(source, id = 'pine:check') {
  let def;
  try { def = compilePine(source, { id }); } catch (e) { return { ok: false, error: errText(e), line: errLine_(e) }; }
  const p = app?.current();
  if (p?.bars?.length) {
    try {
      def.compute({ bars: p.bars, tf: p.tf, inputs: defaults(def), symbol: p.symbol, mintick: p.ctx.meta(p.symbol)?.tick ?? 10 ** -(p.precision ?? 2), series: (k) => p.seriesFor(k) });
    } catch (e) { return { ok: false, error: `al ejecutar: ${errText(e)}`, line: errLine_(e) }; }
  }
  return { ok: true, def };
}
/**
 * Guarda en «Mis scripts» un script de la IA y lo añade al gráfico activo (si no estaba ya).
 * `target` = script que se pidió corregir: se guarda encima (los gráficos que lo usan se recargan).
 * Si no compila no se guarda nada y se devuelve el error.
 */
export async function savePineFromAI(source, { target = null, id = null } = {}) {
  const chk = checkPine(source, target ?? id ?? 'pine:ia');
  if (!chk.ok) return chk;
  const into = target && getScript(target) ? target : id && getScript(id) ? id : null;
  const nm = titleOf(source) ?? chk.def.title ?? 'Indicador IA';
  const sid = into ?? newId(nm);
  await saveScript(sid, nm, source, into ? undefined : 'Creado con el asistente IA');
  const p = app.current();
  let added = false;
  if (p && !p.hasIndicator(sid)) { addToCurrent(sid); added = true; }
  document.querySelector('.ind-dlg') && openIndicators();
  return { ok: true, id: sid, name: nm, added, updated: !!into };
}

// ---------- Error de un indicador (clic en «⚠ error» de la leyenda) ----------
export function showError(def, err) {
  const id = def?.id;
  const user = id?.startsWith('pine:') && getScript(id);
  const back = document.createElement('div');
  back.className = 'modal';
  back.innerHTML = `<div class="dialog mini">
    <div class="dialog-head"><b>⚠ ${esc(def?.shortTitle ?? def?.title ?? id ?? 'Indicador')}</b><span class="spacer"></span><button class="x">✕</button></div>
    <div class="settings-body"><p class="pe-msg err">${esc(err ?? 'Error desconocido')}</p>
    <p class="muted">${user ? 'Ábrelo en el editor para corregirlo; al guardar se actualiza en todos los gráficos.' : byId.has(id) ? 'Es un indicador nativo: avísame si se repite.' : 'Puedes ver su código y guardar una copia editable.'}</p></div>
    <div class="settings-foot"><span class="spacer"></span><button class="cancel">Cerrar</button>${user || id?.startsWith('std:') ? '<button class="ok">Abrir en el editor</button>' : ''}</div>
  </div>`;
  document.body.append(back);
  const close = () => back.remove();
  back.querySelector('.x').onclick = close;
  back.querySelector('.cancel').onclick = close;
  back.querySelector('.ok')?.addEventListener('click', () => {
    close();
    if (user) openPineEditor(id);
    else { const s = STD.find((t) => `std:${t.id}` === id); openPineEditor(null, { source: s?.src, name: `${def.title} (copia)` }); }
  });
}

/** "BINANCE:ETHUSDT.P", "TVC:DXY", "GOLD", "LBANK:GOLDUSDT.P"… → id de un símbolo nuestro (o null). */
export function makeResolver(symbols) {
  const byTv = new Map(), byKey = new Map();
  for (const m of symbols) {
    const id = m.id ?? m.symbol;
    if (m.tv) byTv.set(m.tv.toUpperCase(), id);
    for (const k of [id, m.symbol, m.alias, m.alias && `${m.alias}USDT`, m.display].filter(Boolean)) {
      const K = String(k).toUpperCase();
      if (!byKey.has(K) || m.exchange === 'Binance') byKey.set(K, id);
    }
  }
  const EXTRA = { 'TVC:USOIL': 'CTX:CL', 'TVC:UKOIL': 'CTX:BRN', 'CRYPTOCAP:BTC.D': 'CTX:BTCD', 'CRYPTOCAP:USDT.D': 'CTX:USDTD' };
  return (raw) => {
    const s = String(raw ?? '').trim().toUpperCase();
    if (!s) return null;
    if (byTv.has(s)) return byTv.get(s);
    if (EXTRA[s] && byKey.has(EXTRA[s])) return EXTRA[s];
    if (byKey.has(s)) return byKey.get(s);
    const [ex, rest] = s.includes(':') ? s.split(/:(.*)/s) : ['', s];
    const base = rest.replace(/\.P$/, '');
    if (ex === 'BYBIT' && byKey.has(`BYBIT:${base}`)) return `BYBIT:${base}`;
    return byKey.get(base) ?? byKey.get(base.replace(/PERP$/, '')) ?? null;
  };
}
