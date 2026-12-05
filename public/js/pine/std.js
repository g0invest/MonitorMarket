// Indicadores técnicos estándar de MonitorMarket, escritos en Pine Script (código propio).
// Corren en el motor de Pine igual que cualquier script importado.
export const STD = [
  {
    id: 'sma', cat: 'Tendencia', desc: 'Media móvil simple',
    src: `//@version=5
indicator("Media móvil simple", "SMA", overlay=true)
len = input.int(20, "Longitud", minval=1)
src = input.source(close, "Fuente")
off = input.int(0, "Desplazamiento", minval=-500, maxval=500)
plot(ta.sma(src, len), "SMA", color=#2962FF, offset=off)`,
  },
  {
    id: 'ema', cat: 'Tendencia', desc: 'Media móvil exponencial',
    src: `//@version=5
indicator("Media móvil exponencial", "EMA", overlay=true)
len = input.int(20, "Longitud", minval=1)
src = input.source(close, "Fuente")
off = input.int(0, "Desplazamiento", minval=-500, maxval=500)
plot(ta.ema(src, len), "EMA", color=#FF9800, offset=off)`,
  },
  {
    id: 'ma', cat: 'Tendencia', desc: 'Media móvil a elegir: SMA, EMA, RMA, WMA, VWMA o HMA',
    src: `//@version=5
indicator("Media móvil (tipo a elegir)", "MA", overlay=true)
tipo = input.string("EMA", "Tipo", options=["SMA", "EMA", "RMA", "WMA", "VWMA", "HMA"])
len = input.int(50, "Longitud", minval=1)
src = input.source(close, "Fuente")
col = input.color(#AB47BC, "Color")
ma = switch tipo
    "SMA" => ta.sma(src, len)
    "EMA" => ta.ema(src, len)
    "RMA" => ta.rma(src, len)
    "WMA" => ta.wma(src, len)
    "VWMA" => ta.vwma(src, len)
    => ta.hma(src, len)
plot(ma, "MA", color=col, linewidth=2)`,
  },
  {
    id: 'macross', cat: 'Tendencia', desc: 'Dos medias y sus cruces (alertas de cruce)',
    src: `//@version=5
indicator("Cruce de medias", "Cruce MA", overlay=true)
fastLen = input.int(9, "Media rápida", minval=1)
slowLen = input.int(21, "Media lenta", minval=1)
useEma = input.bool(true, "Usar EMA (si no, SMA)")
fast = useEma ? ta.ema(close, fastLen) : ta.sma(close, fastLen)
slow = useEma ? ta.ema(close, slowLen) : ta.sma(close, slowLen)
p1 = plot(fast, "Rápida", color=#26A69A)
p2 = plot(slow, "Lenta", color=#EF5350)
fill(p1, p2, color=fast > slow ? color.new(#26A69A, 85) : color.new(#EF5350, 85))
up = ta.crossover(fast, slow)
dn = ta.crossunder(fast, slow)
plotshape(up, "Cruce alcista", shape.triangleup, location.belowbar, #26A69A, size=size.tiny)
plotshape(dn, "Cruce bajista", shape.triangledown, location.abovebar, #EF5350, size=size.tiny)
alertcondition(up, "Cruce alcista", "La media rápida cruza por encima de la lenta")
alertcondition(dn, "Cruce bajista", "La media rápida cruza por debajo de la lenta")`,
  },
  {
    id: 'bb', cat: 'Volatilidad', desc: 'Bandas de Bollinger',
    src: `//@version=5
indicator("Bandas de Bollinger", "BB", overlay=true)
len = input.int(20, "Longitud", minval=1)
src = input.source(close, "Fuente")
mult = input.float(2.0, "Desviaciones", minval=0.001, step=0.1)
[mid, up, lo] = ta.bb(src, len, mult)
plot(mid, "Base", color=#FF6D00)
p1 = plot(up, "Superior", color=#2962FF)
p2 = plot(lo, "Inferior", color=#2962FF)
fill(p1, p2, color=color.rgb(33, 150, 243, 92), title="Fondo")`,
  },
  {
    id: 'kc', cat: 'Volatilidad', desc: 'Canales de Keltner',
    src: `//@version=5
indicator("Canales de Keltner", "KC", overlay=true)
len = input.int(20, "Longitud", minval=1)
mult = input.float(2.0, "Multiplicador", step=0.1)
[mid, up, lo] = ta.kc(close, len, mult)
plot(mid, "Base", color=#2962FF)
p1 = plot(up, "Superior", color=#2962FF)
p2 = plot(lo, "Inferior", color=#2962FF)
fill(p1, p2, color=color.rgb(33, 150, 243, 92))`,
  },
  {
    id: 'donchian', cat: 'Volatilidad', desc: 'Canal de Donchian',
    src: `//@version=5
indicator("Canal de Donchian", "DC", overlay=true)
len = input.int(20, "Longitud", minval=1)
hi = ta.highest(len)
lo = ta.lowest(len)
p1 = plot(hi, "Superior", color=#2962FF)
p2 = plot(lo, "Inferior", color=#2962FF)
plot(math.avg(hi, lo), "Base", color=#FF6D00)
fill(p1, p2, color=color.rgb(33, 150, 243, 95))`,
  },
  {
    id: 'vwap', cat: 'Volumen', desc: 'Precio medio ponderado por volumen (reinicio diario) con bandas',
    src: `//@version=5
indicator("VWAP", "VWAP", overlay=true)
src = input.source(hlc3, "Fuente")
showBands = input.bool(true, "Mostrar bandas")
mult = input.float(1.0, "Multiplicador de bandas", step=0.5)
newDay = timeframe.change("D")
[vw, up, lo] = ta.vwap(src, newDay, mult)
plot(vw, "VWAP", color=#2962FF, linewidth=2)
p1 = plot(showBands ? up : na, "Banda superior", color=#4CAF50)
p2 = plot(showBands ? lo : na, "Banda inferior", color=#4CAF50)
fill(p1, p2, color=color.rgb(76, 175, 80, 93))`,
  },
  {
    id: 'supertrend', cat: 'Tendencia', desc: 'Supertrend (ATR)',
    src: `//@version=5
indicator("Supertrend", "Supertrend", overlay=true)
atrLen = input.int(10, "Periodo ATR", minval=1)
factor = input.float(3.0, "Factor", step=0.1)
[st, dir] = ta.supertrend(factor, atrLen)
plot(dir < 0 ? st : na, "Alcista", color=#26A69A, style=plot.style_linebr, linewidth=2)
plot(dir > 0 ? st : na, "Bajista", color=#EF5350, style=plot.style_linebr, linewidth=2)
alertcondition(ta.change(dir) < 0, "Cambio alcista", "Supertrend gira alcista")
alertcondition(ta.change(dir) > 0, "Cambio bajista", "Supertrend gira bajista")`,
  },
  {
    id: 'sar', cat: 'Tendencia', desc: 'SAR parabólico',
    src: `//@version=5
indicator("SAR parabólico", "SAR", overlay=true)
start = input.float(0.02, "Inicio", step=0.01)
inc = input.float(0.02, "Incremento", step=0.01)
mx = input.float(0.2, "Máximo", step=0.01)
s = ta.sar(start, inc, mx)
plot(s, "SAR", style=plot.style_cross, color=s < close ? #26A69A : #EF5350)`,
  },
  {
    id: 'ichimoku', cat: 'Tendencia', desc: 'Nube de Ichimoku',
    src: `//@version=5
indicator("Ichimoku", "Ichimoku", overlay=true)
convLen = input.int(9, "Tenkan (conversión)", minval=1)
baseLen = input.int(26, "Kijun (base)", minval=1)
spanBLen = input.int(52, "Senkou B", minval=1)
disp = input.int(26, "Desplazamiento", minval=1)
donch(len) => math.avg(ta.lowest(len), ta.highest(len))
conv = donch(convLen)
base = donch(baseLen)
spanA = math.avg(conv, base)
spanB = donch(spanBLen)
plot(conv, "Tenkan", color=#2962FF)
plot(base, "Kijun", color=#B71C1C)
plot(close, "Chikou", offset=-disp + 1, color=#43A047)
p1 = plot(spanA, "Senkou A", offset=disp - 1, color=#A5D6A7)
p2 = plot(spanB, "Senkou B", offset=disp - 1, color=#EF9A9A)
fill(p1, p2, color=spanA > spanB ? color.rgb(67, 160, 71, 90) : color.rgb(244, 67, 54, 90))`,
  },
  {
    id: 'pivots', cat: 'Estructura', desc: 'Máximos y mínimos pivote con etiquetas',
    src: `//@version=5
indicator("Pivotes máximos / mínimos", "Pivotes", overlay=true, max_labels_count=300)
left = input.int(10, "Velas a la izquierda", minval=1)
right = input.int(10, "Velas a la derecha", minval=1)
ph = ta.pivothigh(left, right)
pl = ta.pivotlow(left, right)
if not na(ph)
    label.new(bar_index - right, ph, str.tostring(ph, format.mintick), style=label.style_label_down, color=color.new(#EF5350, 20), textcolor=color.white, size=size.small)
if not na(pl)
    label.new(bar_index - right, pl, str.tostring(pl, format.mintick), style=label.style_label_up, color=color.new(#26A69A, 20), textcolor=color.white, size=size.small)`,
  },
  {
    id: 'rsi', cat: 'Osciladores', desc: 'Índice de fuerza relativa con su media',
    src: `//@version=5
indicator("Índice de fuerza relativa", "RSI", overlay=false, precision=2)
len = input.int(14, "Longitud", minval=1)
src = input.source(close, "Fuente")
maLen = input.int(14, "Longitud de la media", minval=1)
showMa = input.bool(true, "Mostrar media")
r = ta.rsi(src, len)
plot(r, "RSI", color=#7E57C2)
plot(showMa ? ta.sma(r, maLen) : na, "Media", color=#FDD835)
h1 = hline(70, "Sobrecompra", color=#787B86)
hline(50, "Media", color=color.new(#787B86, 50), linestyle=hline.style_dotted)
h2 = hline(30, "Sobreventa", color=#787B86)
fill(h1, h2, color=color.rgb(126, 87, 194, 90))
alertcondition(ta.crossover(r, 70), "RSI entra en sobrecompra", "RSI cruza 70 hacia arriba")
alertcondition(ta.crossunder(r, 30), "RSI entra en sobreventa", "RSI cruza 30 hacia abajo")`,
  },
  {
    id: 'macd', cat: 'Osciladores', desc: 'MACD con histograma',
    src: `//@version=5
indicator("MACD", "MACD", overlay=false)
fast = input.int(12, "Rápida", minval=1)
slow = input.int(26, "Lenta", minval=1)
sig = input.int(9, "Señal", minval=1)
src = input.source(close, "Fuente")
[m, s, h] = ta.macd(src, fast, slow, sig)
plot(h, "Histograma", style=plot.style_columns, color=h >= 0 ? (h > h[1] ? #26A69A : #B2DFDB) : (h < h[1] ? #FF5252 : #FFCDD2))
plot(m, "MACD", color=#2962FF)
plot(s, "Señal", color=#FF6D00)
hline(0, "Cero", color=color.new(#787B86, 50))
alertcondition(ta.crossover(m, s), "Cruce alcista", "MACD cruza la señal hacia arriba")
alertcondition(ta.crossunder(m, s), "Cruce bajista", "MACD cruza la señal hacia abajo")`,
  },
  {
    id: 'stoch', cat: 'Osciladores', desc: 'Estocástico %K / %D',
    src: `//@version=5
indicator("Estocástico", "Stoch", overlay=false)
kLen = input.int(14, "%K", minval=1)
kSm = input.int(1, "Suavizado %K", minval=1)
dSm = input.int(3, "%D", minval=1)
k = ta.sma(ta.stoch(close, high, low, kLen), kSm)
d = ta.sma(k, dSm)
plot(k, "%K", color=#2962FF)
plot(d, "%D", color=#FF6D00)
h1 = hline(80, "Superior", color=#787B86)
h2 = hline(20, "Inferior", color=#787B86)
fill(h1, h2, color=color.rgb(33, 150, 243, 90))`,
  },
  {
    id: 'stochrsi', cat: 'Osciladores', desc: 'RSI estocástico',
    src: `//@version=5
indicator("RSI estocástico", "Stoch RSI", overlay=false)
kSm = input.int(3, "K", minval=1)
dSm = input.int(3, "D", minval=1)
rsiLen = input.int(14, "Longitud RSI", minval=1)
stLen = input.int(14, "Longitud estocástico", minval=1)
src = input.source(close, "Fuente")
r = ta.rsi(src, rsiLen)
k = ta.sma(ta.stoch(r, r, r, stLen), kSm)
d = ta.sma(k, dSm)
plot(k, "K", color=#2962FF)
plot(d, "D", color=#FF6D00)
h1 = hline(80, "Superior", color=#787B86)
h2 = hline(20, "Inferior", color=#787B86)
fill(h1, h2, color=color.rgb(33, 150, 243, 90))`,
  },
  {
    id: 'cci', cat: 'Osciladores', desc: 'Índice de canal de materias primas',
    src: `//@version=5
indicator("CCI", "CCI", overlay=false)
len = input.int(20, "Longitud", minval=1)
src = input.source(hlc3, "Fuente")
plot(ta.cci(src, len), "CCI", color=#2962FF)
h1 = hline(100, "Superior", color=#787B86)
hline(0, "Cero", color=color.new(#787B86, 50), linestyle=hline.style_dotted)
h2 = hline(-100, "Inferior", color=#787B86)
fill(h1, h2, color=color.rgb(33, 150, 243, 90))`,
  },
  {
    id: 'wpr', cat: 'Osciladores', desc: 'Williams %R',
    src: `//@version=5
indicator("Williams %R", "%R", overlay=false)
len = input.int(14, "Longitud", minval=1)
plot(ta.wpr(len), "%R", color=#7E57C2)
h1 = hline(-20, "Superior", color=#787B86)
h2 = hline(-80, "Inferior", color=#787B86)
fill(h1, h2, color=color.rgb(126, 87, 194, 90))`,
  },
  {
    id: 'mom', cat: 'Osciladores', desc: 'Momentum y tasa de cambio (ROC)',
    src: `//@version=5
indicator("Momentum / ROC", "MOM", overlay=false)
len = input.int(10, "Longitud", minval=1)
modo = input.string("Momentum", "Cálculo", options=["Momentum", "ROC %"])
v = modo == "Momentum" ? ta.mom(close, len) : ta.roc(close, len)
plot(v, modo, color=#2962FF)
hline(0, "Cero", color=color.new(#787B86, 50))`,
  },
  {
    id: 'atr', cat: 'Volatilidad', desc: 'Rango verdadero medio',
    src: `//@version=5
indicator("Rango verdadero medio", "ATR", overlay=false)
len = input.int(14, "Longitud", minval=1)
tipo = input.string("RMA", "Suavizado", options=["RMA", "SMA", "EMA", "WMA"])
tr = ta.tr(true)
v = switch tipo
    "SMA" => ta.sma(tr, len)
    "EMA" => ta.ema(tr, len)
    "WMA" => ta.wma(tr, len)
    => ta.rma(tr, len)
plot(v, "ATR", color=#B71C1C)`,
  },
  {
    id: 'dmi', cat: 'Tendencia', desc: 'ADX con +DI / -DI',
    src: `//@version=5
indicator("ADX / DMI", "DMI", overlay=false)
len = input.int(14, "Longitud DI", minval=1)
sm = input.int(14, "Suavizado ADX", minval=1)
th = input.int(25, "Umbral de tendencia", minval=1)
[pdi, mdi, adx] = ta.dmi(len, sm)
plot(adx, "ADX", color=#F50057, linewidth=2)
plot(pdi, "+DI", color=#26A69A)
plot(mdi, "-DI", color=#EF5350)
hline(th, "Umbral", color=color.new(#787B86, 30), linestyle=hline.style_dotted)`,
  },
  {
    id: 'obv', cat: 'Volumen', desc: 'Volumen en balance',
    src: `//@version=5
indicator("Volumen en balance", "OBV", overlay=false, format=format.volume)
maLen = input.int(20, "Media", minval=1)
o = ta.obv
plot(o, "OBV", color=#2962FF)
plot(ta.ema(o, maLen), "Media", color=#FF9800)`,
  },
  {
    id: 'mfi', cat: 'Volumen', desc: 'Índice de flujo de dinero',
    src: `//@version=5
indicator("Índice de flujo de dinero", "MFI", overlay=false)
len = input.int(14, "Longitud", minval=1)
plot(ta.mfi(hlc3, len), "MFI", color=#7E57C2)
h1 = hline(80, "Sobrecompra", color=#787B86)
h2 = hline(20, "Sobreventa", color=#787B86)
fill(h1, h2, color=color.rgb(126, 87, 194, 90))`,
  },
  {
    id: 'cvd', cat: 'Volumen', desc: 'Delta acumulado de volumen por vela (aproximación por cuerpo de vela)',
    src: `//@version=5
indicator("Delta de volumen acumulado", "CVD", overlay=false, format=format.volume)
reset = input.string("Diario", "Reinicio", options=["Nunca", "Diario", "Semanal"])
d = close > open ? volume : close < open ? -volume : 0.0
newP = reset == "Diario" ? timeframe.change("D") : reset == "Semanal" ? timeframe.change("W") : false
var float cvd = 0.0
cvd := newP ? d : cvd + d
plot(cvd, "CVD", style=plot.style_columns, color=cvd >= 0 ? color.new(#26A69A, 30) : color.new(#EF5350, 30))
hline(0, "Cero", color=color.new(#787B86, 50))`,
  },
  {
    id: 'sessions', cat: 'Estructura', desc: 'Fondo de sesiones Asia / Londres / Nueva York',
    src: `//@version=5
indicator("Sesiones", "Sesiones", overlay=true)
tz = input.string("America/New_York", "Zona horaria", options=["America/New_York", "Europe/London", "UTC"])
asia = input.session("1900-0300", "Asia")
lon = input.session("0300-0800", "Londres")
ny = input.session("0800-1600", "Nueva York")
cA = input.color(color.new(#FDD835, 92), "Color Asia")
cL = input.color(color.new(#2962FF, 92), "Color Londres")
cN = input.color(color.new(#26A69A, 92), "Color Nueva York")
bgcolor(not na(time(timeframe.period, asia, tz)) ? cA : na)
bgcolor(not na(time(timeframe.period, lon, tz)) ? cL : na)
bgcolor(not na(time(timeframe.period, ny, tz)) ? cN : na)`,
  },
  {
    id: 'prevhl', cat: 'Estructura', desc: 'Máximo y mínimo del día / semana anterior',
    src: `//@version=5
indicator("Máx / mín anteriores", "PDH/PDL", overlay=true)
showD = input.bool(true, "Día anterior")
showW = input.bool(true, "Semana anterior")
[pdh, pdl] = request.security(syminfo.tickerid, "D", [high[1], low[1]], lookahead=barmerge.lookahead_on)
[pwh, pwl] = request.security(syminfo.tickerid, "W", [high[1], low[1]], lookahead=barmerge.lookahead_on)
plot(showD ? pdh : na, "PDH", color=#26A69A, style=plot.style_stepline)
plot(showD ? pdl : na, "PDL", color=#EF5350, style=plot.style_stepline)
plot(showW ? pwh : na, "PWH", color=#26A69A, linewidth=2, style=plot.style_stepline)
plot(showW ? pwl : na, "PWL", color=#EF5350, linewidth=2, style=plot.style_stepline)`,
  },
];
