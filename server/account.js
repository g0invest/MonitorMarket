// Mi cuenta (SOLO LECTURA): el usuario conecta su exchange con una clave de API para ver saldos, posiciones y
// órdenes abiertas. Este módulo no tiene ninguna función que opere: ni crear, ni cancelar, ni retirar.
// · Claves cifradas en data/secrets/accounts.json (AES-256-GCM; la clave de cifrado vive aparte, en data/secrets/.llave,
//   o la protege el sistema operativo cuando la app corre como ejecutable). Nunca vuelven al navegador ni al log.
// · Se recomienda (y se avisa) crear claves de solo lectura, sin retiros y limitadas a la IP.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ccxt from 'ccxt';

const clean = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const EX_ID = /^[a-z0-9]{2,24}$/;

export class Accounts {
  /** m: {DATA, sealer?: {seal(buf):Buffer, open(buf):Buffer}} */
  constructor(m) {
    this.dir = path.join(m.DATA, 'secrets');
    fs.mkdirSync(this.dir, { recursive: true });
    this.file = path.join(this.dir, 'accounts.json');
    this.local = this.localSealer();
    this.os = m.sealer ?? null; // cifrado del sistema (DPAPI de Windows vía Electron), si la app corre como ejecutable
    this.sealer = this.os ?? this.local;
    try { this.list = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { this.list = {}; }
    this.clients = new Map();
    this.cache = new Map(); // ex -> {t, v}
  }

  localSealer() {
    const kf = path.join(this.dir, '.llave');
    let key;
    try { key = fs.readFileSync(kf); } catch {}
    if (!key || key.length !== 32) { key = crypto.randomBytes(32); fs.writeFileSync(kf, key, { mode: 0o600 }); }
    return {
      seal(buf) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv); const enc = Buffer.concat([c.update(buf), c.final()]); return Buffer.concat([iv, c.getAuthTag(), enc]); },
      open(buf) { const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12)); d.setAuthTag(buf.subarray(12, 28)); return Buffer.concat([d.update(buf.subarray(28)), d.final()]); },
    };
  }
  save() { fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.list, null, 1)); fs.renameSync(this.file + '.tmp', this.file); }
  creds(ex) {
    const e = this.list[ex];
    if (!e) return null;
    const s = e.via === 'os' ? this.os : this.local;
    try { return s ? JSON.parse(s.open(Buffer.from(e.sealed, 'base64')).toString('utf8')) : null; } catch { return null; }
  }

  static available() {
    if (Accounts._av) return Accounts._av;
    Accounts._av = ccxt.exchanges.filter((x) => EX_ID.test(x)).map((x) => {
      try {
        const e = new ccxt[x]();
        if (!e.has?.fetchBalance || e.alias) return null;
        const rc = e.requiredCredentials ?? {};
        return { id: x, name: e.name ?? x, password: !!rc.password, uid: !!rc.uid, positions: !!e.has.fetchPositions, swap: !!e.has.swap };
      } catch { return null; }
    }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
    return Accounts._av;
  }

  client(ex, creds = this.creds(ex)) {
    if (!creds) throw Object.assign(new Error('cuenta no conectada'), { status: 404 });
    const key = ex + '|' + crypto.createHash('sha256').update(JSON.stringify(creds)).digest('hex');
    if (!this.clients.has(key)) {
      for (const k of this.clients.keys()) if (k.startsWith(ex + '|')) this.clients.delete(k);
      this.clients.set(key, new ccxt[ex]({ enableRateLimit: true, timeout: 20_000, ...creds }));
    }
    return this.clients.get(key);
  }

  /** Lo que el navegador puede ver: nunca las claves (solo sus 4 últimos caracteres). */
  publicList() {
    return Object.entries(this.list).map(([ex, e]) => ({ ex, name: e.name, hint: e.hint, added: e.added }));
  }

  /** Id de la app para un mercado de ese exchange (para abrir su gráfico). */
  static appId(ex, m) {
    if (!m) return null;
    const sym = clean(m.base) + clean(m.quote);
    if (/^binance/.test(ex)) return m.swap ? sym : null;      // la app usa los perpetuos de Binance sin prefijo
    if (ex === 'bybit') return m.swap && m.linear !== false ? `BYBIT:${sym}` : null;
    return `${ex.toUpperCase()}:${sym}${m.swap ? '.P' : ''}`;
  }

  async summary(ex, { fresh = false } = {}) {
    const hit = this.cache.get(ex);
    if (!fresh && hit && Date.now() - hit.t < 15_000) return hit.v;
    const c = this.client(ex);
    await c.loadMarkets();
    const out = { ex, name: c.name, at: Date.now(), balances: [], positions: [], orders: [], notes: [] };
    const types = c.has.swap && c.has.spot ? ['spot', 'swap'] : [c.has.swap ? 'swap' : 'spot'];
    for (const type of types) {
      try {
        const b = await c.fetchBalance({ type });
        for (const [asset, tot] of Object.entries(b.total ?? {})) {
          if (!Number.isFinite(tot) || Math.abs(tot) < 1e-10) continue;
          out.balances.push({ wallet: type, asset, total: tot, free: b.free?.[asset] ?? null, used: b.used?.[asset] ?? null });
        }
      } catch (e) { out.notes.push(`Saldo ${type}: ${this.safeMsg(e, ex)}`); }
    }
    if (c.has.fetchPositions) {
      try {
        for (const p of await c.fetchPositions()) {
          if (!p.contracts || Math.abs(p.contracts) < 1e-12) continue;
          const m = c.markets[p.symbol];
          out.positions.push({ symbol: p.symbol, id: Accounts.appId(ex, m), side: p.side, size: p.contracts * (p.contractSize ?? 1), entry: p.entryPrice, mark: p.markPrice, pnl: p.unrealizedPnl, liq: p.liquidationPrice, lev: p.leverage });
        }
      } catch (e) { out.notes.push(`Posiciones: ${this.safeMsg(e, ex)}`); }
    }
    if (c.has.fetchOpenOrders) {
      try {
        for (const o of await c.fetchOpenOrders()) {
          out.orders.push({ symbol: o.symbol, id: Accounts.appId(ex, c.markets[o.symbol]), side: o.side, type: o.type, price: o.price ?? o.triggerPrice ?? o.stopPrice, amount: o.amount, filled: o.filled });
        }
      } catch (e) { out.notes.push(`Órdenes: ${this.safeMsg(e, ex)}`); }
    }
    out.balances.sort((a, b) => a.wallet.localeCompare(b.wallet) || a.asset.localeCompare(b.asset));
    this.cache.set(ex, { t: Date.now(), v: out });
    return out;
  }

  /** Mensaje de error sin ningún trozo de las claves. */
  safeMsg(e, ex, creds = this.creds(ex)) {
    let s = String(e?.message ?? e).slice(0, 300);
    for (const v of Object.values(creds ?? {})) if (typeof v === 'string' && v.length > 5) s = s.split(v).join('•••');
    return s;
  }

  async http(req, res, url, { sendJson, readJson }) {
    if (url.pathname === '/api/account' && req.method === 'GET') return sendJson(res, { connected: this.publicList(), available: Accounts.available() });
    const m = /^\/api\/account\/([a-z0-9]{2,24})(\/summary)?$/.exec(url.pathname);
    if (!m) return sendJson(res, { error: 'ruta no válida' }, 404);
    const ex = m[1];
    const av = Accounts.available().find((x) => x.id === ex);
    if (!av) return sendJson(res, { error: 'exchange no disponible' }, 400);
    if (m[2]) {
      if (!this.list[ex]) return sendJson(res, { error: 'cuenta no conectada' }, 404);
      try { return sendJson(res, await this.summary(ex, { fresh: url.searchParams.get('fresh') === '1' })); }
      catch (e) { return sendJson(res, { error: this.safeMsg(e, ex) }, 502); }
    }
    if (req.method === 'DELETE') {
      delete this.list[ex]; this.cache.delete(ex);
      for (const k of this.clients.keys()) if (k.startsWith(ex + '|')) this.clients.delete(k);
      this.save();
      return sendJson(res, { ok: true });
    }
    if (req.method !== 'PUT') return sendJson(res, { error: 'método no permitido' }, 405);
    const b = (await readJson(req)) ?? {};
    const creds = {};
    for (const k of ['apiKey', 'secret', 'password', 'uid']) if (typeof b[k] === 'string' && b[k].trim()) creds[k] = b[k].trim().slice(0, 4096);
    if (!creds.apiKey || !creds.secret) return sendJson(res, { error: 'Faltan la clave y el secreto' }, 400);
    if (av.password && !creds.password) return sendJson(res, { error: `${av.name} pide también la frase de la clave (passphrase)` }, 400);
    // Se comprueba antes de guardar: si la clave no sirve, no se guarda nada
    try { await this.client(ex, creds).fetchBalance(); }
    catch (e) { return sendJson(res, { error: `No se pudo conectar: ${this.safeMsg(e, ex, creds)}` }, 400); }
    this.list[ex] = { name: av.name, hint: '…' + creds.apiKey.slice(-4), added: Date.now(), via: this.os ? 'os' : 'local', sealed: this.sealer.seal(Buffer.from(JSON.stringify(creds))).toString('base64') };
    this.cache.delete(ex);
    this.save();
    return sendJson(res, { ok: true, connected: this.publicList() });
  }
}
