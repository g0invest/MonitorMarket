// Volumen con media (SMA) configurable, como el indicador "Volume" de TradingView.
// El histograma lo dibuja el panel (escala propia "vol"); aquí solo colores y la media.
import { sma } from './pine.js';

export const id = 'volume';
export const title = 'Volumen';
export const shortTitle = 'Volumen';

export const inputs = [
  { group: 'Volumen' },
  { id: 'upCol', type: 'color', def: 'rgba(8,153,129,0.45)', label: 'Color alcista / bajista', inline: 'vc' },
  { id: 'dnCol', type: 'color', def: 'rgba(242,54,69,0.45)', label: '', inline: 'vc' },
  { id: 'height', type: 'int', def: 18, min: 5, max: 60, label: 'Altura del histograma (% del gráfico)' },
  { group: 'Media del volumen' },
  { id: 'showMA', type: 'bool', def: true, label: 'Mostrar media (SMA)' },
  { id: 'maLen', type: 'int', def: 20, min: 1, max: 500, label: 'Longitud' },
  { id: 'maColor', type: 'color', def: '#2962FF', label: 'Color de la media' },
];

export const userPreset = {};

export const plots = [
  { id: 'ma', title: 'Volume MA', color: '#2962FF', width: 1, priceScaleId: 'vol', colorInput: 'maColor', format: 'volume', noLastValue: true },
];

export function compute(env) {
  const I = env.inputs;
  const v = env.bars.map((b) => b.v);
  const ma = I.showMA ? sma(v, I.maLen) : new Float64Array(v.length).fill(NaN);
  return { plots: { ma }, volume: { up: I.upCol, dn: I.dnCol, height: I.height } };
}

/** Texto de la leyenda: volumen, % de compra agresiva (taker) y la media. */
export function legend(i, bars, out, compact) {
  const b = bars[i];
  if (!b) return '';
  const cls = b.c >= b.o ? 'up' : 'down';
  const buy = b.v && b.tbv != null ? (b.tbv / b.v) * 100 : null;
  const ma = out.plots.ma?.[i];
  return `<b class="${cls}">${compact(b.v)}</b>${buy !== null ? `<span class="muted">compra ${buy.toFixed(0)}%</span>` : ''}${Number.isFinite(ma) ? `<b style="color:${out.maColor ?? '#2962FF'}">${compact(ma)}</b>` : ''}`;
}
