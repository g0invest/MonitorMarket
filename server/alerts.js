// Motor de alertas de ChartLab. Corre en el servidor: funciona aunque la ventana esté cerrada.
// Tipos: precio (Binance / Bybit / LBANK), dibujo (horizontal, rayo, tendencia, rectángulo, Fibonacci, vertical)
// e indicador (eventos que declara cada indicador en alertEvents).
// Avisos: app (ventana + sonido), notificación de Windows, Telegram y webhook (mismo formato que TradingView).
import { spawn } from 'node:child_process';

const ALIAS = { XAUUSDT: 'GOLD', CLUSDT: 'XTI', BZUSDT: 'BRENT', XAGUSDT: 'SILVER' };
const PINE_TF = (tf) => { const n = parseInt(tf, 10), u = tf.slice(-1); return u === 'm' ? String(n) : u === 'h' ? String(n * 60) : u === 'd' ? 'D' : 'W'; };
const OPS = ['cross', 'cross_up', 'cross_down', 'above', 'below', 'enter', 'exit', 'time'];
const TRIGGERS = ['once', 'bar', 'close', 'minute'];
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export class AlertEngine {
  constructor(m) {
    this.m = m;
    this.alerts = m.readState('alerts', []) ?? [];
    this.log = m.readState('alertlog', []) ?? [];
    this.settings = { windows: true, telegram: { token: '', chat: '' }, ...(m.readState('alertsettings', {}) ?? {}) };
    this.prev = new Map();     // alertId -> último precio visto
    this.subs = new Map();     // alertId -> función para cancelar la suscripción
    this.timers = new Map();   // alertId -> intervalo (indicadores intrabar)
    this.busy = new Set();
    this.reconcile();
    setInterval(() => this.expire(), 30_000);
  }

  // ---------- persistencia ----------
  save() { this.m.writeState('alerts', this.alerts); }
  saveLog() { this.m.writeState('alertlog', this.log.slice(-500)); }
  /** Símbolos con alguna alerta activa (para consultar su precio aunque nadie tenga la app abierta). */
  symbols() { return [...new Set(this.alerts.filter((a) => a.active).map((a) => a.symbol))]; }

  needs(src) {
    return this.alerts.some((a) => a.active && (src === 'lbank' ? a.source === 'lbank' : src === 'bybit' ? a.symbol.startsWith('BYBIT:') : src === 'context' ? a.symbol.startsWith('CTX:') : false));
  }

  // ---------- suscripciones según las alertas activas ----------
  reconcile() {
    for (const [id, off] of this.subs) { off(); this.subs.delete(id); }
    for (const [id, t] of this.timers) { clearInterval(t); this.timers.delete(id); }
    for (const a of this.alerts) {
      if (!a.active) continue;
      const key = this.m.keyFor(a.symbol, a.tf);
      if (!key) continue;
      if (a.kind === 'indicator') {
        if (a.trigger === 'bar' || a.trigger === 'minute') {
          this.timers.set(a.id, setInterval(() => this.evalIndicator(a, false), a.trigger === 'minute' ? 60_000 : 15_000));
        } else {
          this.subs.set(a.id, this.m.subscribeKline(key, (bar) => { if (bar.closed) setTimeout(() => this.evalIndicator(a, true, bar), 1500); }));
        }
      } else if (a.trigger === 'close') {
        this.subs.set(a.id, this.m.subscribeKline(key, (bar) => { if (bar.closed) this.evalClose(a, bar); }));
      } else {
        // precio en vivo: basta con que el símbolo esté en los tickers (Binance siempre; Bybit/LBANK por consulta)
        this.subs.set(a.id, () => {});
      }
    }
  }

  expire() {
    const now = Date.now();
    let changed = false;
    for (const a of this.alerts) if (a.active && a.expires && now > a.expires) { a.active = false; a.status = 'vencida'; changed = true; }
    if (changed) { this.save(); this.reconcile(); this.m.broadcast({ type: 'alerts-changed' }); }
  }

  // ---------- nivel de un dibujo en el tiempo t ----------
  drawingLevel(a, t) {
    const d = this.m.readDrawings(a.symbol.replace(/^\w+:/, '').replace(/\.P$/, '')).find((x) => x.id === a.drawingId);
    if (!d) return { missing: true };
    const [p0, p1] = d.points;
    switch (d.type) {
      case 'hline': return { level: p0.p };
      case 'hray': return t >= p0.t ? { level: p0.p } : {};
      case 'vline': return { time: p0.t };
      case 'trend': case 'arrow': {
        if (p1.t === p0.t) return {};
        const [a0, a1] = p0.t <= p1.t ? [p0, p1] : [p1, p0];
        if (t < a0.t || (!d.extend && t > a1.t)) return {};
        return { level: a0.p + ((a1.p - a0.p) * (t - a0.t)) / (a1.t - a0.t) };
      }
      case 'rect': case 'pricerange': case 'daterange': case 'datepricerange': {
        const t0 = Math.min(p0.t, p1.t), t1 = Math.max(p0.t, p1.t);
        if (t < t0 || (!d.extend && t > t1)) return {};
        return { top: Math.max(p0.p, p1.p), bottom: Math.min(p0.p, p1.p) };
      }
      case 'channel': { // zona entre la línea base (puntos 1-2) y su paralela por el punto 3
        const p2 = d.points[2];
        if (!p2 || p1.t === p0.t) return {};
        const [a0, a1] = p0.t <= p1.t ? [p0, p1] : [p1, p0];
        if ((t < a0.t && !d.extendLeft) || (t > a1.t && !d.extendRight)) return {};
        const base = (x) => a0.p + ((a1.p - a0.p) * (x - a0.t)) / (a1.t - a0.t);
        const L1 = base(t), L2 = L1 + (p2.p - base(p2.t));
        return { top: Math.max(L1, L2), bottom: Math.min(L1, L2) };
      }
      case 'fib': {
        const [from, to] = d.reverse ? [p1.p, p0.p] : [p0.p, p1.p];
        return { level: to + (from - to) * (a.fibLevel ?? 0.5) };
      }
    }
    return {};
  }

  /** ¿Se cumple la condición entre el precio anterior y el actual? */
  test(a, prev, p, t) {
    let L = a.value, zone = null;
    if (a.kind === 'drawing') {
      const g = this.drawingLevel(a, t);
      if (g.missing) return { missing: true };
      if (g.time !== undefined) return { hit: a.op === 'time' && t >= g.time && !a.fired, level: null };
      if (g.top !== undefined) zone = g; else L = g.level;
    }
    if (zone) {
      const inside = (x) => x <= zone.top && x >= zone.bottom;
      if (prev === undefined) return { hit: false };
      if (a.op === 'enter') return { hit: !inside(prev) && inside(p), level: p > (zone.top + zone.bottom) / 2 ? zone.top : zone.bottom };
      if (a.op === 'exit') return { hit: inside(prev) && !inside(p), level: p > zone.top ? zone.top : zone.bottom };
      return { hit: false };
    }
    if (!Number.isFinite(L)) return { hit: false };
    switch (a.op) {
      case 'above': return { hit: p > L, level: L };
      case 'below': return { hit: p < L, level: L };
    }
    if (prev === undefined) return { hit: false, level: L };
    const up = prev < L && p >= L, dn = prev > L && p <= L;
    return { hit: a.op === 'cross_up' ? up : a.op === 'cross_down' ? dn : up || dn, level: L, dir: up ? 'al alza' : 'a la baja' };
  }

  /** Llamado con cada actualización de precios (changed = ids que cambiaron; null = LBANK). */
  onPrices(changed) {
    const set = changed ? new Set(changed) : null;
    const now = Date.now();
    for (const a of this.alerts) {
      if (!a.active || a.kind === 'indicator' || a.trigger === 'close') continue;
      if (a.source === 'lbank' ? set !== null : set === null || !set.has(a.symbol)) continue;
      const p = this.m.lastPrice(a.symbol, a.source === 'lbank' ? 'lbank' : 'exchange');
      if (!Number.isFinite(p)) continue;
      const prev = this.prev.get(a.id);
      this.prev.set(a.id, p);
      const r = this.test(a, prev, p, now);
      if (r.missing) { this.deactivate(a, 'dibujo borrado'); continue; }
      if (r.hit && this.canFire(a, now)) this.fire(a, { price: p, level: r.level, dir: r.dir });
    }
  }

  evalClose(a, bar) {
    let p = bar.c;
    if (a.source === 'lbank') { const lb = this.m.lastPrice(a.symbol, 'lbank'); if (Number.isFinite(lb)) p = lb; }
    const prev = this.prev.get(a.id);
    this.prev.set(a.id, p);
    const r = this.test(a, prev, p, bar.t);
    if (r.missing) { this.deactivate(a, 'dibujo borrado'); return; }
    if (r.hit && this.canFire(a, Date.now(), bar.t)) this.fire(a, { price: p, level: r.level, dir: r.dir, bar: bar.t });
  }

  async evalIndicator(a, closed) {
    if (this.busy.has(a.id) || !a.active) return;
    this.busy.add(a.id);
    try {
      const { out, bars } = await this.m.runner.compute(a.indicator, a.symbol, a.tf, a.inputs ?? {}, { bars: 1500, closedOnly: closed, lowerCap: 12000 });
      const L = bars.length - 1;
      const hits = (out.events ?? []).filter((e) => e.i === L && e.id === a.event);
      if (hits.length && this.canFire(a, Date.now(), bars[L].t)) {
        this.fire(a, { price: bars[L].c, event: hits.map((h) => h.text).join(' · '), bar: bars[L].t });
      }
    } catch (e) {
      console.warn('alerta de indicador:', a.id, e.message);
    } finally {
      this.busy.delete(a.id);
    }
  }

  canFire(a, now, barTime) {
    const tfMs = this.m.TF_MS[a.tf] ?? 60e3;
    if (a.trigger === 'minute' && a.lastFired && now - a.lastFired < 60_000) return false;
    const bar = barTime ?? Math.floor(now / tfMs) * tfMs;
    if ((a.trigger === 'bar' || a.trigger === 'close') && a.lastBar === bar) return false;
    a._bar = bar;
    return true;
  }

  deactivate(a, why) {
    a.active = false;
    a.status = why;
    this.save();
    this.reconcile();
    this.m.broadcast({ type: 'alerts-changed' });
  }

  // ---------- disparo ----------
  render(tpl, a, ctx) {
    const sym = a.symbol.replace(/^\w+:/, '');
    const vars = {
      ticker: `${ALIAS[sym] ? ALIAS[sym] + 'USDT' : sym}.P`, symbol: sym, exchange: a.source === 'lbank' ? 'LBANK' : a.symbol.startsWith('BYBIT:') ? 'Bybit' : 'Binance',
      interval: PINE_TF(a.tf), close: ctx.price, price: ctx.price, level: ctx.level ?? '', event: ctx.event ?? '', name: a.name ?? '',
      time: new Date().toLocaleString('es-CO', { hour12: false }), direction: ctx.dir ?? '',
    };
    return String(tpl).replace(/\{\{(\w+)\}\}/g, (m0, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m0));
  }

  describe(a, ctx) {
    const sym = a.symbol.replace(/^\w+:/, '');
    const name = `${ALIAS[sym] ? ALIAS[sym] + 'USDT' : sym}.P ${PINE_TF(a.tf)}`;
    if (a.kind === 'indicator') return `${name} · ${ctx.event}`;
    const what = { cross: `cruzó ${ctx.dir ?? ''}`, cross_up: 'cruzó al alza', cross_down: 'cruzó a la baja', above: 'está por encima de', below: 'está por debajo de', enter: 'entró en la zona', exit: 'salió de la zona', time: 'llegó a la hora de la línea vertical' }[a.op] ?? a.op;
    const target = a.kind === 'drawing' ? `el dibujo${a.drawingText ? ` «${a.drawingText}»` : ''}${ctx.level ? ` (${ctx.level})` : ''}` : String(a.value);
    return `${name} · precio ${ctx.price}${a.source === 'lbank' ? ' (LBANK)' : ''} ${what} ${a.op === 'enter' || a.op === 'exit' || a.op === 'time' ? '' : target}`.replace(/\s+/g, ' ').replace(/ de el /g, ' del ').trim();
  }

  fire(a, ctx) {
    const now = Date.now();
    const title = a.name || this.describe(a, ctx);
    let text = a.message ? this.render(a.message, a, ctx) : this.describe(a, ctx);
    if (a.note) text += `\n📌 ${this.render(a.note, a, ctx)}`;
    a.lastFired = now;
    a.fired = (a.fired ?? 0) + 1;
    a.lastBar = a._bar;
    if (a.trigger === 'once') { a.active = false; a.status = 'disparada'; }
    this.save();
    if (!a.active) this.reconcile();
    const entry = { id: uid(), alertId: a.id, time: now, symbol: a.symbol, tf: a.tf, title, text };
    this.log.push(entry);
    this.saveLog();
    const n = a.notify ?? {};
    this.m.broadcast({ type: 'alert', entry, sound: n.sound !== false, app: n.app !== false, desktop: n.windows !== false });
    this.m.broadcast({ type: 'alerts-changed' });
    if (n.windows !== false && this.settings.windows && this.m.clientCount() === 0) windowsToast(`MonitorMarket · ${title}`, text);
    if (n.telegram) this.telegram(text).catch((e) => console.warn('telegram:', e.message));
    if (n.webhook && a.webhookUrl) this.webhook(a, ctx).catch((e) => console.warn('webhook:', e.message));
    console.log(`[alerta] ${title} — ${text.replace(/\n/g, ' | ')}`);
  }

  /** Aviso que no viene de una alerta (p. ej. la agenda económica): ventana + sonido, Windows si la app está cerrada. */
  external(title, text) {
    const entry = { id: uid(), time: Date.now(), title, text, source: 'agenda' };
    this.log.push(entry);
    this.saveLog();
    this.m.broadcast({ type: 'alert', entry, sound: true, app: true, desktop: true });
    if (this.settings.windows && this.m.clientCount() === 0) windowsToast(`MonitorMarket · ${title}`, text);
  }

  async telegram(text) {
    const { token, chat } = this.settings.telegram ?? {};
    if (!token || !chat) throw new Error('Telegram sin configurar');
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text }),
    });
    if (!r.ok) throw new Error(`Telegram ${r.status}`);
  }

  async webhook(a, ctx) {
    const body = this.render(a.webhookBody || '{{ticker}} {{interval}} · {{close}}', a, ctx);
    let json = true;
    try { JSON.parse(body); } catch { json = false; }
    const r = await fetch(a.webhookUrl, { method: 'POST', headers: { 'content-type': json ? 'application/json' : 'text/plain; charset=utf-8' }, body });
    if (!r.ok) throw new Error(`webhook ${r.status}`);
  }

  // ---------- API HTTP ----------
  async http(req, res, url, { sendJson, readJson }) {
    const parts = url.pathname.split('/').filter(Boolean); // api, alerts, ...
    const sub = parts[2];
    if (!sub) {
      if (req.method === 'GET') return sendJson(res, { alerts: this.alerts, catalog: await this.m.runner.catalog() });
      if (req.method === 'POST') {
        const a = this.validate(await readJson(req));
        this.alerts.push(a);
        this.save(); this.reconcile();
        this.m.broadcast({ type: 'alerts-changed' });
        return sendJson(res, a);
      }
    }
    if (sub === 'log') {
      if (req.method === 'GET') return sendJson(res, this.log.slice(-300).reverse());
      if (req.method === 'DELETE') { this.log = []; this.saveLog(); return sendJson(res, { ok: true }); }
    }
    if (sub === 'settings') {
      if (req.method === 'GET') {
        const t = this.settings.telegram ?? {};
        return sendJson(res, { windows: this.settings.windows, telegram: { chat: t.chat ?? '', hasToken: !!t.token } });
      }
      if (req.method === 'PUT') {
        const b = await readJson(req);
        this.settings.windows = b.windows !== false;
        this.settings.telegram = { chat: String(b.telegram?.chat ?? this.settings.telegram?.chat ?? ''), token: b.telegram?.token ? String(b.telegram.token) : this.settings.telegram?.token ?? '' };
        this.m.writeState('alertsettings', this.settings);
        return sendJson(res, { ok: true });
      }
    }
    if (sub === 'test' && req.method === 'POST') {
      const b = (await readJson(req)) ?? {};
      const text = '🔔 Prueba de alerta de MonitorMarket: si ves esto, el canal funciona.';
      const out = {};
      if (b.telegram) out.telegram = await this.telegram(text).then(() => 'ok', (e) => e.message);
      if (b.windows) { windowsToast('MonitorMarket', text); out.windows = 'ok'; }
      this.m.broadcast({ type: 'alert', entry: { id: uid(), time: Date.now(), title: 'Prueba', text }, sound: true, app: true, desktop: true });
      return sendJson(res, out);
    }
    if (sub && sub !== 'log' && sub !== 'settings' && sub !== 'test') {
      const k = this.alerts.findIndex((x) => x.id === sub);
      if (k < 0) return sendJson(res, { error: 'no existe' }, 404);
      if (req.method === 'PUT') {
        const a = this.validate({ ...this.alerts[k], ...(await readJson(req)), id: sub });
        this.alerts[k] = a;
        this.prev.delete(a.id);
      } else if (req.method === 'DELETE') {
        this.alerts.splice(k, 1);
      } else return sendJson(res, { error: 'método no permitido' }, 405);
      this.save(); this.reconcile();
      this.m.broadcast({ type: 'alerts-changed' });
      return sendJson(res, { ok: true });
    }
    return sendJson(res, { error: 'ruta no válida' }, 404);
  }

  validate(b) {
    if (!b || typeof b !== 'object') throw bad('alerta inválida');
    const p = this.m.parseId(b.symbol);
    if (!p) throw bad('símbolo inválido');
    const tf = this.m.TF_MS[b.tf] ? b.tf : '15m';
    const kind = ['price', 'drawing', 'indicator'].includes(b.kind) ? b.kind : 'price';
    const a = {
      id: b.id ?? uid(), created: b.created ?? Date.now(), active: b.active !== false, status: b.active === false ? b.status ?? 'pausada' : '',
      name: String(b.name ?? '').slice(0, 120), symbol: p.id, tf, kind,
      source: b.source === 'lbank' ? 'lbank' : 'exchange',
      op: OPS.includes(b.op) ? b.op : 'cross', value: Number(b.value),
      drawingId: b.drawingId ?? null, drawingText: String(b.drawingText ?? '').slice(0, 80), drawingType: b.drawingType ?? null, fibLevel: b.fibLevel !== undefined ? Number(b.fibLevel) : undefined,
      indicator: b.indicator ?? null, event: b.event ?? null, inputs: b.inputs ?? {},
      trigger: TRIGGERS.includes(b.trigger) ? b.trigger : kind === 'indicator' ? 'close' : 'once',
      expires: Number(b.expires) || null,
      message: String(b.message ?? '').slice(0, 4000), note: String(b.note ?? '').slice(0, 1000),
      notify: { app: b.notify?.app !== false, sound: b.notify?.sound !== false, windows: b.notify?.windows !== false, telegram: !!b.notify?.telegram, webhook: !!b.notify?.webhook },
      webhookUrl: /^https?:\/\//.test(b.webhookUrl ?? '') ? b.webhookUrl : '', webhookBody: String(b.webhookBody ?? '').slice(0, 8000),
      fired: b.fired ?? 0, lastFired: b.lastFired ?? null, lastBar: b.lastBar ?? null,
    };
    if (kind === 'price' && !Number.isFinite(a.value)) throw bad('falta el precio de la alerta');
    if (kind === 'drawing' && !a.drawingId) throw bad('falta el dibujo');
    if (kind === 'indicator' && (!a.indicator || !a.event)) throw bad('falta el evento del indicador');
    if (a.active) a.status = '';
    return a;
  }
}

/** Notificación nativa de Windows (cuando la app está cerrada). Texto por variables de entorno: sin inyección. */
function windowsToast(title, body) {
  if (process.platform !== 'win32') return;
  const ps = `
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$x = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$t = $x.GetElementsByTagName('text')
$t.Item(0).AppendChild($x.CreateTextNode($env:CL_TITLE)) | Out-Null
$t.Item(1).AppendChild($x.CreateTextNode($env:CL_BODY)) | Out-Null
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($x))`;
  try {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      env: { ...process.env, CL_TITLE: String(title).slice(0, 200), CL_BODY: String(body).slice(0, 600) }, windowsHide: true, stdio: 'ignore',
    });
    child.on('error', () => {});
  } catch {}
}
