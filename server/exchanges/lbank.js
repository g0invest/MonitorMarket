// LBANK perpetuos: su API pública solo publica instrumentos y precio actual (no velas, y el
// protocolo WebSocket de contratos no está documentado). Se usa para el precio en vivo en las
// listas y para alertas sobre el precio de LBANK (donde opera el usuario).
const URL_MD = 'https://lbkperp.lbank.com/cfd/openApi/v1/pub/marketData?productGroup=SwapU';

// Binance → LBANK cuando el nombre difiere
const TO_LBANK = { XAUUSDT: 'GOLDUSDT', CLUSDT: 'XTIUSDT' };
export const lbankSymbolFor = (binanceSymbol) => TO_LBANK[binanceSymbol] ?? binanceSymbol;

export class LbankPrices {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.map = new Map(); // símbolo LBANK -> {c, mark, t}
    this.wanted = () => false;
    setInterval(() => this.poll(), 2000);
  }
  async poll(force = false) {
    if (!force && !this.wanted()) return;
    try {
      const res = await fetch(URL_MD);
      const j = await res.json();
      const changed = [];
      for (const x of j.data ?? []) {
        const c = +x.lastPrice;
        const old = this.map.get(x.symbol);
        this.map.set(x.symbol, { c, mark: +x.markedPrice, o: +x.openPrice, t: Date.now() });
        if (!old || old.c !== c) changed.push(x.symbol);
      }
      if (changed.length) this.onUpdate(changed);
    } catch (e) {
      console.warn('lbank:', e.message);
    }
  }
  /** Precio LBANK del símbolo de Binance equivalente (o undefined). */
  priceFor(binanceSymbol) { return this.map.get(lbankSymbolFor(binanceSymbol)); }
}
