// ChartLab — servidor local: estáticos, histórico con caché, tiempo real (varios exchanges),
// listas, dibujos, alertas y snapshot para el briefing. Solo escucha en 127.0.0.1 (uso privado).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import * as binance from './exchanges/binance.js';
import * as bybit from './exchanges/bybit.js';
import * as context from './exchanges/context.js';
import * as markets from './exchanges/markets.js';
import * as ccxtEx from './exchanges/ccxt.js';
import { DemoAccount } from './demo.js';
import { Agenda } from './agenda.js';
import { LbankPrices } from './exchanges/lbank.js';
import { openStore } from './store.js';
import { AlertEngine } from './alerts.js';
import { IndicatorRunner } from './indicators.js';
import { ApiRegistry } from './apis.js';
import { AiAssistant } from './ai.js';
import { Accounts } from './account.js';
import { createMarketStatus } from './market-status.js';
import { createVault } from './vault.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 7420;

export const TF_MS = {
  '1m': 60e3, '3m': 180e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3,
  '1h': 3600e3, '2h': 7200e3, '4h': 14400e3, '6h': 21600e3, '12h': 43200e3,
  '1d': 86400e3, '1w': 604800e3,
};
const LIMIT = 1000;
const DATA = process.env.CHARTLAB_DATA ? path.resolve(process.env.CHARTLAB_DATA) : path.join(ROOT, 'data'); // otra carpeta = instancia de prueba
// Cada carpeta de datos pertenece a UNA edición (la personal o la que se comparte): nunca se mezclan sus datos ni claves.
const EDITION = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).cmAppId || 'com.g0invest.monitormarket'; } catch { return 'com.g0invest.monitormarket'; } })();
fs.mkdirSync(DATA, { recursive: true });
{
  const mf = path.join(DATA, '.edicion');
  let cur = null;
  try { cur = JSON.parse(fs.readFileSync(mf, 'utf8')).app; } catch {}
  if (cur && cur !== EDITION) throw new Error(`La carpeta de datos ${DATA} pertenece a otra edición de MonitorMarket (${cur}); esta es ${EDITION}. Las ediciones no comparten datos.`);
  if (!cur) fs.writeFileSync(mf, JSON.stringify({ app: EDITION, created: new Date().toISOString() }));
}
fs.mkdirSync(path.join(DATA, 'drawings'), { recursive: true });
fs.mkdirSync(path.join(DATA, 'state'), { recursive: true });
fs.mkdirSync(path.join(DATA, 'icons'), { recursive: true });
fs.mkdirSync(path.join(DATA, 'scripts'), { recursive: true });

// ---------- Scripts de Pine del usuario (uno por archivo en data/scripts) ----------
const SCRIPT_ID = /^pine:([a-z0-9_-]{4,40})$/i;
let scriptsCache = null;
export function loadScripts() {
  if (scriptsCache) return scriptsCache;
  const dir = path.join(DATA, 'scripts');
  scriptsCache = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => {
    try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; }
  }).filter((x) => x && SCRIPT_ID.test(x.id)).sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
  return scriptsCache;
}
async function scriptsRoute(req, res, url) {
  const m = /^\/api\/scripts(?:\/([^/]+))?$/.exec(url.pathname);
  const id = m?.[1] ? decodeURIComponent(m[1]) : null;
  if (!id) {
    if (req.method !== 'GET') return sendJson(res, { error: 'método no permitido' }, 405);
    return sendJson(res, { scripts: loadScripts() });
  }
  const mm = SCRIPT_ID.exec(id);
  if (!mm) return sendJson(res, { error: 'id no válido' }, 400);
  const file = path.join(DATA, 'scripts', `${mm[1]}.json`);
  if (req.method === 'PUT') {
    const body = JSON.parse((await readBody(req, 3_000_000)) || 'null');
    if (!body || typeof body.source !== 'string') return sendJson(res, { error: 'falta el código' }, 400);
    const prev = (() => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } })();
    const doc = { id, name: String(body.name ?? 'Script').slice(0, 120), desc: String(body.desc ?? '').slice(0, 400), source: body.source, created: prev?.created ?? Date.now(), updated: Date.now() };
    fs.writeFileSync(file + '.tmp', JSON.stringify(doc));
    fs.renameSync(file + '.tmp', file);
    scriptsCache = null;
    return sendJson(res, doc);
  }
  if (req.method === 'DELETE') {
    try { fs.unlinkSync(file); } catch {}
    scriptsCache = null;
    return sendJson(res, { ok: true });
  }
  return sendJson(res, { error: 'método no permitido' }, 405);
}

const SECRET_STATE = new Set(['agenda-keys', 'alertsettings', 'apikeys']);
// secretos en disco cifrados (DPAPI en el ejecutable; AES con llave local si corre con Node)
const vault = createVault(DATA, globalThis.__cmSealer);
const store = openStore(path.join(DATA, 'candles.db'));
const EXCHANGES = { binance, bybit, context, markets };
const BY_PREFIX = { '': binance, BYBIT: bybit, CTX: context, MKT: markets };
context.attachStore(store);
markets.attachData(DATA);

// Símbolo: letras/números y . _ - (forex "EURUSD_X", índices "_GSPC", acciones "ECOPETROL.CL", perpetuos "BTCUSDT.P").
// Nunca "..", barras ni nombres reservados de Windows: el símbolo también es nombre de archivo (dibujos).
const SYM_RE = /^[A-Z0-9_][A-Z0-9._-]{1,31}$/;
export const safeSymbol = (s) => SYM_RE.test(s) && !s.includes('..') && !/^(CON|PRN|AUX|NUL|COM\d|LPT\d)(\.|$)/.test(s);

/** "BTCUSDT" → Binance · "BYBIT:BTCUSDT" → Bybit · "MKT:EURUSD_X" → Mercados · "OKX:BTCUSDT.P" → OKX (CCXT) */
export function parseId(id) {
  const m = /^(?:([A-Z0-9]{2,20}):)?([^:]+)$/.exec(String(id ?? '').toUpperCase());
  if (!m || !safeSymbol(m[2])) return null;
  const ex = BY_PREFIX[m[1] ?? ''];
  return ex ? { ex, symbol: m[2], id: m[1] ? `${m[1]}:${m[2]}` : m[2] } : null;
}
const exOfKey = (key) => (key.includes(':') ? BY_PREFIX[key.split(':')[0].toUpperCase()] : binance);
export const keyFor = (id, tf) => { const p = parseId(id); return p ? p.ex.streamKey(p.symbol, tf) : null; };

// ---------- Histórico ----------
const inflight = new Map();

async function getKlines(id, tf, end) {
  const p = parseId(id);
  if (!p || !TF_MS[tf]) throw new Error('parámetros inválidos');
  const { ex, symbol } = p;
  const tfMs = TF_MS[tf];
  if (end) {
    const cached = store.get(ex.id, symbol, tf, end, LIMIT);
    const contiguous = cached.length === LIMIT && cached.at(-1).t - cached[0].t === (LIMIT - 1) * tfMs;
    if (contiguous) return cached;
  }
  const key = `${ex.id}|${symbol}|${tf}|${end ?? 'last'}`;
  if (!inflight.has(key)) {
    inflight.set(key, (async () => {
      try {
        const bars = await ex.klines(symbol, tf, { endTime: end, limit: LIMIT });
        store.put(ex.id, symbol, tf, bars, tfMs);
        return bars;
      } finally {
        inflight.delete(key);
      }
    })());
  }
  return inflight.get(key);
}

/** Las últimas `n` velas (varias páginas, cacheadas). */
async function getHistory(id, tf, n) {
  let out = await getKlines(id, tf);
  while (out.length < n && out.length) {
    const first = out[0].t;
    const older = (await getKlines(id, tf, first - 1)).filter((b) => b.t < first);
    if (!older.length) break;
    out = older.concat(out);
  }
  return out;
}

// ---------- HTTP ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};
const VENDOR = {
  '/vendor/lightweight-charts.mjs': path.join(ROOT, 'node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.mjs'),
};

function sendJson(res, body, status = 200) {
  res.writeHead(status, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req, max = 2_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) { reject(new Error('demasiado grande')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
const readJson = async (req) => JSON.parse((await readBody(req)) || 'null');

export const readState = (name, fallback) => {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(DATA, 'state', `${name}.json`), 'utf8'));
    if (!SECRET_STATE.has(name)) return raw;
    const { value, plain } = vault.openJson(raw);
    if (plain && value) writeState(name, value); // archivo antiguo en texto plano → se guarda cifrado
    return value ?? fallback;
  } catch { return fallback; }
};
export function writeState(name, body) {
  const file = path.join(DATA, 'state', `${name}.json`);
  fs.writeFileSync(file + '.tmp', JSON.stringify(SECRET_STATE.has(name) ? vault.sealJson(body) : body));
  fs.renameSync(file + '.tmp', file);
}
export const readDrawings = (symbol) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'drawings', `${symbol}.json`), 'utf8')); } catch { return []; } };

/** Archivo JSON en data/<dir>/<name>.json: GET lo devuelve (o `fallback`), PUT lo reemplaza. */
async function jsonFile(req, res, dir, name, fallback) {
  const file = path.join(DATA, dir, `${name}.json`);
  if (req.method === 'GET') {
    try { return sendJson(res, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return sendJson(res, fallback); }
  }
  if (req.method === 'PUT' || req.method === 'POST') { // POST: navigator.sendBeacon al cerrar la ventana
    const body = await readJson(req);
    fs.writeFileSync(file + '.tmp', JSON.stringify(body));
    fs.renameSync(file + '.tmp', file);
    return sendJson(res, { ok: true });
  }
  return sendJson(res, { error: 'método no permitido' }, 405);
}

function serveStatic(res, pathname) {
  let file = VENDOR[pathname];
  if (!file) {
    file = path.join(PUBLIC, pathname === '/' ? 'index.html' : decodeURIComponent(pathname));
    const rel = path.relative(PUBLIC, file);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return sendJson(res, { error: 'not found' }, 404);
  }
  fs.readFile(file, (err, data) => {
    if (err) return sendJson(res, { error: 'not found' }, 404);
    if (pathname === '/' || pathname === '/index.html') {
      // respaldo del estado de la interfaz (distribución, indicadores, favoritos…): uistate.js lo restaura si el navegador lo perdió
      const ui = JSON.stringify(readState('ui', {}) ?? {}).replace(/</g, String.fromCharCode(92) + 'u003c'); // sin «</script>» dentro
      const tag = '<script src="/js/uistate.js"></script>';
      data = Buffer.from(String(data).replace(tag, `<script>window.__CM_UI=${ui};</script>${tag}`));
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  });
}

/** Todos los símbolos. Con `wait` (ms) no espera más a un exchange lento: se marca `partial` y sigue cargando. */
async function allSymbols(wait = 0) {
  let partial = false;
  const lists = await Promise.allSettled(Object.values(EXCHANGES).map((e) => {
    const p = e.symbols();
    if (!wait) return p;
    return Promise.race([p, new Promise((resolve) => setTimeout(() => { partial = true; resolve([]); }, wait))]);
  }));
  const out = lists.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  if (wait) out.partial = partial;
  return out;
}

/** ¿La petición viene de la propia app? Host local y, si el navegador manda Origin, el mismo puerto local. */
const LOCAL_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::(\d+))?$/i;
function trusted(req) {
  const h = LOCAL_HOST.exec(String(req.headers.host ?? ''));
  if (!h) return false;
  const o = req.headers.origin;
  if (o === undefined) return true; // herramientas locales (sin navegador)
  try { const u = new URL(o); return LOCAL_HOST.test(u.host) && (u.port || '80') === (h[1] || '80'); } catch { return false; }
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (!trusted(req)) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Acceso solo desde la propia app'); }
  const url = new URL(req.url, 'http://localhost');
  const q = (k) => url.searchParams.get(k);
  try {
    if (url.pathname === '/api/symbols') {
      res.setHeader('cache-control', 'no-store');
      const symbols = await allSymbols(2500); // la app no espera más de 2,5 s a un exchange lento (luego pide el resto)
      return sendJson(res, { exchanges: Object.values(EXCHANGES).map((e) => e.name), timeframes: binance.TIMEFRAMES, symbols, partial: !!symbols.partial });
    }
    if (url.pathname === '/api/klines') {
      const tf = String(q('tf') ?? '');
      if (!parseId(q('symbol')) || !TF_MS[tf]) return sendJson(res, { error: 'parámetros inválidos' }, 400);
      return sendJson(res, await getKlines(q('symbol'), tf, Number(q('end')) || undefined));
    }
    if (url.pathname === '/api/drawings') {
      const symbol = String(q('symbol') ?? '').toUpperCase();
      if (!safeSymbol(symbol)) return sendJson(res, { error: 'símbolo inválido' }, 400);
      return await jsonFile(req, res, 'drawings', symbol, []);
    }
    if (url.pathname.startsWith('/api/alerts')) return await alerts.http(req, res, url, { sendJson, readJson });
    if (url.pathname.startsWith('/api/demo')) return await demo.http(req, res, url, { sendJson, readJson });
    if (url.pathname.startsWith('/api/agenda')) return await agenda.http(req, res, url, { sendJson, readJson });
    if (url.pathname === '/api/icon') return await icon(res, String(q('sym') ?? ''), String(q('kind') ?? 'crypto'));
    if (url.pathname === '/api/search') return sendJson(res, { symbols: await markets.search(q('q')) });
    if (url.pathname === '/api/exchanges') return await exchangesRoute(req, res);
    if (url.pathname === '/api/status') return await marketStatus.http(req, res, url, { sendJson });
    if (url.pathname === '/api/account' || url.pathname.startsWith('/api/account/')) return await accounts.http(req, res, url, { sendJson, readJson });
    if (url.pathname === '/api/context') {
      await ctxTickers.poll(true);
      const syms = await context.symbols();
      return sendJson(res, syms.map((m) => ({ ...m, ...(ctxTickers.map.get(m.id) ?? {}) })));
    }
    if (url.pathname === '/api/snapshot') {
      const id = q('symbol') ?? 'BTCUSDT';
      const tfs = String(q('tfs') ?? '15m,1h,4h').split(',').filter((t) => TF_MS[t]);
      if (!parseId(id)) return sendJson(res, { error: 'símbolo inválido' }, 400);
      await lbank.poll(true);
      return sendJson(res, await runner.snapshot(parseId(id).id, tfs));
    }
    if (url.pathname === '/api/scripts' || url.pathname.startsWith('/api/scripts/')) return await scriptsRoute(req, res, url);
    if (url.pathname === '/api/apis' || url.pathname.startsWith('/api/apis/')) return await apis.http(req, res, url, { sendJson, readJson });
    if (url.pathname.startsWith('/api/ai/')) return await ai.http(req, res, url, { sendJson, readBody });
    const st = /^\/api\/state\/([a-z0-9_-]{1,40})$/.exec(url.pathname);
    // las claves (agenda, Telegram) no salen por la ruta genérica: se gestionan en /api/apis
    if (st && SECRET_STATE.has(st[1])) return sendJson(res, { error: 'privado' }, 403);
    if (st) return await jsonFile(req, res, 'state', st[1], null);
    return serveStatic(res, url.pathname);
  } catch (e) {
    const status = e.status ?? (e instanceof SyntaxError ? 400 : 502);
    if (status >= 500) console.error(e);
    if (!res.headersSent) sendJson(res, { error: e.message }, status);
  }
});

// Un error suelto nunca debe tumbar el servidor (las alertas dependen de que siga vivo)
process.on('unhandledRejection', (e) => console.error('[error no capturado]', e));
process.on('uncaughtException', (e) => { if (e?.code === 'EADDRINUSE') return; console.error('[excepción no capturada]', e); });

// ---------- Tiempo real ----------
const listeners = new Map(); // clave -> Set<ws>
const internal = new Map();  // clave -> Set<fn(bar)>  (alertas)
const wss = new WebSocketServer({ server, path: '/ws', verifyClient: ({ req }) => trusted(req) });
const broadcast = (obj) => { const msg = JSON.stringify(obj); for (const c of wss.clients) if (c.readyState === 1) c.send(msg); };

const streams = {};
function startStream(ex) {
  streams[ex.id] = new ex.Stream({
    onKline(key, bar) {
      if (bar.closed) {
        const [sym, tf] = key.replace(/^\w+:/, '').split('@kline_');
        store.put(ex.id, sym.toUpperCase(), tf, [bar], TF_MS[tf]);
      }
      internal.get(key)?.forEach((fn) => { try { fn(bar); } catch (e) { console.error(e); } });
      const set = listeners.get(key);
      if (!set) return;
      const msg = JSON.stringify({ type: 'kline', key, bar });
      for (const c of set) if (c.readyState === 1) c.send(msg);
    },
    onStatus(up) {
      if (ex === binance) broadcast({ type: 'status', upstream: up });
      console.log(`[${new Date().toLocaleTimeString()}] ${ex.name} stream ${up ? 'conectado' : 'desconectado'}`);
    },
  });
}
for (const ex of Object.values(EXCHANGES)) startStream(ex);
// Estado del mercado de cada activo (abierto / cerrado / pre / post / pausa / no disponible y por qué)
const marketStatus = createMarketStatus({ parseId, streams, rawStatus: (ex) => ex.rawStatus });
const streamFor = (key) => streams[exOfKey(key)?.id] ?? { add() {}, remove() {} };
const validKey = (key) => typeof key === 'string' && Object.values(EXCHANGES).some((e) => e.STREAM_RE.test(key));
function retain(key) { streamFor(key).add(key); }
function release(key) { if (!listeners.get(key)?.size && !internal.get(key)?.size) streamFor(key).remove(key); }

/** Suscripción interna (alertas) a las velas de una clave. Devuelve la función para cancelar. */
export function subscribeKline(key, fn) {
  if (!internal.has(key)) internal.set(key, new Set());
  internal.get(key).add(fn);
  retain(key);
  return () => { internal.get(key)?.delete(fn); release(key); };
}

// Precios: tickers 24h (Binance por WS, Bybit por consulta) + precio de LBANK
const tickHub = new binance.TickerHub((changed) => pushTickers(changed));
const bybitTickers = new bybit.Tickers((changed) => pushTickers(changed));
const ctxTickers = new context.Tickers((changed) => pushTickers(changed));
const lbank = new LbankPrices(() => pushTickers(null));
const watchedIds = () => { const s = new Set(); for (const c of wss.clients) c.watch?.forEach((x) => s.add(x)); return s; };
bybitTickers.wanted = () => [...watchedIds()].some((x) => x.startsWith('BYBIT:')) || alerts?.needs('bybit') || demo?.symbols().some((x) => x.startsWith('BYBIT:'));
ctxTickers.wanted = () => [...watchedIds()].some((x) => x.startsWith('CTX:')) || alerts?.needs('context');
lbank.wanted = () => wss.clients.size > 0 || alerts?.needs('lbank');
// Fuentes con consulta periódica de precios (Mercados y exchanges CCXT): solo lo que alguien mira o vigila
const pollTickers = new Map(); // prefijo -> Tickers
const idsWithPrefix = (pre) => { const s = new Set([...watchedIds()].filter((x) => x.startsWith(pre + ':'))); for (const x of alerts?.symbols?.() ?? []) if (x.startsWith(pre + ':')) s.add(x); for (const x of demo?.symbols() ?? []) if (x.startsWith(pre + ':')) s.add(x); return [...s]; };
function startTickers(ex) {
  const t = new ex.Tickers((changed) => pushTickers(changed));
  t.ids = () => idsWithPrefix(ex.prefix);
  pollTickers.set(ex.prefix, t);
}
startTickers(markets);

// ---------- Exchanges extra (CCXT), activados por el usuario en Configuración → Mercados ----------
function addCcxt(exId) {
  const ad = ccxtEx.makeAdapter(exId);
  if (BY_PREFIX[ad.prefix]) return;
  EXCHANGES[ad.id] = ad;
  BY_PREFIX[ad.prefix] = ad;
  startStream(ad);
  startTickers(ad);
  ad.symbols().catch(() => {}); // precarga de mercados al arrancar (el buscador no espera)
}
function removeCcxt(exId) {
  const pre = exId.toUpperCase();
  const ad = BY_PREFIX[pre];
  if (!ad?.ccxtId) return;
  streams[ad.id]?.stop?.(); delete streams[ad.id];
  pollTickers.get(pre)?.stop?.(); pollTickers.delete(pre);
  delete EXCHANGES[ad.id]; delete BY_PREFIX[pre];
}
const enabledCcxt = () => (readState('exchanges', null)?.enabled ?? []).filter((x) => typeof x === 'string' && /^[a-z0-9]{2,20}$/.test(x));
for (const x of enabledCcxt()) { try { addCcxt(x); } catch (e) { console.warn('exchange', x, e.message); } }

async function exchangesRoute(req, res) {
  if (req.method === 'GET') return sendJson(res, { available: ccxtEx.available(), enabled: enabledCcxt() });
  if (req.method !== 'PUT') return sendJson(res, { error: 'método no permitido' }, 405);
  const body = await readJson(req);
  const valid = new Set(ccxtEx.available().map((x) => x.id));
  const want = [...new Set((Array.isArray(body?.enabled) ? body.enabled : []).filter((x) => valid.has(x)))].slice(0, 12);
  for (const x of enabledCcxt()) if (!want.includes(x)) removeCcxt(x);
  for (const x of want) { try { addCcxt(x); } catch (e) { return sendJson(res, { error: `${x}: ${e.message}` }, 400); } }
  writeState('exchanges', { enabled: want });
  return sendJson(res, { enabled: want });
}

function tickerOf(id) {
  if (id.startsWith('BYBIT:')) return bybitTickers.map.get(id);
  if (id.startsWith('CTX:')) return ctxTickers.map.get(id);
  if (id.includes(':')) return pollTickers.get(id.split(':')[0])?.map.get(id);
  const t = tickHub.map.get(id);
  if (!t) return undefined;
  const lb = lbank.priceFor(id);
  return lb ? { ...t, lb: lb.c } : t;
}
const pick = (ids) => { const out = {}; for (const s of ids) { const t = tickerOf(s); if (t) out[s] = t; } return out; };
function pushTickers(changed) {
  const set = changed ? new Set(changed) : null;
  for (const c of wss.clients) {
    if (c.readyState !== 1 || !c.watch?.size) continue;
    const mine = set ? [...c.watch].filter((s) => set.has(s)) : [...c.watch].filter((s) => !s.includes(':'));
    if (mine.length) c.send(JSON.stringify({ type: 'tickers', data: pick(mine) }));
  }
  alerts?.onPrices(changed);
  demo?.onPrices(changed);
}

/** Último precio conocido de un id (o del precio LBANK equivalente si source = 'lbank'). */
export function lastPrice(id, source = 'exchange') {
  if (source === 'lbank') return lbank.priceFor(parseId(id)?.symbol ?? id)?.c;
  return tickerOf(id)?.c;
}

function unsubscribe(client, key) {
  client.subs.delete(key);
  const set = listeners.get(key);
  if (!set) return;
  set.delete(client);
  if (!set.size) { listeners.delete(key); release(key); }
}

wss.on('connection', (client) => {
  client.subs = new Set();
  client.send(JSON.stringify({ type: 'status', upstream: streams.binance.up }));
  client.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.op === 'watch' && Array.isArray(m.symbols)) {
      client.watch = new Set(m.symbols.filter((x) => typeof x === 'string' && parseId(x)).map((x) => parseId(x).id).slice(0, 300));
      client.send(JSON.stringify({ type: 'tickers', data: pick([...client.watch]) }));
      // contexto sin precio aún (nadie lo pedía): consultarlo ya en vez de esperar al siguiente ciclo de 20 s
      if ([...client.watch].some((x) => x.startsWith('CTX:') && !ctxTickers.map.has(x))) ctxTickers.poll(true).catch(() => {});
      for (const [pre, t] of pollTickers) if ([...client.watch].some((x) => x.startsWith(pre + ':') && !t.map.has(x))) t.poll().catch(() => {});
      return;
    }
    if (!validKey(m.key)) return;
    if (m.op === 'sub') {
      client.subs.add(m.key);
      if (!listeners.has(m.key)) listeners.set(m.key, new Set());
      listeners.get(m.key).add(client);
      retain(m.key);
    } else if (m.op === 'unsub') {
      unsubscribe(client, m.key);
    }
  });
  client.on('close', () => { for (const k of [...client.subs]) unsubscribe(client, k); });
});

// ---------- Indicadores en el servidor + alertas ----------
const runner = new IndicatorRunner({ getHistory, getKlines, TF_MS, readDrawings, lastPrice, loadScripts });
const demo = new DemoAccount({ readState, writeState, broadcast, lastPrice, parseId });

// ---------- Agenda económica (mismo sistema que la app del móvil) ----------
const agenda = new Agenda({ readState, writeState, broadcast, notify: (n) => alerts.external(n.title, n.text) });

// ---------- Iconos de activos (se descargan una vez y quedan en data/icons) ----------
const ICON_COLORS = ['#2962FF', '#089981', '#F7931A', '#9C27B0', '#E91E63', '#00BCD4', '#FF9800', '#607D8B', '#4CAF50', '#795548'];
// Dibujos propios (los emojis dentro de un SVG no se ven bien en Windows)
const ART = {
  oil: '<circle cx="32" cy="32" r="32" fill="#2b2f3a"/><rect x="19" y="14" width="26" height="36" rx="5" fill="#d9dde6"/><rect x="19" y="22" width="26" height="3.5" fill="#2b2f3a"/><rect x="19" y="38.5" width="26" height="3.5" fill="#2b2f3a"/><path d="M32 27c-3 4.2-4.5 6.6-4.5 8.4a4.5 4.5 0 0 0 9 0c0-1.8-1.5-4.2-4.5-8.4z" fill="#2b2f3a"/>',
  xau: '<circle cx="32" cy="32" r="32" fill="#5c4511"/><path d="M14 44l7-17h22l7 17z" fill="#f2c94c"/><path d="M21 27h22l-3-6H24z" fill="#ffe08a"/><path d="M14 44h36" stroke="#b8891d" stroke-width="2"/>',
  xag: '<circle cx="32" cy="32" r="32" fill="#3d434f"/><path d="M14 44l7-17h22l7 17z" fill="#c9ced8"/><path d="M21 27h22l-3-6H24z" fill="#eef1f6"/><path d="M14 44h36" stroke="#8d939e" stroke-width="2"/>',
  us: '<defs><clipPath id="c"><circle cx="32" cy="32" r="32"/></clipPath></defs><g clip-path="url(#c)"><rect width="64" height="64" fill="#fff"/>' + [0, 2, 4, 6, 8].map((k) => `<rect y="${k * 6.4 + 3}" width="64" height="6.4" fill="#d22f3d"/>`).join('') + '<rect width="30" height="31" fill="#2a4a9c"/><circle cx="9" cy="9" r="2" fill="#fff"/><circle cx="20" cy="9" r="2" fill="#fff"/><circle cx="14.5" cy="16" r="2" fill="#fff"/><circle cx="9" cy="23" r="2" fill="#fff"/><circle cx="20" cy="23" r="2" fill="#fff"/></g>',
  natgas: '<circle cx="32" cy="32" r="32" fill="#1d2b4a"/><path d="M32 12c2 8 12 12 12 24a12 12 0 0 1-24 0c0-6 3-9 5-12 1 4 3 6 5 6-1-6 0-12 2-18z" fill="#4f8cff"/><path d="M32 34c1 3 5 5 5 9a5 5 0 0 1-10 0c0-3 3-5 5-9z" fill="#bcd4ff"/>',
};
ART.cl = ART.bz = ART.oil;
const GLYPH = { xpt: 'Pt', xpd: 'Pd', copper: 'Cu', usd: '$', nq: 'N', es: 'S', ym: 'D', vix: 'V', btc: '₿', usdt: '₮' };
const GLYPH_BG = { xpt: '#6b7280', xpd: '#6b7280', copper: '#b87333', usd: '#118c4f', btc: '#f7931a', usdt: '#26a17b', nq: '#2962ff', es: '#7b1fa2', ym: '#455a64', vix: '#c62828' };
function monogram(sym) {
  const key = sym.toLowerCase();
  const wrap = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${inner}</svg>`;
  if (ART[key]) return wrap(ART[key]);
  const g = GLYPH[key];
  const txt = g ?? sym.replace(/^\d+/, '').slice(0, 2).toUpperCase();
  let h = 0; for (const ch of sym) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const bg = GLYPH_BG[key] ?? ICON_COLORS[h % ICON_COLORS.length];
  const fs2 = txt.length > 1 ? 26 : 32;
  return wrap(`<circle cx="32" cy="32" r="32" fill="${bg}"/><text x="32" y="33" font-family="Segoe UI, Arial" font-size="${fs2}" font-weight="700" fill="#fff" text-anchor="middle" dominant-baseline="central">${txt.replace(/[<&]/g, '')}</text>`);
}
const ICON_MISS = new Set(); // descargas fallidas en esta sesión (no reintentar en cada petición)
async function icon(res, sym, kind) {
  sym = sym.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
  if (!sym) return sendJson(res, { error: 'sin símbolo' }, 400);
  const base = sym.replace(/^1000+|^1M/, '').replace(/^\d+/, '') || sym;
  const file = path.join(DATA, 'icons', `${kind}-${sym}`);
  const send = (buf, type) => { res.writeHead(200, { 'content-type': type, 'cache-control': 'public, max-age=604800' }); res.end(buf); };
  // solo se guardan en disco los iconos descargados; los dibujados se generan al vuelo (cambian con la app)
  if (fs.existsSync(`${file}.png`)) return send(fs.readFileSync(`${file}.png`), 'image/png');
  const urls = kind === 'crypto'
    ? [`https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/128/color/${base.toLowerCase()}.png`, `https://assets.coincap.io/assets/icons/${base.toLowerCase()}@2x.png`]
    : kind === 'equity' ? [`https://financialmodelingprep.com/image-stock/${base}.png`] : [];
  for (const u of ICON_MISS.has(file) ? [] : urls) {
    try {
      const r = await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0' } });
      const type = r.headers.get('content-type') ?? '';
      if (r.ok && type.startsWith('image/')) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 200) { fs.writeFileSync(`${file}.png`, buf); return send(buf, 'image/png'); }
      }
    } catch {}
  }
  ICON_MISS.add(file);
  // sin icono descargable: dibujo propio (no se guarda para reintentar la descarga más adelante)
  return send(monogram(kind === 'context' || kind === 'tradfi' ? sym : base), 'image/svg+xml');
}
const alerts = new AlertEngine({
  getKlines, getHistory, subscribeKline, keyFor, parseId, lastPrice, readDrawings, readState, writeState,
  runner, broadcast, clientCount: () => wss.clients.size, TF_MS, allSymbols,
});
const apis = new ApiRegistry({ DATA, agenda, alerts, writeState, context, vault });
const ai = new AiAssistant({ apis, runner, getHistory, parseId, TF_MS, lastPrice, agenda });
// el ejecutable (Electron) puede pasar un cifrador del sistema operativo; si no, AES con llave local
const accounts = new Accounts({ DATA, sealer: globalThis.__cmSealer });

// Listo para servir: lo espera el ejecutable (Electron) antes de abrir la ventana
export const ready = new Promise((resolve, reject) => {
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE' && !process.versions.electron) {
      console.log(`ChartLab ya está corriendo en http://localhost:${PORT}`);
      process.exit(0);
    }
    reject(e);
  });
  server.listen(PORT, '127.0.0.1', () => { console.log(`MonitorMarket listo → http://localhost:${PORT}`); resolve(server.address().port); });
});
/** Cierre ordenado (el ejecutable lo llama al salir): sockets, servidor y base de datos. */
export function shutdown() {
  try { for (const c of wss.clients) c.terminate(); wss.close(); } catch {}
  try { server.closeAllConnections?.(); server.close(); } catch {}
  try { store.close?.(); } catch {}
}
