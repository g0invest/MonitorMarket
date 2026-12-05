// Ejecuta los indicadores de ChartLab (los mismos módulos que usa el navegador) en el servidor:
// para alertas basadas en indicadores y para el snapshot del briefing.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const IND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/js/ind');

const PINE_TF = (tf) => { const n = parseInt(tf, 10), u = tf.slice(-1); return u === 'm' ? String(n) : u === 'h' ? String(n * 60) : u === 'd' ? 'D' : 'W'; };

export class IndicatorRunner {
  constructor({ getHistory, TF_MS, readDrawings, lastPrice, loadScripts }) {
    this.getHistory = getHistory;
    this.loadScripts = loadScripts ?? (() => []);
    this.TF_MS = TF_MS;
    this.readDrawings = readDrawings;
    this.lastPrice = lastPrice;
  }

  async registry() {
    if (!this.reg) this.reg = await import(pathToFileURL(path.join(IND_DIR, 'registry.js')).href);
    const list = this.loadScripts();
    if (list !== this.lastScripts) { this.reg.setScripts(list); this.lastScripts = list; }
    return this.reg;
  }

  /** Catálogo de eventos de alerta de cada indicador (nativos, estándar y scripts de Pine). */
  async catalog() {
    const reg = await this.registry();
    return reg.alertable().map((d) => ({ id: d.id, title: d.title, events: d.alertEvents }));
  }

  /**
   * Calcula un indicador sobre `id`/`tf`.
   * @param {{bars?:number, closedOnly?:boolean, lowerCap?:number}} opts
   */
  async compute(indId, id, tf, inputs = {}, opts = {}) {
    const reg = await this.registry();
    const def = reg.getDef(indId);
    if (!def) throw new Error(reg.defError(indId) ?? `indicador desconocido: ${indId}`);
    const I = { ...reg.defaults(def), ...(def.userPreset ?? {}), ...inputs };
    const TF = this.TF_MS;
    let bars = await this.getHistory(id, tf, opts.bars ?? 2000);
    if (opts.closedOnly && bars.length && bars.at(-1).t + TF[tf] > Date.now()) bars = bars.slice(0, -1);
    const series = {};
    const load = async (key) => {
      if (series[key] !== undefined) return;
      const t = key.includes('@') ? key.split('@').pop() : key;
      if (!TF[t]) { series[key] = null; return; }
      const sym = key.includes('@') ? resolveSym(key.slice(0, key.lastIndexOf('@'))) : id;
      if (!sym) { series[key] = null; return; }
      const lower = TF[t] < TF[tf];
      const span = Math.ceil((bars.length * TF[tf]) / TF[t]);
      const need = lower ? Math.min(span, opts.lowerCap ?? 15000) : Math.min(span + 400, 5000);
      try { series[key] = await this.getHistory(sym, t, need); } catch { series[key] = null; }
    };
    for (const t of def.requiredTimeframes?.(I, tf) ?? []) await load(t);
    const env = { bars, tf, inputs: I, symbol: id, series: (t) => series[t] ?? null };
    let out = def.compute(env);
    // scripts de Pine: descubren en la primera pasada qué otras temporalidades piden
    if (out.needSeries?.length) {
      for (const k of out.needSeries) await load(k);
      out = def.compute(env);
    }
    return { def, I, bars, out };
  }

  /** Estado de los indicadores por temporalidad (para el briefing / Claude). */
  async snapshot(id, tfs) {
    const symbol = id.replace(/^\w+:/, '');
    const res = { symbol: id, time: new Date().toISOString(), price: this.lastPrice(id), lbank: this.lastPrice(id, 'lbank') ?? null, tfs: {} };
    const reg = await this.registry();
    const has = (k) => reg.byId.has(k); // la edición pública no trae todos los nativos
    const lastBar = (bars) => { const b = bars.at(-1); return { t: new Date(b.t).toISOString(), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }; };
    for (const tf of tfs) {
      const o = { tf };
      if (has('estructura')) try {
        // SMC propio (el que va en la versión para compartir): resumen directo de su estado
        const est = await this.compute('estructura', id, tf, {}, { bars: 3000 });
        if (!o.last) o.last = lastBar(est.bars);
        const st = est.out.state, dir = (t) => (t > 0 ? 'alcista' : t < 0 ? 'bajista' : 'sin definir');
        o.estructura = {
          mayor: dir(st.mayor), interna: dir(st.interna), rango: st.rango, dia: st.dia,
          orderBlocks: st.orderBlocks.map((x) => ({ ...x, desde: new Date(x.desde).toISOString() })),
          fvg: st.fvg.map((x) => ({ ...x, desde: new Date(x.desde).toISOString() })),
          liquidez: st.liquidez,
          eventos: lastEvents(est.out.events, est.bars, 12),
        };
      } catch (e) { o.estructura = { error: e.message }; }
      o.intervalo = PINE_TF(tf);
      res.tfs[tf] = o;
    }
    res.dibujos = this.readDrawings(String(symbol).replace(/^\w+:/, '').replace(/\.P$/, '')).map((d) => ({ tipo: d.type, texto: d.text || undefined, precios: d.points.map((q) => q.p), tiempos: d.points.map((q) => new Date(q.t).toISOString()) }));
    return res;
  }
}

/** "BINANCE:ETHUSDT.P" / "TVC:DXY" / "ETHUSDT" → id del servidor (mejor esfuerzo). */
function resolveSym(raw) {
  const s = String(raw).trim();
  if (/^(CTX|BYBIT):/.test(s)) return s;
  const CTX = { 'TVC:DXY': 'CTX:DXY', 'TVC:US10Y': 'CTX:US10Y', 'TVC:VIX': 'CTX:VIX', 'CRYPTOCAP:BTC.D': 'CTX:BTCD', 'CRYPTOCAP:USDT.D': 'CTX:USDTD', 'TVC:USOIL': 'CTX:CL', 'TVC:UKOIL': 'CTX:BRN' };
  if (CTX[s.toUpperCase()]) return CTX[s.toUpperCase()];
  const base = s.replace(/^[A-Z_]+:/i, '').replace(/\.P$/i, '').toUpperCase();
  return /^[A-Z0-9]{2,20}$/.test(base) ? base : null;
}

function lastEvents(events = [], bars, n) {
  return events.slice(-n).map((e) => ({ vela: new Date(bars[e.i]?.t ?? 0).toISOString(), evento: e.id, texto: e.text }));
}
const round = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
