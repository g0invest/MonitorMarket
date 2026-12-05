// Asistente de IA (panel derecho, debajo de Trading demo), con aspecto de app de mensajes. Sin una IA conectada en
// Servicios y APIs, el panel explica cómo conectarla.
// · Pregunta sobre el gráfico ACTIVO: el servidor añade el resumen del gráfico (velas, indicadores, estructura, dibujos,
//   agenda) y, si se marca, una captura. La clave nunca pasa por aquí.
// · La respuesta llega en streaming; «Detener» corta también la llamada al proveedor.
// · El texto de la IA se pinta con un Markdown mínimo y seguro: todo se escapa antes (nunca HTML de la respuesta).
// · La conversación vive solo en esta ventana (no se guarda en disco).
import { LANG, LOCALE } from './i18n.js';
import { chartTimeZone, fromChartTime } from './time.js';

const EN = LANG === 'en';
const PREF = 'cm.ai';
const MAX_Q = 12_000; // caracteres por mensaje (un script de Pine para corregir cabe de sobra)
const PINE_START = EN ? 'Create an indicator that ' : 'Crea un indicador que ';
const QUICK = EN ? [
  ['Analyze the chart', 'Analyze the chart: trend per timeframe, structure, key levels and what to watch now.'],
  ['Key levels', 'What are the key levels (support, resistance, liquidity) closest to the price, and why?'],
  ['Scenarios', 'Give me a bullish and a bearish scenario, each with its confirmation and invalidation.'],
  ['Last candles', 'What happened in the last candles and what does it suggest?'],
  ['Calendar', 'Is there anything in the economic calendar that could move this asset today or tomorrow?'],
] : [
  ['Analiza el gráfico', 'Analiza el gráfico: tendencia por temporalidad, estructura, niveles clave y qué vigilar ahora.'],
  ['Niveles clave', '¿Cuáles son los niveles clave (soportes, resistencias, liquidez) más cercanos al precio y por qué?'],
  ['Escenarios', 'Dame un escenario alcista y uno bajista, cada uno con su confirmación e invalidación.'],
  ['Últimas velas', '¿Qué ha pasado en las últimas velas y qué sugiere?'],
  ['Agenda', '¿Hay algo en la agenda económica que pueda mover este activo hoy o mañana?'],
];
const I = {
  send: '<svg viewBox="0 0 20 20"><path d="M10 15.5v-11M5.5 9L10 4.5 14.5 9"/></svg>',
  stop: '<svg viewBox="0 0 20 20"><rect x="5.5" y="5.5" width="9" height="9" rx="1.5"/></svg>',
  cam: '<svg viewBox="0 0 20 20"><path d="M3 7.2c0-.9.7-1.6 1.6-1.6h1.9l1.2-1.8h4.6l1.2 1.8h1.9c.9 0 1.6.7 1.6 1.6v7.2c0 .9-.7 1.6-1.6 1.6H4.6c-.9 0-1.6-.7-1.6-1.6z"/><circle cx="10" cy="10.6" r="2.8"/></svg>',
  chart: '<svg viewBox="0 0 20 20"><path d="M6 3.5v13M14 3.5v13"/><rect x="4" y="6.5" width="4" height="6" rx=".8"/><rect x="12" y="8.5" width="4" height="4.5" rx=".8"/></svg>',
  down: '<svg viewBox="0 0 20 20"><path d="M10 4.5v11M5.5 11l4.5 4.5 4.5-4.5"/></svg>',
  chev: '<svg viewBox="0 0 20 20"><path d="M8 5.5l4.5 4.5L8 14.5"/></svg>',
  fresh: '<svg viewBox="0 0 20 20"><path d="M4 10a6 6 0 1 0 1.8-4.3M4 3.5v3.2h3.2"/></svg>',
  copy: '<svg viewBox="0 0 20 20"><rect x="7" y="7" width="9" height="9" rx="1.5"/><path d="M13 4.5H5.5A1.5 1.5 0 0 0 4 6v7.5"/></svg>',
  plus: '<svg viewBox="0 0 20 20"><path d="M10 4.5v11M4.5 10h11"/></svg>',
  edit: '<svg viewBox="0 0 20 20"><path d="M12.8 4.2l3 3-8.6 8.6H4.2v-3z"/></svg>',
  spark: '<svg viewBox="0 0 20 20"><path d="M10 2.8l1.6 4.1 4.1 1.6-4.1 1.6L10 14.2l-1.6-4.1-4.1-1.6 4.1-1.6zM15.3 13.2l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/></svg>',
};

export class AiPanel {
  /**
   * @param {HTMLElement} el
   * @param {{current:()=>any, meta:(s:string)=>any, display:(m:any)=>string, openApis:()=>void, onAvailability:(ready:boolean)=>void}} ctx
   */
  constructor(el, ctx) {
    this.el = el;
    this.ctx = ctx;
    this.msgs = []; // {role, text, status?, error?, usage?, model?, provider?, stop?, pending?, mode?, target?, pine?}
    this.pineIds = new Map(); // título → script ya guardado en esta conversación (las versiones nuevas lo actualizan)
    this.providers = [];
    this.ctl = null;
    this.pref = (() => { try { return JSON.parse(localStorage.getItem(PREF) || '{}'); } catch { return {}; } })();
    el.innerHTML = `
      <div class="ai-head" data-notr>
        <span class="ai-av">${I.spark}</span>
        <div class="ai-who">
          <b>${EN ? 'AI assistant' : 'Asistente IA'}</b>
          <span class="ai-sub"><i class="ai-on"></i><span class="ai-model"></span><select class="ai-prov" title="${EN ? 'Connected AI' : 'IA conectada'}" hidden></select></span>
        </div>
        <span class="spacer"></span>
        <button class="icon-btn ai-new" title="${EN ? 'New conversation' : 'Nueva conversación'}">${I.fresh}</button>
      </div>
      <div class="ai-body">
        <div class="ai-log" data-notr></div>
        <button class="ai-down" hidden title="${EN ? 'Go to the latest message' : 'Ir al último mensaje'}">${I.down}</button>
      </div>
      <div class="ai-setup" hidden data-notr>
        <span class="ai-av lg">${I.spark}</span>
        <b>${EN ? 'Connect an AI to use the assistant' : 'Conecta una IA para usar el asistente'}</b>
        <p class="muted">${EN ? 'In Settings → Services & APIs: Claude (Anthropic) with your key, or a local model compatible with OpenAI (LM Studio, Ollama). The key is stored encrypted on your PC and only sent to that provider.' : 'En Configuración → Servicios y APIs: Claude (Anthropic) con tu clave, o un modelo local compatible con OpenAI (LM Studio, Ollama). La clave se guarda cifrada en tu PC y solo se envía a ese proveedor.'}</p>
        <button class="ai-open-apis">${EN ? 'Connect in Services & APIs' : 'Conectar en Servicios y APIs'}</button>
      </div>
      <div class="ai-foot fresh" data-notr>
        <div class="ai-chips">${QUICK.map(([l], k) => `<button data-q="${k}">${esc(l)}</button>`).join('')}<button data-pine title="${EN ? 'Describe an indicator: the AI writes it in Pine and you add it to the chart' : 'Describe un indicador: la IA lo escribe en Pine y lo añades al gráfico'}">${EN ? '✦ Indicator' : '✦ Indicador'}</button></div>
        <div class="ai-box">
          <textarea rows="1" maxlength="${MAX_Q}" placeholder="${EN ? 'Ask about the chart or for an indicator…' : 'Pregunta por el gráfico o pide un indicador…'}" title="${EN ? 'Enter sends · Shift+Enter, new line' : 'Enter envía · Mayús+Enter, salto de línea'}"></textarea>
          <div class="ai-bar">
            <button class="ai-cam" aria-pressed="false" title="${EN ? 'Also send an image of the active chart (better reading of what you see; uses more tokens)' : 'Envía también una imagen del gráfico activo (mejor lectura de lo que ves; usa más tokens)'}">${I.cam}<span>${EN ? 'Screenshot' : 'Captura'}</span></button>
            <span class="ai-ctx" title="${EN ? 'The AI reads the active chart' : 'La IA lee el gráfico activo'}">${I.chart}<span></span></span>
            <span class="spacer"></span>
            <button class="ai-send idle">${I.send}</button>
          </div>
        </div>
        <div class="ai-note"></div>
      </div>`;
    this.$ = (s) => el.querySelector(s);
    this.log = this.$('.ai-log');
    this.ta = this.$('textarea');
    this.down = this.$('.ai-down');
    const cam = this.$('.ai-cam');
    const syncCam = () => cam.setAttribute('aria-pressed', String(this.pref.image !== false));
    syncCam();
    cam.onclick = () => { this.pref.image = this.pref.image === false; this.savePref(); syncCam(); this.renderNote(); };
    this.$('.ai-prov').onchange = (e) => { this.pref.provider = e.target.value; this.savePref(); this.renderNote(); };
    this.$('.ai-new').onclick = () => { this.stop(); this.msgs = []; this.started = 0; this.pineIds.clear(); this.render(); this.ta.focus(); };
    this.$('.ai-open-apis').onclick = () => ctx.openApis();
    const ask = (e) => {
      if (e.target.closest('[data-pine]')) return this.startPine();
      const b = e.target.closest('[data-q]');
      if (b && !this.ctl) this.send(QUICK[Number(b.dataset.q)][1]);
    };
    this.$('.ai-chips').onclick = ask;
    this.$('.ai-send').onclick = () => (this.ctl ? this.stop() : this.send(this.ta.value, this.nextOpts()));
    this.ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!this.ctl) this.send(this.ta.value, this.nextOpts()); }
      else if (e.key === 'Escape' && this.ctl) { e.preventDefault(); this.stop(); }
    });
    this.ta.addEventListener('input', () => { this.autosize(); this.syncSend(); this.warm(); });
    this.log.addEventListener('click', (e) => {
      if (e.target.closest('.ai-sugg')) return ask(e);
      const act = e.target.closest('.ai-code [data-act]');
      if (act) return this.codeAction(act);
      const b = e.target.closest('.ai-copy');
      if (!b) return;
      const m = this.msgs[Number(b.dataset.i)];
      if (m) navigator.clipboard.writeText(m.text).then(() => { b.classList.add('ok'); b.title = EN ? 'Copied' : 'Copiado'; setTimeout(() => { b.classList.remove('ok'); b.title = EN ? 'Copy answer' : 'Copiar respuesta'; }, 1400); }).catch(() => {});
    });
    // flecha «ir al último mensaje» cuando subes a leer algo anterior (como en las apps de mensajes)
    this.log.addEventListener('scroll', () => this.syncDown(), { passive: true });
    this.down.onclick = () => this.log.scrollTo({ top: this.log.scrollHeight, behavior: 'smooth' });
    // la etiqueta «gráfico activo» se actualiza sola mientras el panel está a la vista (barato: solo compara un texto)
    this.ctxTimer = setInterval(() => { if (el.offsetParent) this.renderCtx(); }, 1500);
    window.addEventListener('cm-apis-changed', () => this.refresh());
    this.render();
    this.refresh();
  }

  savePref() { try { localStorage.setItem(PREF, JSON.stringify(this.pref)); } catch {} }
  get ready() { return this.providers.filter((p) => p.ready); }
  get provider() { const r = this.ready; return r.find((p) => p.id === this.pref.provider) ?? r[0] ?? null; }

  /** ¿Hay alguna IA conectada? (decide si se ve el botón del panel derecho) */
  async refresh() {
    try { this.providers = (await (await fetch('/api/ai/status')).json()).providers ?? []; } catch { this.providers = []; }
    const r = this.ready;
    const label = (p) => (p.id === 'anthropic' ? `Claude · ${shortModel(p.model)}` : `${p.local ? 'Local' : 'OpenAI'} · ${p.model}`);
    const sel = this.$('.ai-prov');
    sel.innerHTML = r.map((p) => `<option value="${p.id}">${esc(label(p))}</option>`).join('');
    sel.value = this.provider?.id ?? '';
    sel.hidden = r.length < 2;
    const mdl = this.$('.ai-model');
    mdl.hidden = r.length >= 2;
    mdl.textContent = this.provider ? label(this.provider) : (EN ? 'Not connected' : 'Sin conectar');
    this.$('.ai-on').classList.toggle('off', !r.length);
    this.$('.ai-sub').title = this.provider ? `${this.provider.name} · ${this.provider.model}` : '';
    this.$('.ai-setup').hidden = !!r.length;
    this.$('.ai-foot').hidden = !r.length;
    this.$('.ai-body').hidden = !r.length;
    this.$('.ai-new').hidden = !r.length;
    this.renderNote();
    this.ctx.onAvailability?.(r.length > 0);
  }

  renderNote() {
    const p = this.provider;
    if (!p) return;
    const who = p.id === 'anthropic' ? 'Anthropic' : p.local ? (EN ? 'your local model' : 'tu modelo local') : (EN ? 'the configured server' : 'el servidor configurado');
    const img = this.pref.image !== false;
    const note = this.$('.ai-note');
    // a la vista, una línea corta; el detalle completo, al pasar el ratón
    note.textContent = EN
      ? `Shared with ${who}: the active chart${img ? ' and a screenshot' : ''}. Never your keys. Not financial advice.`
      : `Se comparte con ${who}: el gráfico activo${img ? ' y una captura' : ''}. Nunca tus claves. No es asesoría financiera.`;
    note.title = EN
      ? `Sent to ${who}: the active chart (recent candles, indicators, structure, your drawings on this symbol, the calendar)${img ? ' and a screenshot' : ''}. Never your keys or account. Educational, not financial advice.`
      : `Se envía a ${who}: el gráfico activo (velas recientes, indicadores, estructura, tus dibujos de este símbolo, la agenda)${img ? ' y una captura' : ''}. Nunca tus claves ni tu cuenta. Educativo, no es asesoría financiera.`;
  }

  renderCtx() {
    const p = this.ctx.current();
    const m = p && this.ctx.meta(p.symbol);
    const txt = p ? `${m ? this.ctx.display(m) : p.symbol} · ${p.tf}${p.replay ? (EN ? ' · replay' : ' · repetición') : ''}` : '';
    const el = this.$('.ai-ctx span');
    if (el.textContent !== txt) el.textContent = txt;
  }

  /** El botón de enviar se apaga si no hay nada escrito (y se vuelve «Detener» mientras responde). */
  syncSend() {
    const b = this.$('.ai-send');
    b.classList.toggle('idle', !this.ctl && !this.ta.value.trim());
  }

  syncDown() {
    const far = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight > 140;
    if (this.down.hidden === far) this.down.hidden = !far;
  }

  /** Mientras se escribe, el servidor va preparando el resumen del gráfico (la respuesta empieza antes). */
  warm() {
    const p = this.ctx.current();
    if (!p || this.ctl) return;
    const k = `${p.symbol}|${p.tf}`;
    if (this.warmK === k && Date.now() - this.warmAt < 15_000) return;
    this.warmK = k;
    this.warmAt = Date.now();
    const c = this.chartInfo(p);
    fetch('/api/ai/warm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ symbol: c.symbol, tf: c.tf, tz: c.tz, precision: c.precision, lang: c.lang }) }).catch(() => {});
  }

  autosize() { this.ta.style.height = 'auto'; this.ta.style.height = `${Math.min(140, this.ta.scrollHeight + 2)}px`; }

  // ---------- conversación ----------
  render() {
    this.renderCtx();
    if (!this.msgs.length) {
      this.log.innerHTML = `<div class="ai-hello"><span class="ai-av lg">${I.spark}</span><b>${EN ? 'Ask about the chart you are viewing' : 'Pregunta sobre el gráfico que estás viendo'}</b><span class="muted">${EN ? 'It reads the active chart: candles, indicators, structure, your drawings and the calendar. It also writes Pine indicators that you add to the chart with one click. It only answers about the chart and the app.' : 'Lee el gráfico activo: velas, indicadores, estructura, tus dibujos y la agenda. También escribe indicadores en Pine que añades al gráfico con un clic. Solo responde sobre el gráfico y la app.'}</span>
        <div class="ai-sugg">${QUICK.map(([l], k) => `<button data-q="${k}"><span>${esc(l)}</span>${I.chev}</button>`).join('')}<button data-pine><span>${EN ? '✦ Create an indicator (Pine)' : '✦ Crear un indicador (Pine)'}</span>${I.chev}</button></div></div>`;
    } else {
      this.log.innerHTML = `<div class="ai-day">${esc(dayLabel(this.started || this.msgs[0].at))}</div>` + this.msgs.map((m, i) => this.msgHtml(m, i)).join('');
    }
    this.seen = this.msgs.length; // solo los mensajes nuevos entran con animación (repintar no la repite)
    const send = this.$('.ai-send');
    send.innerHTML = this.ctl ? I.stop : I.send;
    send.title = this.ctl ? (EN ? 'Stop (Esc)' : 'Detener (Esc)') : (EN ? 'Send (Enter)' : 'Enviar (Enter)');
    send.classList.toggle('busy', !!this.ctl);
    this.syncSend();
    this.$('.ai-chips').classList.toggle('off', !!this.ctl);
    this.$('.ai-foot').classList.toggle('fresh', !this.msgs.length);
    this.log.scrollTop = this.log.scrollHeight;
    this.syncDown();
  }

  msgHtml(m, i) {
    const time = m.at ? hm(m.at) : '';
    if (m.role === 'user') {
      const meta = [m.ctx ? esc(m.ctx) : '', m.image ? `<span class="ai-ic" title="${EN ? 'With screenshot' : 'Con captura'}">${I.cam}</span>` : '', time].filter(Boolean).join('<i class="ai-sep">·</i>');
      return `<div class="ai-msg user${i >= (this.seen ?? 0) ? ' new' : ''}" data-mi="${i}"><div class="ai-bubble">${userHtml(m.text)}</div><div class="ai-meta">${meta}</div></div>`;
    }
    const typing = m.pending && !m.text ? `<div class="ai-typing"><span class="ai-dots"><i></i><i></i><i></i></span><span>${esc(m.status || (EN ? 'Thinking…' : 'Pensando…'))}</span></div>` : '';
    const notes = [];
    if (m.stop === 'max_tokens') notes.push(EN ? 'Answer cut by length.' : 'Respuesta cortada por longitud.');
    if (m.stop === 'refusal') notes.push(EN ? 'The AI declined this request.' : 'La IA no respondió a esta petición.');
    if (m.stopped) notes.push(EN ? 'Stopped.' : 'Detenida.');
    const u = m.usage;
    const tok = u?.in != null ? `<span title="${esc(`${fmtN(u.in)} ${EN ? 'input' : 'de entrada'} · ${fmtN(u.out)} ${EN ? 'output' : 'de salida'}`)}">${esc(fmtK((u.in ?? 0) + (u.out ?? 0)))} tokens</span>` : '';
    const meta = m.pending ? '' : [time, m.model && !m.error ? esc(shortModel(m.model)) : '', m.error ? '' : tok].filter(Boolean).join('<i class="ai-sep">·</i>');
    return `<div class="ai-msg bot${i >= (this.seen ?? 0) ? ' new' : ''}${m.pending ? ' pending' : ''}${m.error ? ' err' : ''}" data-mi="${i}">
      <span class="ai-av sm">${I.spark}</span>
      <div class="ai-col">
        <div class="ai-bubble">${typing}${m.text ? `<div class="ai-md">${md(m.text, (code, lang, k) => this.codeCard(m, code, lang, k))}</div>` : ''}${m.error ? `<div class="ai-err">${esc(m.error)}</div>` : ''}${notes.length ? `<div class="ai-note-in">${esc(notes.join(' '))}</div>` : ''}</div>
        ${meta ? `<div class="ai-meta">${meta}${m.text ? `<button class="ai-copy" data-i="${i}" title="${EN ? 'Copy answer' : 'Copiar respuesta'}">${I.copy}</button>` : ''}</div>` : ''}
      </div>
    </div>`;
  }

  /** Repinta solo el último mensaje (streaming), como mucho una vez por fotograma. */
  paintLast() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      const i = this.msgs.length - 1;
      const node = this.log.lastElementChild;
      if (i < 0 || !node) return this.render();
      const near = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 80;
      const tmp = document.createElement('div');
      tmp.innerHTML = this.msgHtml(this.msgs[i], i);
      const el = tmp.firstElementChild;
      // si aún está entrando, la animación sigue donde iba (sin saltos ni parpadeo)
      const run = node.getAnimations?.().find((a) => a.animationName === 'ai-in' && a.playState === 'running');
      if (run) { el.classList.add('new'); el.style.animationDelay = `-${Math.round(run.currentTime)}ms`; }
      node.replaceWith(el);
      if (near) this.log.scrollTop = this.log.scrollHeight;
      this.syncDown();
    });
  }

  stop() {
    if (!this.ctl) return;
    this.ctl.abort();
  }

  /**
   * @param {string} raw
   * @param {{mode?:'pine', target?:string|null}} [opts] mode «pine» = petición de código: sin captura ni bloque del
   *   mercado (menos tokens). target = script que se pidió corregir (la respuesta trae «Aplicar al script»).
   */
  async send(raw, opts = {}) {
    const q = String(raw ?? '').trim().slice(0, MAX_Q);
    const prov = this.provider;
    if (!q || this.ctl || !prov) return;
    this.pending = null;
    const pine = opts.mode === 'pine';
    const pane = this.ctx.current();
    const chart = pane ? this.chartInfo(pane) : null;
    const image = pane && !pine && this.pref.image !== false ? this.capture(pane) : null;
    const history = this.msgs.filter((m) => !m.pending && !m.error && m.text && !m.redacted).map((m) => ({ role: m.role, content: m.text })).slice(-16);
    this.ta.value = '';
    this.autosize();
    const now = Date.now();
    if (!this.msgs.length) this.started = now;
    this.msgs.push({ role: 'user', text: q, ctx: pine ? 'Pine' : chart ? `${chart.display} · ${chart.tf}` : '', image: !!image, at: now });
    // la corrección de un script sigue apuntando a él en las respuestas siguientes de la misma conversación
    // (heredado: solo si el script nuevo conserva el título, para no pisarlo con otro indicador distinto)
    const prev = [...this.msgs].reverse().find((m) => m.target);
    const explicit = opts.target !== undefined;
    const target = explicit ? opts.target : prev?.target ?? null;
    const targetTitle = explicit ? opts.targetTitle ?? null : prev?.targetTitle ?? null;
    const bot = { role: 'assistant', text: '', pending: true, status: pine ? (EN ? 'Writing the code…' : 'Escribiendo el código…') : '', provider: prov.name, model: prov.model, at: now, target, targetTitle, explicit };
    this.msgs.push(bot);
    const ctl = new AbortController();
    this.ctl = ctl;
    this.render();
    try {
      const r = await fetch('/api/ai/chat', {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: ctl.signal,
        body: JSON.stringify({ provider: prov.id, question: q, history, chart, image, mode: pine ? 'pine' : undefined }),
      });
      if (!r.ok) { let j = {}; try { j = await r.json(); } catch {} throw new Error(j.error || `HTTP ${r.status}`); }
      const rd = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          let ev;
          try { ev = JSON.parse(line); } catch { continue; }
          if (ev.t === 'text') { bot.text += ev.d; bot.status = ''; }
          else if (ev.t === 'status') bot.status = ev.d === 'thinking' ? (EN ? 'Thinking…' : 'Pensando…') : ev.d;
          else if (ev.t === 'meta') { bot.model = ev.model; bot.provider = ev.provider; }
          else if (ev.t === 'redact') { bot.text = ev.d; bot.redacted = true; }
          else if (ev.t === 'done') { bot.usage = ev.usage; bot.stop = ev.stop; }
          else if (ev.t === 'error') bot.error = ev.d;
          this.paintLast();
        }
      }
      if (!bot.text && !bot.error) bot.error = EN ? 'The AI returned no answer.' : 'La IA no devolvió respuesta.';
      if (!bot.redacted) this.checkCode(bot);
    } catch (e) {
      if (ctl.signal.aborted) bot.stopped = true;
      else bot.error = e.message || String(e);
    } finally {
      bot.pending = false;
      bot.at = Date.now(); // hora de la respuesta, como en una app de mensajes
      this.ctl = null;
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.render();
    }
  }

  // ---------- indicadores de Pine escritos por la IA ----------
  /** Deja escrito el comienzo de la petición («Crea un indicador que …») para que el usuario la complete. */
  startPine() {
    if (!this.provider) return;
    if (!this.ta.value.trim()) this.ta.value = PINE_START;
    this.pending = { mode: 'pine', prefix: this.ta.value };
    this.autosize();
    this.syncSend();
    requestAnimationFrame(() => { this.ta.focus(); this.ta.setSelectionRange(this.ta.value.length, this.ta.value.length); });
  }

  /** Opciones del próximo envío escrito a mano: modo «pine» si se empezó con «✦ Indicador» (y se mantuvo el comienzo). */
  nextOpts() {
    const p = this.pending;
    if (!p) return {};
    if (p.prefix && !this.ta.value.startsWith(p.prefix.trim().split(' ').slice(0, 2).join(' '))) return {};
    return p.target !== undefined ? { mode: p.mode, target: p.target, targetTitle: p.targetTitle } : { mode: p.mode };
  }

  /** Corregir o cambiar un script (desde el editor o el importador): el código va en el mensaje. */
  askPine({ source, error, line, request, target = null, name = '' }) {
    const nm = name ? ` («${name}»)` : '';
    const text = error
      ? (EN ? `Fix this Pine script${nm}. MonitorMarket error: ${line ? `line ${line}: ` : ''}${error}` : `Corrige este script de Pine${nm}. Error en MonitorMarket: ${line ? `línea ${line}: ` : ''}${error}`)
      : request;
    const msg = `${text}\n\n${EN ? 'Current script' : 'Script actual'}${nm}:\n\`\`\`pine\n${String(source ?? '').trim()}\n\`\`\``;
    if (msg.length > MAX_Q) { this.msgs.push({ role: 'assistant', text: '', error: EN ? 'The script is too long to send to the AI (12,000 characters at most).' : 'El script es demasiado largo para enviarlo a la IA (12.000 caracteres como mucho).', at: Date.now() }); this.render(); return; }
    const targetTitle = pineTitle(source ?? '');
    if (this.ctl) { this.ta.value = msg; this.pending = { mode: 'pine', target, targetTitle }; this.autosize(); this.syncSend(); return; }
    this.send(msg, { mode: 'pine', target, targetTitle });
  }

  /** Cada bloque de Pine de la respuesta se compila y se prueba con el gráfico activo antes de ofrecer «Añadir». */
  checkCode(m) {
    const blocks = codeBlocks(m.text);
    if (!blocks.length || !this.ctx.pine) return;
    m.pine = {};
    blocks.forEach((b, k) => {
      const r = this.ctx.pine.check(b.code);
      m.pine[k] = r.ok ? { kind: 'ok', text: `${EN ? 'Compiles' : 'Compila'} · ${r.def.overlay === false ? (EN ? 'own pane' : 'panel propio') : (EN ? 'over price' : 'sobre el precio')}` } : { kind: 'err', error: r.error, line: r.line };
    });
  }

  codeCard(m, code, lang, k) {
    if (m.pending || !this.ctx.pine) return null;
    const st = m.pine?.[k] ?? {};
    const lines = code.split('\n').length;
    const done = st.kind === 'done';
    const main = this.targetOf(m, code) ? (EN ? 'Apply to script' : 'Aplicar al script') : (EN ? 'Add to chart' : 'Añadir al gráfico');
    return `<div class="ai-code${st.kind === 'err' ? ' bad' : ''}" data-k="${k}">
      <div class="ai-code-head"><b>Pine Script</b><span>${lines} ${EN ? 'lines' : 'líneas'}</span><span class="spacer"></span><button class="ai-cbtn ic" data-act="copy" title="${EN ? 'Copy code' : 'Copiar el código'}">${I.copy}</button></div>
      <pre>${esc(code)}</pre>
      <div class="ai-code-foot">
        <button class="ai-cbtn${st.kind === 'err' ? '' : ' main'}" data-act="add"${done ? ' disabled' : ''}>${I.plus}<span>${done ? esc(st.text) : main}</span></button>
        <button class="ai-cbtn" data-act="edit" title="${EN ? 'Open it in the Pine editor to review or change it' : 'Ábrelo en el editor de Pine para revisarlo o cambiarlo'}">${I.edit}<span>${EN ? 'Editor' : 'Editor'}</span></button>
        ${st.kind === 'ok' ? `<span class="ai-code-st ok">✓ ${esc(st.text)}</span>` : ''}
      </div>
      ${st.kind === 'err' ? `<div class="ai-code-err"><span>✗ ${st.line ? `${EN ? 'line' : 'línea'} ${st.line} · ` : ''}${esc(st.error)}</span><button class="ai-cbtn fix" data-act="fix">${I.spark}<span>${EN ? 'Ask for a fix' : 'Pedir corrección'}</span></button></div>` : ''}
    </div>`;
  }

  async codeAction(btn) {
    const node = btn.closest('[data-mi]');
    const i = Number(node?.dataset.mi), k = Number(btn.closest('.ai-code').dataset.k);
    const m = this.msgs[i];
    const code = codeBlocks(m?.text ?? '')[k]?.code;
    if (!code) return;
    const act = btn.dataset.act;
    if (act === 'copy') {
      navigator.clipboard.writeText(code).then(() => { btn.classList.add('ok'); setTimeout(() => btn.classList.remove('ok'), 1400); }).catch(() => {});
      return;
    }
    const title = pineTitle(code);
    const target = this.targetOf(m, code);
    const sid = target ?? (title ? this.pineIds.get(title) : null) ?? null;
    if (act === 'edit') { this.ctx.pine.edit(code, sid); return; }
    if (act === 'fix') {
      const st = m.pine?.[k];
      if (!st || st.kind !== 'err' || this.ctl) return;
      this.send(EN ? `MonitorMarket gives this error with your script: ${st.line ? `line ${st.line}: ` : ''}${st.error}. Fix it and send it back complete.` : `MonitorMarket da este error con tu script: ${st.line ? `línea ${st.line}: ` : ''}${st.error}. Corrígelo y devuélvelo completo.`, { mode: 'pine', target, targetTitle: target ? (m.targetTitle ?? title) : null });
      return;
    }
    if (act === 'add') {
      btn.disabled = true;
      let r;
      try { r = await this.ctx.pine.save(code, target ? { target } : { id: sid }); } catch (e) { r = { ok: false, error: e.message }; }
      m.pine ??= {};
      if (r.ok) {
        if (title) this.pineIds.set(title, r.id);
        m.pine[k] = { kind: 'done', text: r.updated ? (EN ? 'Script updated ✓' : 'Script actualizado ✓') : r.added ? (EN ? 'Added to the chart ✓' : 'Añadido al gráfico ✓') : (EN ? 'Saved in “My scripts” ✓' : 'Guardado en «Mis scripts» ✓') };
      } else m.pine[k] = { kind: 'err', error: r.error, line: r.line };
      this.repaint(i);
    }
  }

  /** Script que esta respuesta corrige (si lo hay): el pedido explícitamente, o el heredado si conserva el título. */
  targetOf(m, code) {
    if (!m.target) return null;
    if (m.explicit) return m.target;
    return m.targetTitle && pineTitle(code) === m.targetTitle ? m.target : null;
  }

  /** Repinta un mensaje ya terminado sin mover el scroll. */
  repaint(i) {
    const node = this.log.querySelector(`[data-mi="${i}"]`);
    if (!node) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = this.msgHtml(this.msgs[i], i);
    node.replaceWith(tmp.firstElementChild);
  }

  /** Lo que la app sabe del gráfico activo (lo demás lo calcula el servidor). */
  chartInfo(p) {
    const m = this.ctx.meta(p.symbol);
    const last = p.bars.length - 1;
    const indicators = [];
    for (const inst of p.inds ?? []) {
      if (!inst.visible || !inst.out) continue;
      const values = {};
      for (const pl of inst.def.plots ?? []) {
        if (pl.noLegend) continue;
        const v = inst.out.plots?.[pl.id]?.[last];
        if (Number.isFinite(v)) values[String(pl.title ?? pl.id).slice(0, 40)] = v;
      }
      const table = inst.out.table?.rows?.slice(0, 12).map((r) => r.slice(0, 8).map((c) => String(c?.text ?? '').slice(0, 30)));
      indicators.push({ name: String(inst.def.title ?? inst.def.id).slice(0, 60), values, ...(table?.length ? { table } : {}) });
    }
    let visibleFrom, visibleTo;
    try {
      const vr = p.chart.timeScale().getVisibleRange();
      if (vr) { visibleFrom = fromChartTime(Number(vr.from)); visibleTo = fromChartTime(Number(vr.to)); }
    } catch {}
    return {
      symbol: p.symbol, tf: p.tf, display: m ? this.ctx.display(m) : p.symbol, exchange: m?.exchange ?? '', precision: p.precision ?? 2,
      tz: chartTimeZone() || Intl.DateTimeFormat().resolvedOptions().timeZone, lang: LANG, replay: !!p.replay,
      visibleFrom, visibleTo, indicators: indicators.slice(0, 20),
    };
  }

  /** Captura del gráfico activo, reducida (≤ 1568 px de lado: lo que aprovecha la IA; menos tokens). */
  capture(p) {
    try {
      const c = p.shotCanvas();
      const k = Math.min(1, 1568 / Math.max(c.width, c.height));
      let out = c;
      if (k < 1) {
        out = document.createElement('canvas');
        out.width = Math.round(c.width * k);
        out.height = Math.round(c.height * k);
        const g = out.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(c, 0, 0, out.width, out.height);
      }
      let url = out.toDataURL('image/png');
      if (url.length > 4_500_000) url = out.toDataURL('image/jpeg', 0.85);
      return url;
    } catch { return null; }
  }
}

// ---------- utilidades ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtN = (n) => (Number.isFinite(n) ? new Intl.NumberFormat(LOCALE).format(n) : '—');
const fmtK = (n) => (Number.isFinite(n) ? new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 }).format(n) : '—');
const HM = new Intl.DateTimeFormat(LOCALE, { hour: 'numeric', minute: '2-digit' });
const hm = (t) => HM.format(t);
/** Separador del inicio de la conversación: «Hoy, 2:15 p. m.» o la fecha si es de otro día. */
const dayLabel = (t) => {
  const d = new Date(t), now = new Date();
  const same = d.toDateString() === now.toDateString();
  return same ? `${EN ? 'Today' : 'Hoy'}, ${hm(t)}` : new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(t);
};
const shortModel = (m) => String(m ?? '').replace(/^claude-/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2').replace(/^(\w)/, (c) => c.toUpperCase());

const PINE_RE = /^\s*\/\/\s*@version\s*=|^\s*(?:indicator|study|strategy)\s*\(/m;
const isPine = (lang, code) => /^(pine|pinescript|pine-script)$/i.test(lang) || (!lang && PINE_RE.test(code));
/** Bloques de código de Pine de un texto Markdown, en orden (el mismo índice que usa md()). */
export function codeBlocks(text) {
  const out = [];
  const L = String(text ?? '').replace(/\r/g, '').split('\n');
  for (let i = 0; i < L.length; i++) {
    const f = /^\s*```\s*([\w-]*)/.exec(L[i]);
    if (!f) continue;
    const buf = [];
    for (i++; i < L.length && !/^\s*```/.test(L[i]); i++) buf.push(L[i]);
    const code = buf.join('\n');
    if (isPine(f[1], code)) out.push({ lang: f[1], code });
  }
  return out;
}
const pineTitle = (src) => /\b(?:indicator|study|strategy)\s*\(\s*(?:title\s*=\s*)?(["'])(.*?)\1/.exec(src)?.[2] ?? null;
/** Mensaje del usuario: texto tal cual y el código (si lo lleva) plegado. */
function userHtml(t) {
  const parts = String(t ?? '').split(/^\s*```.*$/m);
  return parts.map((p, k) => (k % 2
    ? `<details class="ai-ucode"><summary>${esc(pineTitle(p) ?? 'Pine')} · ${p.trim().split('\n').length} ${EN ? 'lines' : 'líneas'}</summary><pre>${esc(p.replace(/^\n|\n$/g, ''))}</pre></details>`
    : esc(p.trim()).replace(/\n/g, '<br>'))).filter(Boolean).join('');
}

/**
 * Markdown mínimo y seguro: se escapa TODO y luego se aplican unas pocas marcas fijas (sin enlaces ni HTML).
 * @param {(code:string, lang:string, k:number)=>string|null} [card] tarjeta para los bloques de Pine (k = su índice)
 */
export function md(src, card) {
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,:;!?]|$)/g, '$1<i>$2</i>');
  const lines = String(src ?? '').replace(/\r/g, '').split('\n');
  const out = [];
  let list = null, para = [], nPine = 0;
  const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
  const flushList = () => { if (list) { out.push(`<${list.tag}>${list.items.map((x) => `<li>${inline(x)}</li>`).join('')}</${list.tag}>`); list = null; } };
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (/^```/.test(ln.trim())) { // bloque de código (los de Pine, con sus botones)
      flushPara(); flushList();
      const lang = /^```\s*([\w-]*)/.exec(ln.trim())[1];
      const buf = [];
      for (i++; i < lines.length && !/^```/.test(lines[i].trim()); i++) buf.push(lines[i]);
      const code = buf.join('\n');
      const c = isPine(lang, code) ? card?.(code, lang, nPine++) : null;
      out.push(c ?? `<pre>${esc(code)}</pre>`);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(ln)) { // tabla
      flushPara(); flushList();
      const rows = [];
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) rows.push(lines[i].trim().slice(1, -1).split('|').map((c) => c.trim()));
      i--;
      const sep = rows.length > 1 && rows[1].every((c) => /^:?-{2,}:?$/.test(c));
      const head = sep ? rows[0] : null;
      const body = sep ? rows.slice(2) : rows;
      out.push(`<div class="ai-tbl"><table>${head ? `<thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead>` : ''}<tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(ln);
    if (h) { flushPara(); flushList(); out.push(`<h${Math.min(4, h[1].length + 2)}>${inline(h[2])}</h${Math.min(4, h[1].length + 2)}>`); continue; }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(ln)) { flushPara(); flushList(); out.push('<hr>'); continue; }
    const ul = /^\s*[-*•]\s+(.*)$/.exec(ln), ol = /^\s*\d+[.)]\s+(.*)$/.exec(ln);
    if (ul || ol) {
      flushPara();
      const tag = ul ? 'ul' : 'ol';
      if (!list || list.tag !== tag) { flushList(); list = { tag, items: [] }; }
      list.items.push((ul ?? ol)[1]);
      continue;
    }
    if (!ln.trim()) { flushPara(); flushList(); continue; }
    if (list && /^\s{2,}\S/.test(ln)) { list.items[list.items.length - 1] += ` ${ln.trim()}`; continue; }
    flushList();
    para.push(ln);
  }
  flushPara(); flushList();
  return out.join('');
}
