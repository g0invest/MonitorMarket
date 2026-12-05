// Lightweight Charts trabaja en UTC. Desplazamos cada vela a la hora local del PC
// (UTC-5 en Colombia) o a la zona elegida en Configuración, para que los cortes de día y las etiquetas coincidan con TradingView.
// Los datos reales (b.t en ms UTC) no se tocan: solo cambia la posición en pantalla.
// Zona horaria del gráfico (Configuración → General): '' = la del PC; si no, una zona IANA ('UTC', 'America/New_York'…).
let TZ = (() => { try { return JSON.parse(localStorage.getItem('cm.prefs') || '{}').tz ?? ''; } catch { return ''; } })();
const tzCache = new Map();
/** Desfase (s) de la zona elegida en el instante ms (con horario de verano). */
function tzOffsetSec(ms) {
  if (!TZ) return -new Date(ms).getTimezoneOffset() * 60;
  if (TZ === 'UTC') return 0;
  const hour = Math.floor(ms / 3600e3);
  let v = tzCache.get(hour);
  if (v === undefined) {
    try {
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(hour * 3600e3)).map((x) => [x.type, x.value]));
      v = (Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - hour * 3600e3) / 1000;
    } catch { v = -new Date(ms).getTimezoneOffset() * 60; }
    if (tzCache.size > 50000) tzCache.clear();
    tzCache.set(hour, v);
  }
  return v;
}
export const chartTimeZone = () => TZ;
export function setChartTimeZone(tz) { TZ = tz || ''; tzCache.clear(); }
export const toChartTime = (ms) => Math.floor(ms / 1000) + tzOffsetSec(ms);

const EN_UI = globalThis.CM_LOCALE === 'en-US';
const DAYS = EN_UI ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] : ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MONTHS = EN_UI ? ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] : ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const p2 = (n) => String(n).padStart(2, '0');

/** Etiqueta del cursor: "jue 06 nov '26  15:00" */
export function crosshairLabel(chartTime) {
  const d = new Date(chartTime * 1000);
  return `${DAYS[d.getUTCDay()]} ${p2(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} '${String(d.getUTCFullYear()).slice(2)}  ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
}

/** Marcas del eje de tiempo (tipos de TickMarkType: 0 año, 1 mes, 2 día, 3 hora, 4 hora con segundos). */
export function tickMark(chartTime, type) {
  const d = new Date(chartTime * 1000);
  switch (type) {
    case 0: return String(d.getUTCFullYear());
    case 1: return MONTHS[d.getUTCMonth()];
    case 2: return String(d.getUTCDate());
    case 3: return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
    default: return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
  }
}

export const TF_MS = {
  '1m': 60e3, '3m': 180e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3,
  '1h': 3600e3, '2h': 7200e3, '4h': 14400e3, '6h': 21600e3, '12h': 43200e3,
  '1d': 86400e3, '1w': 604800e3,
};

/** "15m" → "15", "1h" → "1H", "1d" → "1D" (como lo muestra TradingView). */
export const tfLabel = (tf) => (tf.endsWith('m') ? tf.slice(0, -1) : tf.toUpperCase());

export function countdown(ms) {
  if (ms < 0) ms = 0;
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d) return `${d}d ${p2(h)}:${p2(m)}`;
  if (h) return `${h}:${p2(m)}:${p2(sec)}`;
  return `${p2(m)}:${p2(sec)}`;
}

/**
 * Coordenada x de un índice lógico, también fraccionario (un punto a mitad de vela, p. ej. un dibujo hecho en 5m visto en 1H).
 * Lightweight Charts devuelve 0 para índices no enteros (por eso los dibujos «saltaban» al borde izquierdo): se interpola.
 */
export function logicalX(ts, l) {
  if (l === null || l === undefined || !Number.isFinite(l)) return null;
  const k = Math.floor(l);
  const x0 = ts.logicalToCoordinate(k);
  if (x0 === null || l === k) return x0;
  const x1 = ts.logicalToCoordinate(k + 1);
  return x1 === null ? x0 : x0 + (x1 - x0) * (l - k);
}

/** Inverso de toChartTime: hora «de pared» del gráfico (s) → ms UTC reales. */
export function fromChartTime(sec) {
  let ms = sec * 1000 - tzOffsetSec(sec * 1000) * 1000;
  ms = sec * 1000 - tzOffsetSec(ms) * 1000; // segunda pasada: cambios de horario de verano
  return ms;
}
