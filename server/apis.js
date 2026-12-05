// Configuración → APIs: un solo sitio para ver y configurar las fuentes de datos y servicios externos.
// · Sin clave (públicas): Binance, Bybit, LBANK, Yahoo, CoinGecko, Forex Factory, BLS, Fed → solo estado / prueba.
// · Con clave gratuita: FRED, EIA (agenda), Telegram (alertas), CoinGecko Demo.
// · De pago / opcionales: CoinGlass, Claude (Anthropic) y servidores compatibles con OpenAI (p. ej. un modelo local).
// Las claves viven en el PC de cada usuario: data/secrets/apikeys.json (las de FRED/EIA/Telegram siguen en el estado de la
// agenda y de las alertas). Nunca se devuelven completas al navegador ni se escriben en el log.
import fs from 'node:fs';
import path from 'node:path';
import { checkBaseUrl } from './ai.js';

const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' };
const CLAUDE_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'];

/** Catálogo. fields: {id, label, secret?, type?, options?, placeholder?, def?} */
const PROVIDERS = [
  { id: 'binance', cat: 'free', name: 'Binance USDⓈ-M Futures', use: 'Velas, tiempo real, volumen comprador/vendedor y listas', url: 'https://developers.binance.com/docs/derivatives' },
  { id: 'bybit', cat: 'free', name: 'Bybit', use: 'Velas y tiempo real (prefijo BYBIT:)', url: 'https://bybit-exchange.github.io/docs/' },
  { id: 'lbank', cat: 'free', name: 'LBANK', use: 'Precio en vivo de los perpetuos', url: 'https://www.lbank.com/' },
  { id: 'yahoo', cat: 'free', name: 'Yahoo Finance', use: 'Activos de contexto (DXY, bonos, NQ, ES, VIX, oro, petróleo) y reacción de la agenda' },
  { id: 'coingecko', cat: 'free', name: 'CoinGecko', use: 'Dominancia BTC.D / USDT.D. Una clave Demo (gratis) sube el límite de consultas', url: 'https://www.coingecko.com/en/api',
    fields: [{ id: 'key', label: 'Clave (opcional)', secret: true, placeholder: 'CG-…' }, { id: 'plan', label: 'Plan', type: 'select', options: [['demo', 'Demo (gratis)'], ['pro', 'Pro (de pago)']], def: 'demo' }] },
  { id: 'forexfactory', cat: 'free', name: 'Forex Factory', use: 'Calendario económico de la agenda (feed semanal público)' },
  { id: 'bls', cat: 'free', name: 'BLS · Reserva Federal', use: 'Datos oficiales de EE. UU. (IPC, empleo) y comunicados de la Fed para la agenda' },
  { id: 'fred', cat: 'key', name: 'FRED (Fed de San Luis)', use: 'PCE, PIB, ventas minoristas, paro semanal y JOLTS en la agenda', url: 'https://fred.stlouisfed.org/docs/api/api_key.html',
    fields: [{ id: 'key', label: 'Clave', secret: true }] },
  { id: 'eia', cat: 'key', name: 'EIA (energía EE. UU.)', use: 'Inventarios de crudo semanales en la agenda', url: 'https://www.eia.gov/opendata/register.php',
    fields: [{ id: 'key', label: 'Clave', secret: true }] },
  { id: 'telegram', cat: 'key', name: 'Telegram (tu bot)', use: 'Avisos de alertas a tu chat (crea el bot con @BotFather)', url: 'https://core.telegram.org/bots#how-do-i-create-a-bot',
    fields: [{ id: 'token', label: 'Token del bot', secret: true, placeholder: '123456:ABC…' }, { id: 'chat', label: 'Chat ID' }] },
  { id: 'coinglass', cat: 'paid', name: 'CoinGlass API', use: 'Liquidaciones, long/short, open interest y funding (para módulos próximos)', url: 'https://www.coinglass.com/pricing', soon: true,
    fields: [{ id: 'key', label: 'Clave', secret: true }] },
  { id: 'anthropic', cat: 'paid', name: 'Claude (Anthropic)', use: 'Asistente de IA del gráfico (botón ✦ de la barra derecha, debajo de Trading): se activa al guardar la clave. Usa tu propia clave (Anthropic cobra según el uso)', url: 'https://console.anthropic.com/settings/keys',
    fields: [{ id: 'key', label: 'Clave', secret: true, placeholder: 'sk-ant-…' }, { id: 'model', label: 'Modelo', type: 'select', options: CLAUDE_MODELS.map((m) => [m, m]), def: 'claude-opus-5-5' }] },
  { id: 'openai', cat: 'paid', name: 'Compatible con OpenAI', use: 'Otra IA o un modelo local (LM Studio, Ollama…) para el asistente «IA». http solo para servidores en este PC; si no, https',
    fields: [{ id: 'base', label: 'URL base', placeholder: 'http://127.0.0.1:1234/v1' }, { id: 'key', label: 'Clave (si hace falta)', secret: true }, { id: 'model', label: 'Modelo' }] },
];

export class ApiRegistry {
  /** m: {DATA, agenda, alerts, writeState, context} */
  constructor(m) {
    this.m = m;
    this.file = path.join(m.DATA, 'secrets', 'apikeys.json');
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    let plain = false;
    try { const r = m.vault.openJson(JSON.parse(fs.readFileSync(this.file, 'utf8'))); this.own = r.value ?? {}; plain = r.plain; } catch { this.own = {}; }
    if (plain && Object.keys(this.own).length) this.save(); // archivo antiguo en texto plano → cifrado
    this.status = {}; // id → {ok, msg, at}
    this.applyRuntime();
  }

  save() { fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.m.vault.sealJson(this.own))); fs.renameSync(this.file + '.tmp', this.file); }
  /** Las claves que usan otros módulos en tiempo de ejecución. */
  applyRuntime() { this.m.context?.setCoinGeckoKey?.(this.own.coingecko?.key ?? '', this.own.coingecko?.plan ?? 'demo'); }

  // ---------- lectura / escritura de los valores (algunos viven en la agenda y las alertas) ----------
  get(id) {
    const A = this.m.agenda, L = this.m.alerts;
    if (id === 'fred') return { key: A.keys.fred ?? '' };
    if (id === 'eia') return { key: A.keys.eia ?? '' };
    if (id === 'telegram') return { token: L.settings.telegram?.token ?? '', chat: L.settings.telegram?.chat ?? '' };
    return this.own[id] ?? {};
  }
  set(id, vals) {
    const A = this.m.agenda, L = this.m.alerts;
    if (id === 'fred' || id === 'eia') { A.keys[id] = vals.key ?? ''; this.m.writeState('agenda-keys', A.keys); return; }
    if (id === 'telegram') { L.settings.telegram = { token: vals.token ?? '', chat: vals.chat ?? '' }; this.m.writeState('alertsettings', L.settings); return; }
    this.own[id] = vals;
    this.save();
    this.applyRuntime();
  }

  /** Vista para el navegador: los secretos solo como «guardado · …1234». */
  list() {
    return PROVIDERS.map((p) => {
      const v = this.get(p.id);
      const fields = (p.fields ?? []).map((f) => (f.secret
        ? { ...f, set: !!v[f.id], hint: v[f.id] ? `…${String(v[f.id]).slice(-4)}` : '' }
        : { ...f, value: v[f.id] ?? f.def ?? '' }));
      const configured = !(p.fields ?? []).length || (p.fields ?? []).filter((f) => f.secret || !f.type).some((f) => v[f.id]);
      return { id: p.id, cat: p.cat, name: p.name, use: p.use, url: p.url, soon: !!p.soon, fields, configured, status: this.status[p.id] ?? null };
    });
  }

  /** Aplica un cambio desde el navegador. Un secreto vacío = se mantiene; `clear: true` lo borra todo. */
  update(id, body) {
    const p = PROVIDERS.find((x) => x.id === id);
    if (!p?.fields) throw new Error('esta fuente no tiene ajustes');
    const cur = { ...this.get(id) };
    if (body.clear) { for (const f of p.fields) cur[f.id] = f.def ?? ''; }
    else {
      for (const f of p.fields) {
        const v = body.values?.[f.id];
        if (v === undefined || v === null) continue;
        const s = String(v).trim().slice(0, 500);
        if (f.secret && !s) continue;
        if (f.type === 'select' && !f.options.some(([k]) => k === s)) continue;
        if (f.id === 'base' && s) checkBaseUrl(s);
        cur[f.id] = s;
      }
    }
    this.set(id, cur);
    delete this.status[id];
  }

  // ---------- prueba de conexión (sin enviar mensajes ni gastar cuota relevante) ----------
  async test(id) {
    const v = this.get(id);
    const secrets = Object.values(v).filter((x) => typeof x === 'string' && x.length > 6);
    const clean = (s) => secrets.reduce((t, k) => t.split(k).join('•••'), String(s)); // nunca devolver una clave en un error
    const get = async (url, headers = {}) => {
      const r = await fetch(url, { headers: { ...UA, ...headers }, signal: AbortSignal.timeout(9000) });
      let body = null;
      try { body = await r.json(); } catch {}
      return { r, body };
    };
    let res;
    try {
      res = await (async () => {
        switch (id) {
          case 'binance': { const { r } = await get('https://fapi.binance.com/fapi/v1/ping'); return r.ok ? [true, 'Conectado'] : [false, `HTTP ${r.status}`]; }
          case 'bybit': { const { r } = await get('https://api.bybit.com/v5/market/time'); return r.ok ? [true, 'Conectado'] : [false, `HTTP ${r.status}`]; }
          case 'lbank': { const { r } = await get('https://lbkperp.lbank.com/cfd/openApi/v1/pub/marketData?productGroup=SwapU'); return r.ok ? [true, 'Conectado'] : [false, `HTTP ${r.status}`]; }
          case 'yahoo': { const { r } = await get('https://query1.finance.yahoo.com/v8/finance/chart/ES=F?interval=1h&range=1d'); return r.ok ? [true, 'Conectado'] : [false, `HTTP ${r.status}`]; }
          case 'coingecko': {
            const pro = v.plan === 'pro' && v.key;
            const { r } = await get(`https://${pro ? 'pro-api' : 'api'}.coingecko.com/api/v3/ping`, v.key ? { [pro ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key']: v.key } : {});
            return r.ok ? [true, v.key ? 'Clave válida' : 'Conectado (sin clave)'] : [false, r.status === 401 || r.status === 400 ? 'Clave no válida para ese plan' : `HTTP ${r.status}`];
          }
          case 'forexfactory': {
            // no se consulta de nuevo (el feed limita las peticiones): se informa del último intento de la agenda
            const c = this.m.agenda.cache ?? {};
            if (c.calendarError) return [false, `Último intento con error: ${c.calendarError}`];
            return c.fetchedAt ? [true, `Calendario actualizado ${new Date(c.fetchedAt).toLocaleString('es-CO', { hour12: false })}`] : [false, 'Aún sin descargar'];
          }
          case 'bls': { const { r } = await get('https://www.federalreserve.gov/feeds/press_monetary.xml'); return r.ok ? [true, 'Conectado'] : [false, `HTTP ${r.status}`]; }
          case 'fred': {
            if (!v.key) return [false, 'Falta la clave'];
            const { r } = await get(`https://api.stlouisfed.org/fred/series?series_id=GDP&file_type=json&api_key=${encodeURIComponent(v.key)}`);
            return r.ok ? [true, 'Clave válida'] : [false, r.status === 400 ? 'Clave no válida' : `HTTP ${r.status}`];
          }
          case 'eia': {
            if (!v.key) return [false, 'Falta la clave'];
            const { r } = await get(`https://api.eia.gov/v2/?api_key=${encodeURIComponent(v.key)}`);
            return r.ok ? [true, 'Clave válida'] : [false, r.status === 403 || r.status === 401 ? 'Clave no válida' : `HTTP ${r.status}`];
          }
          case 'telegram': {
            if (!v.token) return [false, 'Falta el token'];
            const { r, body } = await get(`https://api.telegram.org/bot${v.token}/getMe`);
            if (!r.ok) return [false, r.status === 401 || r.status === 404 ? 'Token no válido' : `HTTP ${r.status}`];
            return [true, `Bot @${body?.result?.username ?? '?'}${v.chat ? '' : ' · falta el Chat ID'}`];
          }
          case 'coinglass': {
            if (!v.key) return [false, 'Falta la clave'];
            const { r, body } = await get('https://open-api-v4.coinglass.com/api/futures/supported-coins', { 'CG-API-KEY': v.key });
            return r.ok && String(body?.code) === '0' ? [true, 'Clave válida'] : [false, body?.msg ? `CoinGlass: ${body.msg}` : `HTTP ${r.status}`];
          }
          case 'anthropic': {
            if (!v.key) return [false, 'Falta la clave'];
            const { r, body } = await get('https://api.anthropic.com/v1/models?limit=20', { 'x-api-key': v.key, 'anthropic-version': '2023-06-01' });
            if (!r.ok) return [false, r.status === 401 ? 'Clave no válida' : body?.error?.message ?? `HTTP ${r.status}`];
            const ids = (body?.data ?? []).map((x) => x.id);
            return [true, `Clave válida${v.model && ids.length && !ids.includes(v.model) ? ` · ojo: «${v.model}» no aparece en tu cuenta` : ''}`];
          }
          case 'openai': {
            if (!v.base) return [false, 'Falta la URL base'];
            checkBaseUrl(v.base);
            const { r, body } = await get(`${v.base.replace(/\/+$/, '')}/models`, v.key ? { authorization: `Bearer ${v.key}` } : {});
            if (!r.ok) return [false, r.status === 401 ? 'Clave no válida' : `HTTP ${r.status}`];
            const n = (body?.data ?? []).length;
            return [true, `Conectado${n ? ` · ${n} modelo(s)` : ''}`];
          }
          default: return [false, 'Fuente desconocida'];
        }
      })();
    } catch (e) {
      res = [false, e.name === 'TimeoutError' ? 'Sin respuesta (9 s)' : `Sin conexión: ${e.cause?.code ?? e.message}`];
    }
    this.status[id] = { ok: res[0], msg: clean(res[1]), at: Date.now() };
    return this.status[id];
  }

  async http(req, res, url, { sendJson, readJson }) {
    const m = /^\/api\/apis(?:\/([a-z]+))?(?:\/(test))?$/.exec(url.pathname);
    if (!m) return sendJson(res, { error: 'ruta no válida' }, 404);
    const [, id, act] = m;
    try {
      if (!id && req.method === 'GET') return sendJson(res, { providers: this.list() });
      if (id && act === 'test' && req.method === 'POST') return sendJson(res, await this.test(id));
      if (id && !act && req.method === 'PUT') { this.update(id, (await readJson(req)) ?? {}); return sendJson(res, { ok: true, provider: this.list().find((p) => p.id === id) }); }
    } catch (e) { return sendJson(res, { error: e.message }, 400); }
    return sendJson(res, { error: 'método no permitido' }, 405);
  }
}
