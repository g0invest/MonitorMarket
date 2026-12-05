// Indicadores nativos de la versión pública «MonitorMarket By G0Invest».
import * as estructura from './estructura.js';
import * as volume from './volume.js';

export const EDITION = 'share';

/** Indicadores nativos (una sola instancia por gráfico). */
export const INDICATORS = [volume, estructura];

export const NATIVE_INFO = {
  volume: { cat: 'Volumen', desc: 'Histograma de volumen con su media y el % de compra agresiva' },
  estructura: { cat: 'G0Invest', desc: 'Smart Money Concepts de G0Invest: estructura mayor e interna (BOS/CHoCH), order blocks, FVG, EQH/EQL, barridas de liquidez (giros y PDH/PDL) y rango premium/descuento' },
};

/** Indicadores con los que arranca un panel nuevo. */
export const DEFAULT_SET = () => [
  { id: 'volume', inputs: {}, visible: true },
  { id: 'estructura', inputs: {}, visible: true },
];
