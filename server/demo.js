// Cuenta demo en vivo (servidor): ejecuta órdenes límite, TP, SL y liquidaciones con cada tick,
// aunque la app esté cerrada. Estado en data/state/demo.json.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ENGINE = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/js/demo-engine.js')).href;
const E = await import(ENGINE);

export class DemoAccount {
  constructor(m) {
    this.m = m;
    this.st = m.readState('demo', null) ?? E.newAccount(100);
    this.dirty = false;
    this.last = new Map(); // símbolo -> último precio visto (para el rango entre ticks)
    setInterval(() => { if (this.dirty) { this.dirty = false; this.m.writeState('demo', this.st); } }, 1000);
  }
  symbols() { return [...new Set([...this.st.positions.map((p) => p.symbol), ...this.st.orders.map((o) => o.symbol)])]; }
  changed(events) {
    this.dirty = true;
    this.m.broadcast({ type: 'demo-changed', events: events ?? [] });
  }
  /** Llamado con cada actualización de precios. */
  onPrices(changed) {
    if (!this.st.positions.length && !this.st.orders.length) return;
    const set = changed ? new Set(changed) : null;
    const all = [];
    for (const s of this.symbols()) {
      if (set && !set.has(s)) continue;
      const px = this.m.lastPrice(s);
      if (!Number.isFinite(px)) continue;
      const prev = this.last.get(s) ?? px;
      this.last.set(s, px);
      all.push(...E.onPrice(this.st, s, px, Date.now(), Math.max(px, prev), Math.min(px, prev)));
    }
    if (all.length) this.changed(all);
  }

  async http(req, res, url, { sendJson, readJson }) {
    const sub = url.pathname.split('/').filter(Boolean)[2];
    const body = req.method === 'GET' || req.method === 'DELETE' ? null : (await readJson(req)) ?? {};
    let r = { ok: true };
    if (!sub && req.method === 'GET') {
      const marks = Object.fromEntries(this.symbols().map((s) => [s, this.m.lastPrice(s)]));
      return sendJson(res, { ...this.st, marks, summary: E.summary(this.st, (s) => marks[s]) });
    }
    if (sub === 'order' && req.method === 'POST') {
      if (!this.m.parseId(body.symbol)) return sendJson(res, { error: 'símbolo inválido' }, 400);
      const id = this.m.parseId(body.symbol).id;
      if (id.startsWith('CTX:')) return sendJson(res, { error: 'Los activos de contexto no se operan' }, 400);
      r = E.placeOrder(this.st, { ...body, symbol: id }, this.m.lastPrice(id));
    } else if (sub === 'close' && req.method === 'POST') {
      const p = this.st.positions.find((x) => x.id === body.id);
      r = E.closePosition(this.st, body.id, p ? this.m.lastPrice(p.symbol) : NaN, Number(body.fraction) || 1);
    } else if (sub === 'cancel' && req.method === 'POST') r = E.cancelOrder(this.st, body.id);
    else if (sub === 'tpsl' && req.method === 'POST') r = E.setTpSl(this.st, body.id, body.tp, body.sl);
    else if (sub === 'amend' && req.method === 'POST') r = E.amendOrder(this.st, body.id, { price: body.price, tp: body.tp, sl: body.sl });
    else if (sub === 'reset' && req.method === 'POST') E.reset(this.st, Number(body.initial) > 0 ? Number(body.initial) : 100);
    else if (sub === 'history' && req.method === 'DELETE') E.clearHistory(this.st);
    else return sendJson(res, { error: 'ruta no válida' }, 404);
    if (r.error) return sendJson(res, { error: r.error }, 400);
    this.changed(r.events);
    return sendJson(res, { ok: true });
  }
}
