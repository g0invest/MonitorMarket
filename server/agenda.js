// Agenda económica (servidor): mismo sistema y fuentes que la app del móvil (CryptoMonitor, AgendaRepository.kt).
// - Calendario de la semana: feed oficial de Forex Factory (nfs.faireconomy.media), como mucho cada 6 h.
// - Resultado oficial de cada dato: BLS (IPC, PPI, empleo; sin clave), FRED (PCE, PIB, ventas, peticiones de paro,
//   JOLTS; clave gratuita), EIA (crudo; clave gratuita) y la Fed (comunicado del FOMC).
// - Reacción del mercado: velas de 5 min de Yahoo en la ventana posterior al dato.
// (La "cifra rápida" que la app del móvil lee de la página de Forex Factory no se usa en el PC.)
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const A = await import(pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/js/agenda-domain.js')).href);

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const CALENDAR_EVERY = 6 * HOUR, CALENDAR_RETRY = 30 * MIN, KEEP_DAYS = 8, GIVE_UP = 36 * HOUR, BLS_ATTEMPTS = 3, YAHOO_DELAY_MIN = 12;
const CALENDAR_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
const BLS_URL = 'https://api.bls.gov/publicAPI/v1/timeseries/data/';
const FED_RSS = 'https://www.federalreserve.gov/feeds/press_monetary.xml';
const UA = { 'user-agent': 'MonitorMarket/1.0 (uso personal)' };
const backoff = (n) => (n === 1 ? 3 * MIN : n === 2 ? 5 * MIN : n === 3 ? 10 * MIN : n === 4 ? 15 * MIN : n === 5 ? 30 * MIN : n <= 10 ? HOUR : 2 * HOUR);

export class Agenda {
  constructor(m) {
    this.m = m; // {readState, writeState, broadcast, notify}
    this.cache = { fetchedAt: 0, lastAttemptAt: 0, calendarError: false, events: [], week: [], ...(m.readState('agenda', {}) ?? {}) };
    this.keys = { fred: '', eia: '', alerts: true, ...(m.readState('agenda-keys', {}) ?? {}) };
    this.running = false;
    this.schedule(5000);
  }

  schedule(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.work().catch((e) => console.warn('agenda:', e.message)), Math.max(MIN / 6, ms));
  }

  async get(url) {
    const r = await fetch(url, { headers: UA });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  }

  /** Una pasada: calendario si toca, resultados y reacciones pendientes. */
  async work() {
    if (this.running) return;
    this.running = true;
    try {
      const now = Date.now();
      let c = this.cache;
      if (now - c.fetchedAt >= CALENDAR_EVERY && now - c.lastAttemptAt >= CALENDAR_RETRY) {
        const items = await this.get(CALENDAR_URL).then(JSON.parse).catch(() => null);
        c = items ? { ...c, fetchedAt: now, lastAttemptAt: now, calendarError: false, week: items.map((e) => ({ ...e, t: Date.parse(e.date) })), events: this.merge(c.events, items, now) }
          : { ...c, lastAttemptAt: now, calendarError: true };
      }
      // claves nuevas: lo que esperaba una clave vuelve a intentarse (últimos 3 días)
      let events = c.events.map((e) => (e.result === 'NO_KEY' && e.missingKey && this.hasKey(e.missingKey) && e.time >= now - 3 * DAY
        ? { ...e, result: 'WAITING', missingKey: null, resultAttempts: 0, nextResultAt: 0 } : e));
      const published = new Set(), reacted = new Set();
      events = await this.fetchResults(events, now, published);
      events = await this.fetchReactions(events, now, reacted);
      // avisos (como en el móvil): al publicarse el dato; la reacción completa el aviso ya enviado
      const alerts = [];
      events = events.map((e) => {
        const fresh = e.time >= now - GIVE_UP, isData = A.FAMILIES[e.family]?.isData;
        if (published.has(e.key) && fresh && isData && !e.notified) { alerts.push({ e, update: false }); return { ...e, notified: true }; }
        if (reacted.has(e.key) && fresh && isData && e.notified) { alerts.push({ e, update: true }); return e; }
        if (reacted.has(e.key) && fresh && isData && !e.notified && e.result !== 'WAITING') { alerts.push({ e, update: false }); return { ...e, notified: true }; }
        return e;
      });
      this.cache = { ...c, events };
      this.m.writeState('agenda', this.cache);
      this.m.broadcast({ type: 'agenda-changed' });
      if (this.keys.alerts) for (const a of alerts) this.m.notify(this.alertText(a.e, a.update));
      this.schedule(this.nextRun(now) - Date.now());
    } finally {
      this.running = false;
    }
  }

  hasKey(src) { return src === 'FRED' ? !!this.keys.fred : src === 'EIA' ? !!this.keys.eia : true; }

  merge(old, items, now) {
    const parsed = [];
    for (const it of items) {
      const impact = { High: 0, Medium: 1, Low: 2 }[it.impact];
      if (impact === undefined) continue; // festivos y similares
      const fam = A.relevant(it.title, it.country, impact);
      if (!fam) continue;
      const time = Date.parse(it.date);
      if (!Number.isFinite(time)) continue;
      parsed.push({ it, fam, impact, time });
    }
    const byKey = new Map(old.map((e) => [e.key, e]));
    const groups = new Map();
    for (const p of parsed) {
      const k = A.groupKey(p.fam, p.it.title, p.time);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(p);
    }
    const fresh = [...groups].map(([key, group]) => {
      const first = group.reduce((a, b) => (b.time < a.time ? b : a));
      const prev = byKey.get(key);
      const lines = [...group].sort((a, b) => (A.indicatorFor(b.it.title)?.weight ?? 0) - (A.indicatorFor(a.it.title)?.weight ?? 0)).map((p) => {
        const oldLine = prev?.lines.find((l) => l.title === p.it.title);
        if (oldLine && prev.result !== 'WAITING') return oldLine; // tras publicarse se conserva la previsión comparada
        return { title: p.it.title, forecast: p.it.forecast, previous: p.it.previous, actual: oldLine?.actual ?? null, note: oldLine?.note ?? null };
      });
      return {
        result: 'WAITING', resultAttempts: 0, nextResultAt: 0, missingKey: null, reaction: null, reactionStatus: 'WAITING', nextReactionAt: 0, notified: false,
        ...(prev ?? {}), key, family: first.fam, title: first.fam === 'OTHER' ? first.it.title : A.FAMILIES[first.fam].title,
        time: first.time, impact: Math.min(...group.map((g) => g.impact)), lines,
      };
    });
    const keys = new Set(fresh.map((e) => e.key));
    return [...old.filter((e) => !keys.has(e.key) && e.time >= now - KEEP_DAYS * DAY), ...fresh].sort((a, b) => a.time - b.time);
  }

  // ---------- Resultados oficiales ----------
  async fetchResults(events, now, published) {
    const due = events.filter((e) => e.time + 2 * MIN <= now && e.nextResultAt <= now && e.result === 'WAITING');
    if (!due.length) return events;
    const fetchable = (e) => e.lines.filter((l) => { const ind = A.indicatorFor(l.title); return ind && ind.source !== 'NONE' && this.hasKey(ind.source) && l.actual == null; });
    const wanted = new Set(due.flatMap((e) => fetchable(e).map((l) => A.indicatorFor(l.title))));
    const blsWanted = due.filter((e) => e.resultAttempts < BLS_ATTEMPTS).flatMap((e) => fetchable(e).map((l) => A.indicatorFor(l.title))).filter((i) => i.source === 'BLS');
    const bls = await this.fetchBls(blsWanted);
    const blsMissing = !this.keys.fred ? [] : due.flatMap((e) => fetchable(e).map((l) => A.indicatorFor(l.title)).filter((i) => i.source === 'BLS' && i.fredFallback && this.blsValue(i, bls[i.series], e.time) == null));
    const fredSeries = [...new Set([...[...wanted].filter((i) => i.source === 'FRED').map((i) => i.series), ...blsMissing.map((i) => i.fredFallback)])];
    const fred = Object.fromEntries(await Promise.all(fredSeries.map(async (s) => [s, await this.fetchFred(s)])));
    const eia = [...wanted].some((i) => i.source === 'EIA') ? await this.fetchEia() : null;
    const fedNeeded = due.filter((e) => fetchable(e).some((l) => A.indicatorFor(l.title)?.source === 'FED'));
    const fed = fedNeeded.length ? await this.fetchFed(Math.min(...fedNeeded.map((e) => e.time))) : null;

    return events.map((e) => {
      if (!due.includes(e)) return e;
      const sourced = e.lines.filter((l) => (A.indicatorFor(l.title)?.source ?? 'NONE') !== 'NONE');
      if (!sourced.length) return { ...e, result: 'NO_SOURCE' };
      const needKey = sourced.map((l) => A.indicatorFor(l.title).source).find((s) => !this.hasKey(s));
      if (needKey && sourced.every((l) => !this.hasKey(A.indicatorFor(l.title).source))) return { ...e, result: 'NO_KEY', missingKey: needKey };
      const lines = e.lines.map((l) => {
        const ind = A.indicatorFor(l.title);
        if (l.actual != null || !ind || !this.hasKey(ind.source)) return l;
        switch (ind.source) {
          case 'BLS': return { ...l, actual: this.blsValue(ind, bls[ind.series], e.time) ?? (ind.fredFallback ? this.fredValue(ind, fred[ind.fredFallback], e.time) : null) };
          case 'FRED': return { ...l, actual: this.fredValue(ind, fred[ind.series], e.time) };
          case 'EIA': return { ...l, actual: this.eiaValue(ind, eia, e.time) };
          case 'FED': return fed && fed.time >= e.time - 3 * HOUR ? { ...l, actual: fed.decision.upper, note: fed.decision.note } : l;
        }
        return l;
      });
      const pending = lines.filter((l) => { const i = A.indicatorFor(l.title); return l.actual == null && i && i.source !== 'NONE' && this.hasKey(i.source); });
      const attempts = e.resultAttempts + 1;
      if (!pending.length) { published.add(e.key); return { ...e, lines, result: 'PUBLISHED', resultAttempts: attempts }; }
      if (now > e.time + GIVE_UP) {
        const any = lines.some((l) => l.actual != null);
        if (any) published.add(e.key);
        return { ...e, lines, result: any ? 'PUBLISHED' : 'UNAVAILABLE', resultAttempts: attempts };
      }
      return { ...e, lines, resultAttempts: attempts, nextResultAt: now + backoff(attempts) };
    });
  }

  async fetchBls(inds) {
    const ids = [...new Set(inds.map((i) => i.series).filter(Boolean))];
    const out = {};
    await Promise.all(ids.map(async (id) => {
      try {
        const j = JSON.parse(await this.get(BLS_URL + id));
        if (j.status !== 'REQUEST_SUCCEEDED') return;
        out[id] = (j.Results?.series?.[0]?.data ?? []).filter((d) => d.period?.startsWith('M') && d.period !== 'M13')
          .map((d) => ({ year: Number(d.year), month: Number(d.period.slice(1)), value: Number(d.value) })).filter((o) => Number.isFinite(o.value));
      } catch {}
    }));
    return out;
  }
  blsValue(ind, obs, time) {
    if (!obs) return null;
    const [y, m] = A.referenceMonth(time);
    const cur = obs.find((o) => o.year === y && o.month === m);
    if (!cur) return null;
    const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
    const prev = obs.find((o) => o.year === py && o.month === pm)?.value;
    const yearAgo = obs.find((o) => o.year === y - 1 && o.month === m)?.value;
    return A.value(ind.calc, ind.scale, cur.value, prev, yearAgo);
  }
  async fetchFred(series) {
    try {
      const u = `https://api.stlouisfed.org/fred/series/observations?series_id=${series}&api_key=${encodeURIComponent(this.keys.fred.trim())}&file_type=json&sort_order=desc&limit=15`;
      return JSON.parse(await this.get(u)).observations.map((o) => ({ date: o.date, value: o.value === '.' ? null : Number(o.value), realtimeStart: o.realtime_start }));
    } catch { return null; }
  }
  fredValue(ind, obs, time) {
    const valid = obs?.filter((o) => o.value != null && Number.isFinite(o.value));
    const latest = valid?.[0];
    if (!latest || latest.realtimeStart < A.etDate(time)) return null;
    const d = new Date(latest.date + 'T00:00:00Z');
    d.setUTCFullYear(d.getUTCFullYear() - 1);
    const yearAgo = valid.find((o) => o.date === d.toISOString().slice(0, 10))?.value;
    return A.value(ind.calc, ind.scale, latest.value, valid[1]?.value, yearAgo);
  }
  async fetchEia() {
    try {
      const u = `https://api.eia.gov/v2/petroleum/stoc/wstk/data/?api_key=${encodeURIComponent(this.keys.eia.trim())}&frequency=weekly&data[0]=value&facets[series][]=WCESTUS1&sort[0][column]=period&sort[0][direction]=desc&length=3`;
      return JSON.parse(await this.get(u)).response.data.map((d) => ({ period: d.period, value: Number(d.value) })).filter((o) => Number.isFinite(o.value));
    } catch { return null; }
  }
  eiaValue(ind, obs, time) {
    const s = obs ? [...obs].sort((a, b) => (a.period < b.period ? 1 : -1)) : null;
    if (!s?.[0]) return null;
    const lim = new Date(time - 7 * DAY);
    if (s[0].period < A.etDate(lim.getTime())) return null;
    return A.value('DIFF', ind.scale, s[0].value, s[1]?.value, null);
  }
  async fetchFed(since) {
    try {
      const rss = await this.get(FED_RSS);
      const item = [...rss.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]).find((it) => /FOMC statement/i.test(/<title>([\s\S]*?)<\/title>/.exec(it)?.[1] ?? ''));
      if (!item) return null;
      const link = /<link>(?:<!\[CDATA\[)?\s*([\s\S]*?)\s*(?:]]>)?<\/link>/.exec(item)?.[1];
      const dt = Date.parse(/<pubDate>(?:<!\[CDATA\[)?\s*([\s\S]*?)\s*(?:]]>)?<\/pubDate>/.exec(item)?.[1] ?? '');
      if (!link || !Number.isFinite(dt) || dt < since - 3 * HOUR) return null;
      const decision = A.parseFedStatement(await this.get(link));
      return decision ? { time: dt, decision } : null;
    } catch { return null; }
  }

  // ---------- Reacción del mercado ----------
  async fetchReactions(events, now, reacted) {
    const due = events.filter((e) => e.reactionStatus === 'WAITING' && e.nextReactionAt <= now && e.time + (A.windowOf(e.family) + YAHOO_DELAY_MIN) * MIN <= now);
    if (!due.length) return events;
    const candles = Object.fromEntries((await Promise.all(A.MACRO.map(async (a) => [a.id, await this.fiveMinute(a.yahoo)]))).filter(([, c]) => c));
    return events.map((e) => {
      if (!due.includes(e)) return e;
      if (e.time < now - 4 * DAY) return { ...e, reactionStatus: 'UNAVAILABLE' };
      const moves = {};
      for (const [k, c] of Object.entries(candles)) { const v = A.reactionMove(c, e.time, A.windowOf(e.family)); if (v != null) moves[k] = v; }
      if (A.reactionScore(e.family, moves) != null) { reacted.add(e.key); return { ...e, reaction: moves, reactionStatus: 'DONE' }; }
      if (now > e.time + 6 * HOUR) return { ...e, reactionStatus: 'UNAVAILABLE' };
      return { ...e, nextReactionAt: now + 10 * MIN };
    });
  }
  async fiveMinute(ysym) {
    try {
      const j = JSON.parse(await this.get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ysym)}?interval=5m&range=5d`));
      const r = j.chart.result[0], q = r.indicators.quote[0];
      return r.timestamp.map((ts, i) => (q.close[i] == null ? null : { t: ts * 1000, c: q.close[i] })).filter(Boolean);
    } catch { return null; }
  }

  nextRun(now) {
    const c = this.cache;
    const cand = [Math.max(c.fetchedAt + CALENDAR_EVERY, c.lastAttemptAt + CALENDAR_RETRY)];
    for (const e of c.events) {
      if (e.result === 'WAITING') cand.push(Math.max(e.nextResultAt, e.time + 2 * MIN));
      if (e.reactionStatus === 'WAITING') cand.push(Math.max(e.nextReactionAt, e.time + (A.windowOf(e.family) + YAHOO_DELAY_MIN) * MIN));
    }
    return Math.min(Math.max(Math.min(...cand), now + MIN), now + 6 * HOUR);
  }

  alertText(e, update) {
    const lines = e.lines.map((l) => `${A.indicatorFor(l.title)?.label ?? l.title}: ${A.actualText(l) ?? '—'} (prev. ${l.forecast || '—'})`).join(' · ');
    const read = A.resultReading(e);
    const react = e.reaction ? `Reacción: ${A.reactionLine(e.family, e.reaction)}` : '';
    return { title: `${update ? 'Reacción · ' : 'Dato · '}${e.title}`, text: [lines, read, react].filter(Boolean).join('\n') };
  }

  // ---------- API ----------
  async http(req, res, url, { sendJson, readJson }) {
    const sub = url.pathname.split('/').filter(Boolean)[2];
    if (!sub && req.method === 'GET') {
      return sendJson(res, { fetchedAt: this.cache.fetchedAt, calendarError: this.cache.calendarError, events: this.cache.events, week: this.cache.week ?? [], nextRunAt: this.nextRun(Date.now()), keys: { fred: !!this.keys.fred, eia: !!this.keys.eia, alerts: this.keys.alerts } });
    }
    if (sub === 'keys' && req.method === 'PUT') {
      const b = (await readJson(req)) ?? {};
      if (typeof b.fred === 'string' && b.fred.trim()) this.keys.fred = b.fred.trim();
      if (typeof b.eia === 'string' && b.eia.trim()) this.keys.eia = b.eia.trim();
      if (b.alerts !== undefined) this.keys.alerts = !!b.alerts;
      this.m.writeState('agenda-keys', this.keys);
      this.schedule(1000);
      return sendJson(res, { ok: true });
    }
    if (sub === 'refresh' && req.method === 'POST') { this.schedule(500); return sendJson(res, { ok: true }); }
    return sendJson(res, { error: 'ruta no válida' }, 404);
  }
}
