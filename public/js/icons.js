// Iconos de activos: el servidor los descarga una vez (cripto, acciones) o genera uno propio (materias primas,
// contexto) y los deja en caché (data/icons).
const COMMOD = { XAU: 'xau', XAG: 'xag', XPT: 'xpt', XPD: 'xpd', CL: 'oil', BZ: 'oil', COPPER: 'copper', NATGAS: 'natgas' };

export function iconUrl(m) {
  if (!m) return '';
  if (m.kind === 'context') return `/api/icon?sym=${encodeURIComponent(m.icon ?? m.symbol)}&kind=context`;
  if (m.kind === 'stock' || m.kind === 'etf') return `/api/icon?sym=${encodeURIComponent(m.base)}&kind=equity`;
  if (m.kind === 'forex') return `/api/icon?sym=${encodeURIComponent(m.base.slice(0, 3))}&kind=context`;
  if (m.kind === 'index' || m.kind === 'future' || m.kind === 'fund') return `/api/icon?sym=${encodeURIComponent(m.base.replace(/[^A-Z0-9]/gi, ''))}&kind=context`;
  if (m.kind === 'tradfi') {
    const c = COMMOD[m.base];
    return c ? `/api/icon?sym=${c}&kind=tradfi` : `/api/icon?sym=${encodeURIComponent(m.base)}&kind=equity`;
  }
  return `/api/icon?sym=${encodeURIComponent(m.base)}&kind=crypto`;
}

/** Nombre visible: BTCUSDT.P, GOLDUSDT.P (alias LBANK), DXY, BTC.D, EURUSD, AAPL, OKX: BTCUSDT.P… */
export const displayName = (m) => m.display ?? (m.kind === 'context' ? m.symbol : m.alias ? `${m.alias}USDT.P` : `${m.symbol}.P`);
