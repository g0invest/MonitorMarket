// Agenda económica — lógica pura, portada 1:1 de la app del móvil (CryptoMonitor, domain/Agenda.kt).
// Qué datos vigilar, su resultado oficial y cómo lo ha leído el mercado.
// "Duro" (hawkish) = empuja a la Fed a mantener o subir tipos → dólar y rentabilidades arriba; bolsa, oro y cripto abajo.

const MIN = 60_000;

export const Impact = { HIGH: 0, MEDIUM: 1, LOW: 2 };
export const IMPACT_NAMES = ['HIGH', 'MEDIUM', 'LOW'];

export const FAMILIES = {
  CPI: { title: 'IPC EE. UU. (inflación)', about: 'La inflación al consumo. Es el dato que más mueve a la Fed: más inflación = tipos altos durante más tiempo.', isData: true },
  PPI: { title: 'Precios de producción (PPI)', about: 'La inflación en fábricas y mayoristas; suele adelantar al IPC.', isData: true },
  JOBS: { title: 'Empleo EE. UU. (NFP y paro)', about: 'Empleo creado, paro y salarios. Empleo fuerte = economía caliente = la Fed sin prisa por bajar tipos.', isData: true },
  FOMC: { title: 'Decisión de tipos de la Fed (FOMC)', about: 'La Fed decide los tipos (14:00 de Nueva York) y 30 min después habla Powell: su tono suele mover más que la propia decisión.', isData: true, windowMin: 60 },
  PCE: { title: 'PCE (la inflación que vigila la Fed)', about: 'El indicador de inflación preferido por la Fed.', isData: true },
  GDP: { title: 'PIB EE. UU.', about: 'Crecimiento de la economía (trimestral, anualizado).', isData: true },
  RETAIL: { title: 'Ventas minoristas', about: 'El gasto de los consumidores, dos tercios de la economía de EE. UU.', isData: true },
  CLAIMS: { title: 'Peticiones de paro (semanal)', about: 'Nuevas peticiones de subsidio de paro: el termómetro semanal del empleo. Más peticiones = el empleo se enfría.', isData: true },
  JOLTS: { title: 'Ofertas de empleo (JOLTS)', about: 'Vacantes de empleo: muchas = mercado laboral caliente.', isData: true },
  ISM: { title: 'ISM (actividad empresarial)', about: 'Encuesta a empresas: por encima de 50 la actividad crece, por debajo se contrae.', isData: true },
  ADP: { title: 'Empleo privado (ADP)', about: 'Avance del empleo privado, dos días antes del dato oficial (NFP).', isData: true },
  SENTIMENT: { title: 'Confianza del consumidor (U. Michigan)', about: 'El ánimo del consumidor y sus expectativas de inflación.', isData: true },
  CRUDE: { title: 'Inventarios de crudo (EIA)', about: 'Barriles almacenados en EE. UU. cada semana. Si suben más de lo previsto sobra crudo: presión bajista para el petróleo.', isData: true, oil: true },
  OPEC: { title: 'Reunión de la OPEP', about: 'Decisiones de producción del cártel: recortes = petróleo arriba; más producción = abajo.', isData: false, oil: true },
  POWELL: { title: 'Habla Powell (presidente de la Fed)', about: 'Sus palabras sobre tipos e inflación pueden mover dólar, bonos y bolsa.', isData: false, windowMin: 60 },
  MINUTES: { title: 'Actas de la Fed', about: 'El detalle de la última reunión: pistas sobre los próximos movimientos de tipos.', isData: false },
  OTHER: { title: '', about: 'Evento de alto impacto en EE. UU.', isData: false },
};
export const windowOf = (f) => FAMILIES[f]?.windowMin ?? 30;

/** Cifra concreta que se publica y de dónde sacar su resultado oficial. */
export const INDICATORS = [
  { id: 'CPI_MM', ff: ['CPI m/m'], family: 'CPI', label: 'IPC mensual', source: 'BLS', series: 'CUSR0000SA0', calc: 'MOM_PCT', fredFallback: 'CPIAUCSL' },
  { id: 'CORE_CPI_MM', ff: ['Core CPI m/m'], family: 'CPI', label: 'IPC subyacente mensual', source: 'BLS', series: 'CUSR0000SA0L1E', calc: 'MOM_PCT', weight: 2, fredFallback: 'CPILFESL' },
  { id: 'CPI_YY', ff: ['CPI y/y'], family: 'CPI', label: 'IPC anual', source: 'BLS', series: 'CUUR0000SA0', calc: 'YOY_PCT', fredFallback: 'CPIAUCNS' },
  { id: 'CORE_CPI_YY', ff: ['Core CPI y/y'], family: 'CPI', label: 'IPC subyacente anual', source: 'BLS', series: 'CUUR0000SA0L1E', calc: 'YOY_PCT', fredFallback: 'CPILFENS' },
  { id: 'PPI_MM', ff: ['PPI m/m'], family: 'PPI', label: 'PPI mensual', source: 'BLS', series: 'WPSFD4', calc: 'MOM_PCT', fredFallback: 'PPIFIS' },
  { id: 'CORE_PPI_MM', ff: ['Core PPI m/m'], family: 'PPI', label: 'PPI subyacente mensual', source: 'BLS', series: 'WPSFD49104', calc: 'MOM_PCT', weight: 2, fredFallback: 'PPIFES' },
  { id: 'NFP', ff: ['Non-Farm Employment Change'], family: 'JOBS', label: 'Empleo creado (NFP)', source: 'BLS', series: 'CES0000000001', calc: 'DIFF', weight: 2, fredFallback: 'PAYEMS' },
  { id: 'UNEMPLOYMENT', ff: ['Unemployment Rate'], family: 'JOBS', label: 'Tasa de paro', source: 'BLS', series: 'LNS14000000', calc: 'LEVEL', inverse: true, fredFallback: 'UNRATE' },
  { id: 'EARNINGS', ff: ['Average Hourly Earnings m/m'], family: 'JOBS', label: 'Salario por hora mensual', source: 'BLS', series: 'CES0500000003', calc: 'MOM_PCT', fredFallback: 'CES0500000003' },
  { id: 'CORE_PCE', ff: ['Core PCE Price Index m/m'], family: 'PCE', label: 'PCE subyacente mensual', source: 'FRED', series: 'PCEPILFE', calc: 'MOM_PCT', weight: 2 },
  { id: 'PCE_MM', ff: ['PCE Price Index m/m'], family: 'PCE', label: 'PCE mensual', source: 'FRED', series: 'PCEPI', calc: 'MOM_PCT' },
  { id: 'GDP_QQ', ff: ['Advance GDP q/q', 'Prelim GDP q/q', 'Final GDP q/q'], family: 'GDP', label: 'PIB trimestral (anualizado)', source: 'FRED', series: 'A191RL1Q225SBEA', calc: 'LEVEL', weight: 2 },
  { id: 'RETAIL_MM', ff: ['Retail Sales m/m'], family: 'RETAIL', label: 'Ventas minoristas mensual', source: 'FRED', series: 'RSAFS', calc: 'MOM_PCT' },
  { id: 'CORE_RETAIL_MM', ff: ['Core Retail Sales m/m'], family: 'RETAIL', label: 'Ventas sin automóviles mensual', source: 'FRED', series: 'RSFSXMV', calc: 'MOM_PCT', weight: 2 },
  { id: 'CLAIMS_W', ff: ['Unemployment Claims'], family: 'CLAIMS', label: 'Peticiones de paro', source: 'FRED', series: 'ICSA', calc: 'LEVEL', scale: 0.001, inverse: true },
  { id: 'JOLTS_OPENINGS', ff: ['JOLTS Job Openings'], family: 'JOLTS', label: 'Ofertas de empleo', source: 'FRED', series: 'JTSJOL', calc: 'LEVEL', scale: 0.001 },
  { id: 'CRUDE_INV', ff: ['Crude Oil Inventories'], family: 'CRUDE', label: 'Cambio de inventarios', source: 'EIA', series: 'WCESTUS1', calc: 'DIFF', scale: 0.001, inverse: true },
  { id: 'FED_RATE', ff: ['Federal Funds Rate'], family: 'FOMC', label: 'Tipo de la Fed (techo del rango)', source: 'FED', series: null, calc: 'LEVEL', weight: 2 },
].map((x) => ({ scale: 1, inverse: false, weight: 1, fredFallback: null, ...x }));

export const indicatorFor = (title) => INDICATORS.find((i) => i.ff.includes(String(title).trim())) ?? null;

/** Cifra del calendario ("0.3%", "194K", "-1.2M"): valor, unidad y decimales. */
export function parseFigure(s) {
  const t = String(s ?? '').trim().replace(/^[<>]+/, '');
  if (!t) return null;
  const m = /^([+-]?\d+(?:\.(\d+))?)\s*([%KMBT]?)$/.exec(t);
  return m ? { value: Number(m[1]), suffix: m[3], decimals: (m[2] ?? '').length } : null;
}
export const formatFigure = (f, v) => v.toFixed(f.decimals) + f.suffix;

// ---------- Clasificación ----------
export function family(title) {
  const ind = indicatorFor(title);
  if (ind) return ind.family;
  const t = String(title).toLowerCase();
  if (t.includes('fomc meeting minutes')) return 'MINUTES';
  if (t.includes('fomc member')) return 'OTHER';
  if (t.includes('federal funds rate') || t.includes('fomc statement') || t.includes('fomc press conference') || t.includes('fomc economic projections')) return 'FOMC';
  if (t.includes('powell')) return 'POWELL';
  if (t.includes('ppi')) return 'PPI';
  if (t.includes('cpi')) return 'CPI';
  if (t.includes('pce')) return 'PCE';
  if (t.includes('non-farm') || t.includes('unemployment rate') || t.includes('average hourly earnings')) return 'JOBS';
  if (t.includes('unemployment claims')) return 'CLAIMS';
  if (t.includes('gdp')) return 'GDP';
  if (t.includes('retail sales')) return 'RETAIL';
  if (t.includes('jolts')) return 'JOLTS';
  if (t.includes('ism ') || t.startsWith('ism')) return 'ISM';
  if (t.includes('adp')) return 'ADP';
  if (t.includes('uom') || t.includes('michigan')) return 'SENTIMENT';
  if (t.includes('crude oil inventories')) return 'CRUDE';
  if (t.includes('opec')) return 'OPEC';
  return 'OTHER';
}

/** Qué entra en la agenda: EE. UU. de impacto alto, los conocidos de impacto medio, y crudo/OPEP siempre. */
export function relevant(title, country, impact) {
  const f = family(title);
  if (FAMILIES[f].oil) return f;
  if (country !== 'USD') return null;
  if (impact === Impact.HIGH) return f;
  if (impact === Impact.MEDIUM && f !== 'OTHER') return f;
  return null;
}

/** Fecha (AAAA-MM-DD) en Nueva York. */
export function etDate(time) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(time));
}
export const groupKey = (fam, title, time) => (fam === 'OTHER' ? `O|${title}|${time}` : `${fam}|${etDate(time)}`);

/** Mes de referencia de los datos mensuales del BLS: el anterior al de publicación. */
export function referenceMonth(time) {
  const [y, m] = etDate(time).split('-').map(Number);
  return m === 1 ? [y - 1, 12] : [y, m - 1];
}

// ---------- Resultado ----------
export function surprise(actual, fig) {
  const f = 10 ** fig.decimals;
  const a = Math.round(actual * f), e = Math.round(fig.value * f);
  return a > e ? 'ABOVE' : a < e ? 'BELOW' : 'IN_LINE';
}

export function value(calc, scale, latest, previous, yearAgo) {
  switch (calc) {
    case 'MOM_PCT': return previous ? (latest / previous - 1) * 100 : null;
    case 'YOY_PCT': return yearAgo ? (latest / yearAgo - 1) * 100 : null;
    case 'DIFF': return previous != null ? (latest - previous) * scale : null;
    case 'LEVEL': return latest * scale;
  }
  return null;
}

/** +1 duro (o alcista para el petróleo), −1 blando, 0 en línea; null si no se puede comparar. */
export function lineAxis(line) {
  if (line.actual == null) return null;
  const fig = parseFigure(line.forecast);
  if (!fig) return null;
  const s = surprise(line.actual, fig);
  const base = s === 'ABOVE' ? 1 : s === 'BELOW' ? -1 : 0;
  return indicatorFor(line.title)?.inverse ? -base : base;
}
export function actualText(line) {
  if (line.actual == null) return null;
  const fig = parseFigure(line.forecast) ?? parseFigure(line.previous);
  return fig ? formatFigure(fig, line.actual) : line.actual.toFixed(2);
}
export function surpriseAxis(ev) {
  const compared = ev.lines.map((l) => [l, lineAxis(l)]).filter(([, a]) => a !== null);
  if (!compared.length) return null;
  return Math.sign(compared.reduce((s, [l, a]) => s + a * (indicatorFor(l.title)?.weight ?? 1), 0));
}

// ---------- Decisión de la Fed ----------
export function parseFedStatement(html) {
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const m = /decided to (maintain|raise|lower) the target range for the federal funds rate(?: by [^.]*? percentage points?)? (?:at|to) ([0-9][0-9/-]*) to ([0-9][0-9/-]*) percent/.exec(text);
  if (!m) return null;
  const lower = fraction(m[2]), upper = fraction(m[3]);
  if (lower == null || upper == null) return null;
  const v = /by a (\d+)\D{1,6}(\d+) vote/.exec(text);
  const vf = v ? Number(v[1]) : null, va = v ? Number(v[2]) : null;
  const note = `${m[1] === 'maintain' ? 'Mantiene tipos' : m[1] === 'raise' ? 'Sube tipos' : 'Baja tipos'} · rango ${lower.toFixed(2)}–${upper.toFixed(2)} %${vf != null ? ` · votación ${vf}–${va}` : ''}`;
  return { action: m[1], lower, upper, votesFor: vf, votesAgainst: va, note };
}
export function fraction(s) {
  let total = 0;
  for (const part of s.split('-').filter(Boolean)) {
    if (part.includes('/')) { const [a, b] = part.split('/').map(Number); if (!b) return null; total += a / b; }
    else { const n = Number(part); if (Number.isNaN(n)) return null; total += n; }
  }
  return total;
}

// ---------- Reacción del mercado ----------
export const MACRO = [
  { id: 'DXY', yahoo: 'DX-Y.NYB', label: 'Dólar' },
  { id: 'US10Y', yahoo: '^TNX', label: 'Rent. 10Y' },
  { id: 'NASDAQ', yahoo: 'NQ=F', label: 'Nasdaq' },
  { id: 'SP500', yahoo: 'ES=F', label: 'S&P' },
  { id: 'GOLD', yahoo: 'GC=F', label: 'Oro' },
  { id: 'BTC', yahoo: 'BTC-USD', label: 'BTC' },
  { id: 'OIL', yahoo: 'CL=F', label: 'Petróleo' },
];

/** Movimiento desde antes del dato hasta windowMin después, en veces su movimiento normal (velas 5 min). */
export function reactionMove(candles, release, windowMin) {
  const step = 5 * MIN;
  const sorted = [...candles].sort((a, b) => a.t - b.t);
  const before = [...sorted].reverse().find((c) => c.t + step <= release);
  if (!before) return null;
  const endOpen = release + windowMin * MIN - step;
  if (!sorted.some((c) => c.t > endOpen)) return null;
  const end = [...sorted].reverse().find((c) => c.t <= endOpen);
  if (!end || before.c <= 0) return null;
  const move = end.c / before.c - 1;
  const n = windowMin / 5;
  const history = sorted.filter((c) => c.t + step <= release);
  const samples = [];
  for (let i = 0; i + n < history.length; i += n) {
    const a = history[i], b = history[i + n];
    if (b.t - a.t === n * step && a.c > 0) samples.push(Math.abs(b.c / a.c - 1));
  }
  if (samples.length < 8) return null;
  const typical = samples.reduce((s, x) => s + x, 0) / samples.length;
  return typical > 0 ? move / typical : null;
}

/** +: el mercado lo lee como duro (o alcista para el petróleo); −: blando. */
export function reactionScore(fam, moves) {
  if (!moves) return null;
  if (FAMILIES[fam]?.oil) return moves.OIL ?? null;
  const parts = [moves.DXY, moves.US10Y, neg(moves.NASDAQ), neg(moves.SP500), neg(moves.GOLD), neg(moves.BTC)].filter((x) => x != null);
  return parts.length < 3 ? null : parts.reduce((s, x) => s + x, 0) / parts.length;
}
const neg = (x) => (x == null ? null : -x);
export const axisOf = (score) => (score >= 0.5 ? 1 : score <= -0.5 ? -1 : 0);
export const arrow = (r) => (r >= 2 ? '▲▲' : r >= 0.7 ? '▲' : r <= -2 ? '▼▼' : r <= -0.7 ? '▼' : '≈');

export function reactionLine(fam, moves) {
  const order = FAMILIES[fam]?.oil ? ['OIL', 'DXY', 'US10Y', 'NASDAQ', 'SP500', 'GOLD', 'BTC'] : ['DXY', 'US10Y', 'NASDAQ', 'SP500', 'GOLD', 'BTC', 'OIL'];
  return order.filter((a) => moves?.[a] != null).map((a) => `${MACRO.find((m) => m.id === a).label} ${arrow(moves[a])}`).join(' · ');
}

// ---------- Textos ----------
export function implication(fam, axis) {
  if (axis === 0) return null;
  if (FAMILIES[fam]?.oil) return axis > 0 ? 'Petróleo ▲' : 'Petróleo ▼';
  return axis > 0 ? 'Dólar ▲ · Rent. bonos ▲ · Nasdaq ▼ · S&P ▼ · Oro ▼ · BTC ▼' : 'Dólar ▼ · Rent. bonos ▼ · Nasdaq ▲ · S&P ▲ · Oro ▲ · BTC ▲';
}

/** Chuleta antes del dato. */
export function playbook(fam) {
  const hard = implication(fam, 1), soft = implication(fam, -1);
  switch (fam) {
    case 'CPI': case 'PPI': case 'PCE': return [`Inflación por encima de lo previsto → dato duro: ${hard}`, `Por debajo → dato blando: ${soft}`];
    case 'JOBS': return [`Empleo fuerte (más empleo o menos paro de lo previsto) → duro: ${hard}`, `Empleo débil → blando: ${soft}`];
    case 'CLAIMS': return [`Más peticiones de lo previsto (el empleo se enfría) → blando: ${soft}`, `Menos peticiones → duro: ${hard}`];
    case 'FOMC': return [`Tipos más altos de lo esperado → duro: ${hard}`, `Más bajos de lo esperado → blando: ${soft}`, 'Si hace lo esperado, manda el tono del comunicado y de Powell.'];
    case 'CRUDE': return ['El inventario sube más de lo previsto (sobra crudo) → Petróleo ▼', 'Baja más (o sube menos) de lo previsto → Petróleo ▲'];
    case 'GDP': case 'RETAIL': case 'JOLTS': case 'ISM': case 'ADP': case 'SENTIMENT': return [`Por encima de lo previsto (economía fuerte) → duro: ${hard}`, `Por debajo (economía floja) → blando: ${soft}`];
  }
  return [];
}

export function resultReading(ev) {
  const a = surpriseAxis(ev);
  if (a == null) return null;
  const T = {
    INF: ['Inflación más alta de lo previsto: dato duro, la Fed tiene menos margen para bajar tipos.', 'Inflación más baja de lo previsto: dato blando, da margen a la Fed para bajar tipos.', 'En línea con lo previsto: sin sorpresa, manda la reacción del mercado.'],
    JOBS: ['Empleo más fuerte de lo previsto: dato duro, la Fed sin prisa por bajar tipos.', 'Empleo más débil de lo previsto: dato blando, más opciones de bajadas de tipos.', 'Empleo en línea con lo previsto: sin sorpresa.'],
    CLAIMS: ['Menos peticiones de paro de lo previsto: el empleo aguanta (dato duro).', 'Más peticiones de paro de lo previsto: el empleo se enfría (dato blando).', 'Peticiones en línea con lo previsto.'],
    FOMC: ['La Fed deja los tipos más altos de lo esperado: sorpresa dura.', 'La Fed los deja más bajos de lo esperado: sorpresa blanda.', 'Decisión esperada: lo que mueve es el tono del comunicado y de Powell.'],
    CRUDE: ['Inventario por debajo de lo previsto: menos crudo disponible, apoyo para el petróleo.', 'Inventario por encima de lo previsto: sobra crudo, presión bajista para el petróleo.', 'Inventario en línea con lo previsto.'],
    ELSE: ['Por encima de lo previsto: economía fuerte (dato duro).', 'Por debajo de lo previsto: economía floja (dato blando).', 'En línea con lo previsto: sin sorpresa.'],
  };
  const k = ['CPI', 'PPI', 'PCE'].includes(ev.family) ? 'INF' : T[ev.family] ? ev.family : 'ELSE';
  return T[k][a === 1 ? 0 : a === -1 ? 1 : 2];
}

/** Conclusión de la reacción y cómo operarla: [conclusión, cómo operar]. */
export function reactionVerdict(ev) {
  const score = reactionScore(ev.family, ev.reaction);
  if (score == null) return null;
  const r = axisOf(score), strong = Math.abs(score) >= 1.5, s = surpriseAxis(ev);
  if (r === 0) {
    const strongMoves = Object.entries(ev.reaction ?? {}).filter(([, v]) => Math.abs(v) >= 2);
    return strongMoves.length
      ? [`Reacción mixta: hay movimientos fuertes (${strongMoves.map(([k]) => MACRO.find((m) => m.id === k)?.label).join(', ')}) pero en direcciones que no encajan.`, 'Sin lectura clara del dato: opera cada activo por su propia estructura.']
      : ['El mercado apenas reacciona.', 'Sin impacto: el día sigue su propia narrativa.'];
  }
  const trade = strong ? 'Movimiento con convicción: a favor de esa dirección, sin perseguir el precio.' : 'Reacción moderada: espera confirmación antes de entrar.';
  if (s == null || s === 0) {
    const read = FAMILIES[ev.family]?.oil ? (r > 0 ? 'El petróleo sube tras el dato' : 'El petróleo baja tras el dato') : r > 0 ? 'El mercado lo lee como duro' : 'El mercado lo lee como blando';
    return [`${read}${strong ? ', con fuerza' : ''}.`, trade];
  }
  if (s === r) return [`El mercado lo confirma${strong ? ' con fuerza' : ''}.`, trade];
  return ['El mercado lo lee al revés de lo esperado: pesa otra cosa (revisiones, la letra pequeña o el tono de la Fed).', 'Lectura confusa: mejor esperar a que el precio se aclare.'];
}
