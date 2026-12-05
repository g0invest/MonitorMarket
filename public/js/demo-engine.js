// Motor de la cuenta demo (como un futuro perpetuo USDT-M): modo una posición por símbolo, margen aislado,
// apalancamiento, comisión taker, liquidación, órdenes de mercado y límite, TP / SL e historial.
// Módulo puro: lo usa el servidor (cuenta en vivo) y el navegador (cuenta de la repetición de velas).

export const MAX_HISTORY = 2000;

export function newAccount(initial = 100) {
  return { initial, balance: initial, positions: [], orders: [], history: [], feeRate: 0.0005, mmr: 0.004, seq: 0, created: Date.now() };
}

const nid = (st, p) => `${p}${++st.seq}`;
const r8 = (x) => Math.round(x * 1e8) / 1e8;

export function liqPrice(side, entry, lev, mmr) {
  return side === 'long' ? entry * (1 - 1 / lev + mmr) : entry * (1 + 1 / lev - mmr);
}
export function upnl(p, mark) { return (p.side === 'long' ? mark - p.entry : p.entry - mark) * p.qty; }

/** Margen bloqueado (posiciones + órdenes límite pendientes). */
export function locked(st) {
  return st.positions.reduce((s, p) => s + p.margin, 0) + st.orders.reduce((s, o) => s + o.margin, 0);
}
export function summary(st, priceOf) {
  const u = st.positions.reduce((s, p) => { const m = priceOf(p.symbol); return s + (Number.isFinite(m) ? upnl(p, m) : 0); }, 0);
  return { balance: st.balance, equity: st.balance + u, upnl: u, available: st.balance - locked(st), locked: locked(st) };
}

/**
 * Coloca una orden. o = {symbol, side:'buy'|'sell', type:'market'|'limit', price?, margin (USDT), leverage, tp?, sl?}
 * mark = precio actual del símbolo.
 */
export function placeOrder(st, o, mark, now = Date.now()) {
  const lev = Math.max(1, Math.min(125, Math.round(o.leverage || 1)));
  const margin = Number(o.margin);
  if (!(margin > 0)) return { error: 'Indica el margen (USDT)' };
  if (!Number.isFinite(mark)) return { error: 'Sin precio para el símbolo' };
  const price = o.type === 'limit' ? Number(o.price) : mark;
  if (!(price > 0)) return { error: 'Precio inválido' };
  const qty = (margin * lev) / price;
  const fee = qty * price * st.feeRate;
  const opposite = st.positions.find((p) => p.symbol === o.symbol && p.side !== (o.side === 'buy' ? 'long' : 'short'));
  // si reduce una posición contraria, el margen necesario es menor; se valida al ejecutarse
  if (!opposite && margin + fee > st.balance - locked(st) + 1e-9) return { error: 'Saldo disponible insuficiente' };
  const tp = Number(o.tp) || null, sl = Number(o.sl) || null;
  if (o.type === 'limit') {
    st.orders.push({ id: nid(st, 'o'), symbol: o.symbol, side: o.side, price, qty: r8(qty), leverage: lev, margin, tp, sl, created: now });
    return { ok: true, order: st.orders.at(-1) };
  }
  return execute(st, { symbol: o.symbol, side: o.side, qty, price, leverage: lev, tp, sl }, now, 'market');
}

/** Ejecuta una compra/venta a `price` (mercado o límite llenado). */
function execute(st, { symbol, side, qty, price, leverage, tp, sl }, now, how) {
  const dir = side === 'buy' ? 'long' : 'short';
  const events = [];
  // 1) reduce / cierra la posición contraria (modo una posición)
  const opp = st.positions.find((p) => p.symbol === symbol && p.side !== dir);
  if (opp) {
    const closeQty = Math.min(opp.qty, qty);
    events.push(closePart(st, opp, closeQty / opp.qty, price, now, how === 'market' ? 'Orden contraria' : 'Límite contrario'));
    qty -= closeQty;
    if (qty <= 1e-12) return { ok: true, events };
  }
  const margin = (qty * price) / leverage;
  const fee = qty * price * st.feeRate;
  if (margin + fee > st.balance - locked(st) + 1e-9) return { error: 'Saldo disponible insuficiente', events };
  st.balance = r8(st.balance - fee);
  const same = st.positions.find((p) => p.symbol === symbol && p.side === dir);
  if (same) {
    const nq = same.qty + qty;
    same.entry = (same.entry * same.qty + price * qty) / nq;
    same.qty = r8(nq);
    same.margin = r8(same.margin + margin);
    same.leverage = Math.round((same.entry * same.qty) / same.margin);
    same.fees = r8(same.fees + fee);
    same.liq = liqPrice(dir, same.entry, same.leverage, st.mmr);
    if (tp) same.tp = tp;
    if (sl) same.sl = sl;
  } else {
    st.positions.push({ id: nid(st, 'p'), symbol, side: dir, qty: r8(qty), entry: price, leverage, margin: r8(margin), fees: r8(fee), tp, sl, liq: liqPrice(dir, price, leverage, st.mmr), openTime: now });
  }
  events.push({ type: 'open', symbol, side: dir, price, qty });
  return { ok: true, events };
}

/** Cierra una fracción (0–1] de la posición a `price`. */
export function closePart(st, p, fraction, price, now = Date.now(), reason = 'Manual') {
  fraction = Math.max(0, Math.min(1, fraction));
  const qty = p.qty * fraction;
  const gross = (p.side === 'long' ? price - p.entry : p.entry - price) * qty;
  const feeClose = qty * price * st.feeRate;
  const feeOpen = p.fees * fraction;
  const margin = p.margin * fraction;
  st.balance = r8(st.balance + gross - feeClose);
  const pnl = gross - feeOpen - feeClose;
  const rec = {
    id: nid(st, 'h'), symbol: p.symbol, side: p.side, qty: r8(qty), entry: p.entry, exit: price, leverage: p.leverage, margin: r8(margin),
    pnl: r8(pnl), roe: (pnl / margin) * 100, pricePct: ((price / p.entry - 1) * 100) * (p.side === 'long' ? 1 : -1),
    fees: r8(feeOpen + feeClose), openTime: p.openTime, closeTime: now, reason,
  };
  st.history.unshift(rec);
  if (st.history.length > MAX_HISTORY) st.history.length = MAX_HISTORY;
  if (fraction >= 0.999999) st.positions.splice(st.positions.indexOf(p), 1);
  else { p.qty = r8(p.qty - qty); p.margin = r8(p.margin - margin); p.fees = r8(p.fees - feeOpen); }
  if (st.balance < 0) st.balance = 0;
  return { type: 'close', ...rec };
}

export function closePosition(st, id, price, fraction = 1, now = Date.now()) {
  const p = st.positions.find((x) => x.id === id);
  if (!p) return { error: 'La posición ya no existe' };
  if (!Number.isFinite(price)) return { error: 'Sin precio' };
  return { ok: true, events: [closePart(st, p, fraction, price, now, 'Manual')] };
}
export function cancelOrder(st, id) {
  const k = st.orders.findIndex((o) => o.id === id);
  if (k < 0) return { error: 'La orden ya no existe' };
  st.orders.splice(k, 1);
  return { ok: true };
}
export function setTpSl(st, id, tp, sl) {
  const p = st.positions.find((x) => x.id === id);
  if (!p) return { error: 'La posición ya no existe' };
  p.tp = Number(tp) || null;
  p.sl = Number(sl) || null;
  return { ok: true };
}
/** Mover una orden límite (arrastrándola en el gráfico) o cambiar sus TP/SL. El margen se mantiene. */
export function amendOrder(st, id, { price, tp, sl } = {}) {
  const o = st.orders.find((x) => x.id === id);
  if (!o) return { error: 'La orden ya no existe' };
  if (price !== undefined) {
    const p = Number(price);
    if (!(p > 0)) return { error: 'Precio inválido' };
    o.price = p;
    o.qty = r8((o.margin * o.leverage) / p);
  }
  if (tp !== undefined) o.tp = Number(tp) || null;
  if (sl !== undefined) o.sl = Number(sl) || null;
  return { ok: true };
}
export function reset(st, initial = st.initial) {
  const h = st.history;
  Object.assign(st, newAccount(initial), { history: h });
  return st;
}
export function clearHistory(st) { st.history = []; return st; }

/**
 * Nuevo precio de un símbolo. hi/lo = rango recorrido desde el último tick (en la repetición: la vela).
 * Devuelve los eventos ocurridos (llenados, TP, SL, liquidaciones).
 */
export function onPrice(st, symbol, price, now = Date.now(), hi = price, lo = price) {
  const events = [];
  // órdenes límite
  for (const o of [...st.orders]) {
    if (o.symbol !== symbol) continue;
    const hit = o.side === 'buy' ? lo <= o.price : hi >= o.price;
    if (!hit) continue;
    st.orders.splice(st.orders.indexOf(o), 1);
    const r = execute(st, { symbol, side: o.side, qty: o.qty, price: o.price, leverage: o.leverage, tp: o.tp, sl: o.sl }, now, 'limit');
    events.push(...(r.events ?? []), ...(r.error ? [{ type: 'reject', symbol, reason: r.error }] : []));
  }
  // posiciones: liquidación, SL, TP (en ese orden: lo más conservador)
  for (const p of [...st.positions]) {
    if (p.symbol !== symbol) continue;
    const long = p.side === 'long';
    if (long ? lo <= p.liq : hi >= p.liq) { events.push(closePart(st, p, 1, p.liq, now, 'Liquidación')); continue; }
    if (p.sl && (long ? lo <= p.sl : hi >= p.sl)) { events.push(closePart(st, p, 1, p.sl, now, 'Stop loss')); continue; }
    if (p.tp && (long ? hi >= p.tp : lo <= p.tp)) { events.push(closePart(st, p, 1, p.tp, now, 'Take profit')); continue; }
  }
  return events;
}

/**
 * Proyección de cerrar en `price` una posición (o una orden aún no abierta): bruto, neto de comisiones
 * (apertura + cierre, como al cerrar de verdad), % sobre el margen y % de precio.
 */
export function projection(st, side, entry, qty, margin, price) {
  const dir = side === 'long' || side === 'buy' ? 1 : -1;
  const gross = (price - entry) * qty * dir;
  const fees = (entry + price) * qty * st.feeRate;
  return { gross, net: gross - fees, fees, roe: (gross / margin) * 100, pricePct: ((price / entry - 1) * 100) * dir };
}
