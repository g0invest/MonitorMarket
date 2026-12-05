// Conexión con el servidor local: histórico por HTTP y velas en vivo por WebSocket.
/** "BTCUSDT" → "btcusdt@kline_15m" · "BYBIT:BTCUSDT" → "bybit:btcusdt@kline_15m" */
export const streamKey = (symbol, tf) => `${symbol.toLowerCase()}@kline_${tf}`;

export class Feed {
  constructor() {
    this.handlers = new Map(); // key -> Set<fn>
    this.statusFns = new Set();
    this.resyncFns = new Set();
    this.tickerFns = new Set();
    this.evFns = new Map(); // tipo de mensaje -> Set<fn>
    this.watchSyms = [];
    this.upstream = false;
    this.everOpen = false;
    this.connect();
  }

  connect() {
    const ws = (this.ws = new WebSocket(`ws://${location.host}/ws`));
    ws.onopen = () => {
      for (const key of this.handlers.keys()) ws.send(JSON.stringify({ op: 'sub', key }));
      if (this.watchSyms.length) ws.send(JSON.stringify({ op: 'watch', symbols: this.watchSyms }));
      if (this.everOpen) this.resync(); // reconexión: rellenar el hueco
      this.everOpen = true;
    };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === 'kline') {
        this.handlers.get(m.key)?.forEach((fn) => fn(m.bar));
      } else if (this.evFns.has(m.type)) {
        this.evFns.get(m.type).forEach((fn) => fn(m));
      } else if (m.type === 'tickers') {
        this.tickerFns.forEach((fn) => fn(m.data));
      } else if (m.type === 'status') {
        const wasDown = !this.upstream;
        this.upstream = m.upstream;
        this.emitStatus();
        if (m.upstream && wasDown && this.everOpen) this.resync();
      }
    };
    ws.onclose = () => {
      this.upstream = false;
      this.emitStatus();
      setTimeout(() => this.connect(), 1500);
    };
  }

  emitStatus() {
    const s = this.ws.readyState === WebSocket.OPEN && this.upstream ? 'live' : 'down';
    this.statusFns.forEach((fn) => fn(s));
  }

  resync() { this.resyncFns.forEach((fn) => fn()); }
  onStatus(fn) { this.statusFns.add(fn); }
  onTickers(fn) { this.tickerFns.add(fn); }
  /** Mensajes del servidor por tipo ('alert', 'alerts-changed', …). */
  on(type, fn) { if (!this.evFns.has(type)) this.evFns.set(type, new Set()); this.evFns.get(type).add(fn); }
  /** Símbolos cuyos tickers 24h queremos recibir (listas). */
  watch(symbols) { this.setWatch('list', symbols); }
  /** Grupos independientes (lista, trading…): el servidor recibe la unión. */
  setWatch(group, symbols) {
    (this.watchGroups ??= new Map()).set(group, symbols ?? []);
    const all = [...new Set([...this.watchGroups.values()].flat())];
    if (all.length === this.watchSyms.length && all.every((s, i) => s === this.watchSyms[i])) return;
    this.watchSyms = all;
    this.send({ op: 'watch', symbols: this.watchSyms });
  }
  onResync(fn) { this.resyncFns.add(fn); return () => this.resyncFns.delete(fn); }

  send(msg) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  subscribe(symbol, tf, fn) {
    const key = streamKey(symbol, tf);
    let set = this.handlers.get(key);
    if (!set) {
      set = new Set();
      this.handlers.set(key, set);
      this.send({ op: 'sub', key });
    }
    set.add(fn);
    return () => {
      set.delete(fn);
      if (!set.size) {
        this.handlers.delete(key);
        this.send({ op: 'unsub', key });
      }
    };
  }

  async history(symbol, tf, end) {
    const q = new URLSearchParams({ symbol, tf });
    if (end) q.set('end', String(end));
    const res = await fetch('/api/klines?' + q);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || res.statusText);
    return body;
  }

  async symbols() {
    const res = await fetch('/api/symbols');
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || res.statusText);
    return body;
  }
}
