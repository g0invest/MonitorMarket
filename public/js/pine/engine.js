// Motor de Pine Script de MonitorMarket: compila el código a funciones JS y lo ejecuta vela a vela
// con la semántica de TradingView (series con historial, var, estado por sitio de llamada, request.security…).
// El resultado es un "def" de indicador con la misma forma que los indicadores nativos (registry.js).
import { parse } from './parser.js';
import { PineError } from './lexer.js';
import { FUNCS, VARS, CONSTS, NAMESPACES, V4_ALIASES, V4_VARS, V4_CONSTS, SERIES, isna, Pool, pineToOurs, oursToPine, tfSeconds, toStr } from './builtins.js';
import { norm, withTransp, isTransparent } from './colors.js';

const TF_MS = { '1m': 60e3, '3m': 180e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '2h': 7200e3, '4h': 14400e3, '6h': 21600e3, '12h': 43200e3, '1d': 864e5, '1w': 6048e5 };
const T = (v) => !!v && v === v; // verdad de Pine (na = falso)
const BREAK = 1, CONTINUE = 2;
const LOOP_LIMIT = 500000;
const SOURCE_OPTIONS = ['open', 'high', 'low', 'close', 'hl2', 'hlc3', 'ohlc4', 'hlcc4', 'volume'];

class Frame {
  constructor(n, path) { this.v = new Array(n); this.h = new Array(n); this.iv = new Uint8Array(n); this.sites = []; this.kids = []; this.path = path; }
}

class Scope {
  constructor(parent, fn) { this.parent = parent; this.fn = fn; this.vars = new Map(); }
  find(name) { for (let s = this; s; s = s.parent) { const m = s.vars.get(name); if (m) return m; } return null; }
}

const pushH = (F, i, v) => { const h = F.h[i]; if (h) h.push(v); else F.h[i] = [v]; };
const setTop = (F, i, v) => { const h = F.h[i]; if (h && h.length) h[h.length - 1] = v; else pushH(F, i, v); };

/** Nombre calificado de una cadena de identificadores: color.red, chart.point.new… */
function qualify(node) {
  if (node.type === 'Ident') return node.name;
  if (node.type === 'Member') { const b = qualify(node.obj); return b ? `${b}.${node.name}` : null; }
  return null;
}
const rootName = (node) => (node.type === 'Ident' ? node.name : node.type === 'Member' ? rootName(node.obj) : null);

const LINE_STYLE = { style_solid: 'solid', style_dashed: 'dashed', style_dotted: 'dotted', style_arrow_left: 'solid', style_arrow_right: 'solid', style_arrow_both: 'solid' };
const LABEL_STYLE = {
  style_none: 'none', style_label_up: 'label_up', style_label_down: 'label_down', style_label_left: 'label_left', style_label_right: 'label_right',
  style_label_lower_left: 'label_up', style_label_lower_right: 'label_up', style_label_upper_left: 'label_down', style_label_upper_right: 'label_down',
  style_label_center: 'center', style_text_outline: 'none', style_xcross: 'shape:xcross', style_cross: 'shape:cross', style_triangleup: 'shape:triangleup',
  style_triangledown: 'shape:triangledown', style_flag: 'shape:flag', style_circle: 'shape:circle', style_arrowup: 'shape:arrowup', style_arrowdown: 'shape:arrowdown',
  style_square: 'shape:square', style_diamond: 'shape:diamond',
};
const PLOT_TYPE = {
  style_line: ['line'], style_linebr: ['line'], style_stepline: ['line', 'step'], style_steplinebr: ['line', 'step'], style_stepline_diamond: ['line', 'step'],
  style_histogram: ['histogram'], style_columns: ['histogram'], style_circles: ['circles'], style_cross: ['circles'], style_area: ['area'], style_areabr: ['area'],
};

export class Compiler {
  constructor(ast, meta) {
    this.ast = ast;
    this.version = ast.version;
    this.meta = meta;
    this.R = { ctl: 0, line: 0 };
    this.globalFn = { n: 0, meta: [], global: true };
    this.funcs = new Map();
    this.methods = new Map();
    this.types = new Map();
    this.enums = new Map();
    this.nsites = 0;
    this.inputs = [];
    this.plots = [];
    this.hlines = 0;
    this.fills = 0;
    this.bgs = 0;
    this.alertconds = [];
    this.usesAlert = false;
    this.candles = false;
    this.ind = { title: meta.name ?? 'Script', overlay: false, maxLines: 50, maxLabels: 50, maxBoxes: 50, maxPolylines: 50, isStrategy: false };
    this.constGlobals = new Map();
  }

  site() { return this.nsites++; }
  err(msg, node) { return new PineError(msg, node?.line); }

  // ---------- evaluación constante (títulos, valores por defecto, estilos) ----------
  constEval(node) {
    if (!node) return undefined;
    switch (node.type) {
      case 'Num': case 'Str': case 'Bool': return node.v;
      case 'Color': return norm(node.v);
      case 'Ident':
        if (node.name === 'na') return NaN;
        if (this.constGlobals.has(node.name)) return this.constGlobals.get(node.name);
        if (SERIES[node.name]) return { __source: node.name };
        if (this.version <= 4 && V4_VARS.has(node.name) && CONSTS.has(V4_VARS.get(node.name))) return CONSTS.get(V4_VARS.get(node.name));
        return undefined;
      case 'Member': {
        const q = qualify(node);
        if (q && CONSTS.has(q)) return CONSTS.get(q);
        if (q && V4_CONSTS.has(q)) return { __v4type: V4_CONSTS.get(q) };
        const r = rootName(node);
        if (r && this.enums.has(r)) return this.enums.get(r).values.get(node.name);
        if (q === 'timeframe.period') return { __tfperiod: true };
        return undefined;
      }
      case 'Unary': {
        const v = this.constEval(node.e);
        if (v === undefined || typeof v === 'object') return undefined;
        return node.op === '-' ? -v : node.op === '+' ? +v : !T(v);
      }
      case 'Binary': {
        const a = this.constEval(node.l), b = this.constEval(node.r);
        if (a === undefined || b === undefined || typeof a === 'object' || typeof b === 'object') return undefined;
        return binop(node.op, a, b);
      }
      case 'Ternary': {
        const c = this.constEval(node.cond);
        if (c === undefined || typeof c === 'object') return undefined;
        return T(c) ? this.constEval(node.a) : this.constEval(node.b);
      }
      case 'Tuple': { const v = node.items.map((x) => this.constEval(x)); return v.some((x) => x === undefined) ? undefined : v; }
      case 'Call': {
        const q = qualify(node.callee);
        if (q === 'color.new' || q === 'color.rgb') {
          const a = node.args.map((x) => this.constEval(x));
          for (const [k, v] of Object.entries(node.named)) a[FUNCS.get(q).p.indexOf(k)] = this.constEval(v);
          if (a.some((x) => x === undefined)) return undefined;
          return FUNCS.get(q).f(a, this.R);
        }
        return undefined;
      }
      default: return undefined;
    }
  }

  /** Nodos de argumentos ordenados por parámetro (posicionales y con nombre). */
  argNodes(params, node, offset = 0, named = null) {
    const out = [];
    node.args.forEach((a, i) => { out[i + offset] = a; });
    for (const [k, v] of Object.entries(node.named)) {
      let i = params.indexOf(k);
      if (i < 0 && named && named[k] !== undefined) i = named[k];
      if (i >= 0) out[i] = v;
    }
    return out;
  }

  // ---------- programa ----------
  compileProgram() {
    const S = new Scope(null, this.globalFn);
    this.globalScope = S;
    // indicator()/study()/strategy() primero (overlay afecta a todo)
    for (const st of this.ast.body) {
      if (st.type === 'ExprStmt' && st.expr.type === 'Call') {
        const q = qualify(st.expr.callee);
        const name = this.version <= 4 && q === 'study' ? 'indicator' : q;
        if (name === 'indicator' || name === 'strategy') this.declare(st.expr, name);
        if (name === 'library') throw this.err('esto es una librería de Pine: impórtala desde un indicador (las librerías aún no están soportadas)', st);
      }
    }
    const fns = [], lines = [], nodes = [];
    for (const st of this.ast.body) { const f = this.stmt(st, S); if (f) { fns.push(f); lines.push(st.line); nodes.push(st); } }
    this.main = this.seq(fns, lines);
    // pasada de otras temporalidades: solo las sentencias de las que dependen los request.security
    const keep = sliceForSecurity(nodes, this.ast.body);
    this.secMain = keep ? this.seq(fns.filter((_, i) => keep[i]), lines.filter((_, i) => keep[i])) : this.main;
  }

  declare(node, kind) {
    const P = ['title', 'shorttitle', 'overlay', 'format', 'precision', 'scale', 'max_bars_back', 'timeframe', 'timeframe_gaps', 'explicit_plot_zorder', 'max_lines_count', 'max_labels_count', 'max_boxes_count', 'calc_bars_count', 'max_polylines_count'];
    const a = this.argNodes(P, node).map((x) => this.constEval(x));
    const I = this.ind;
    if (typeof a[0] === 'string') I.title = a[0];
    if (typeof a[1] === 'string') I.shorttitle = a[1];
    I.overlay = a[2] === true;
    if (typeof a[3] === 'string') I.format = a[3];
    if (typeof a[4] === 'number') I.precision = a[4];
    if (typeof a[10] === 'number') I.maxLines = a[10];
    if (typeof a[11] === 'number') I.maxLabels = a[11];
    if (typeof a[12] === 'number') I.maxBoxes = a[12];
    if (typeof a[14] === 'number') I.maxPolylines = a[14];
    I.isStrategy = kind === 'strategy';
  }

  block(stmts, S, newScope = true) {
    const sc = newScope ? new Scope(S, S.fn) : S;
    const fns = [], lines = [];
    for (const st of stmts) { const f = this.stmt(st, sc); if (f) { fns.push(f); lines.push(st.line); } }
    return this.seq(fns, lines);
  }

  seq(fns, lines) {
    const R = this.R;
    const n = fns.length;
    if (n === 0) return () => NaN;
    if (n === 1) { const f0 = fns[0], l0 = lines[0]; return (F) => { R.line = l0; return f0(F); }; }
    return (F) => {
      let v;
      for (let i = 0; i < n; i++) { R.line = lines[i]; v = fns[i](F); if (R.ctl) return v; }
      return v;
    };
  }

  newSlot(name, S) {
    const fn = S.fn;
    const meta = { idx: fn.n++, name, hist: false, global: !!fn.global };
    fn.meta.push(meta);
    S.vars.set(name, meta);
    return meta;
  }

  /** Lectura de una variable desde el marco actual (o el global si es una variable global leída dentro de una función). */
  slotRef(meta, S) {
    const R = this.R;
    const inFn = !S.fn.global;
    return meta.global && inFn ? () => R.G : (F) => F;
  }

  stmt(st, S) {
    const R = this.R;
    switch (st.type) {
      case 'Import': throw this.err('las librerías (import) aún no están soportadas en MonitorMarket', st);
      case 'TypeDef': {
        const fields = st.fields.map((f) => ({ name: f.name, def: f.def ? this.expr(f.def, this.globalScope) : null, obj: f.ftype && !['float', 'int', 'bool'].includes(f.ftype.name) }));
        this.types.set(st.name, { fields });
        return null;
      }
      case 'EnumDef': {
        const values = new Map();
        for (const f of st.fields) values.set(f.name, { _enum: st.name, name: f.name, _enumTitle: f.title });
        this.enums.set(st.name, { values });
        return null;
      }
      case 'FuncDef': this.funcDef(st); return null;
      case 'Break': return () => { R.ctl = BREAK; return NaN; };
      case 'Continue': return () => { R.ctl = CONTINUE; return NaN; };
      case 'VarDecl': {
        const init = this.expr(st.init, S);
        const meta = this.newSlot(st.name, S);
        if (S === this.globalScope && !st.mode) {
          const cv = this.constEval(st.init);
          if (cv !== undefined && typeof cv !== 'object') this.constGlobals.set(st.name, cv);
        }
        const i = meta.idx;
        if (st.mode) {
          return (F) => {
            if (!F.iv[i]) { F.iv[i] = 1; F.v[i] = init(F); }
            const v = F.v[i];
            if (meta.hist) pushH(F, i, v);
            return v;
          };
        }
        return (F) => { const v = init(F); F.v[i] = v; if (meta.hist) pushH(F, i, v); return v; };
      }
      case 'TupleDecl': {
        const init = this.expr(st.init, S);
        const metas = st.names.map((nm) => {
          if (st.reassign) { const m = S.find(nm); if (!m) throw this.err(`variable no declarada «${nm}»`, st); return m; }
          return nm === '_' ? null : this.newSlot(nm, S);
        });
        const refs = metas.map((m) => (m ? this.slotRef(m, S) : null));
        return (F) => {
          const v = init(F);
          const arr = Array.isArray(v) ? v : [];
          for (let k = 0; k < metas.length; k++) {
            const m = metas[k];
            if (!m) continue;
            const T2 = refs[k](F);
            const x = arr[k] === undefined ? NaN : arr[k];
            T2.v[m.idx] = x;
            if (m.hist) { if (st.reassign) setTop(T2, m.idx, x); else pushH(T2, m.idx, x); }
          }
          return v;
        };
      }
      case 'Assign': return this.assign(st, S);
      case 'ExprStmt': {
        const e = st.expr;
        if (e.type === 'Call') {
          const q = qualify(e.callee);
          if (q === 'indicator' || q === 'strategy' || (q === 'study' && this.version <= 4)) return null;
        }
        return this.expr(e, S);
      }
      default: throw this.err(`sentencia no soportada (${st.type})`, st);
    }
  }

  assign(st, S) {
    const R = this.R;
    const val = this.expr(st.value, S);
    const op = st.op;
    const comb = op === ':=' ? null : op[0];
    if (st.target.type === 'Ident') {
      const m = S.find(st.target.name);
      if (!m) throw this.err(`variable no declarada «${st.target.name}» (usa = para declararla)`, st);
      const ref = this.slotRef(m, S);
      const i = m.idx;
      return (F) => {
        const T2 = ref(F);
        let v = val(F);
        if (comb) v = binop(comb, T2.v[i], v);
        T2.v[i] = v;
        if (m.hist) setTop(T2, i, v);
        return v;
      };
    }
    // campo de un objeto: a.b := x
    const obj = this.expr(st.target.obj, S);
    const name = st.target.name;
    const line = st.line;
    return (F) => {
      const o = obj(F);
      if (o === null || o === undefined || typeof o !== 'object') { R.line = line; throw new PineError(`no se puede asignar «${name}» en un objeto na (vela ${R.bi})`, line); }
      let v = val(F);
      if (comb) v = binop(comb, o[name], v);
      o[name] = v;
      return v;
    };
  }

  funcDef(st) {
    const fn = { n: 0, meta: [], global: false };
    const S = new Scope(this.globalScope, fn);
    const params = st.params.map((p) => this.newSlot(p.name, S));
    const defaults = st.params.map((p) => (p.def ? this.expr(p.def, this.globalScope) : null));
    const info = { name: st.name, fn, params: st.params.map((p) => p.name), metas: params, defaults, body: null, thisType: st.params[0]?.ptype ?? null };
    // se registra antes del cuerpo por si es recursiva (Pine no lo permite, pero así el error es claro)
    if (st.isMethod) { const l = this.methods.get(st.name) ?? []; l.push(info); this.methods.set(st.name, l); }
    else this.funcs.set(st.name, info);
    info.body = this.block(st.body, S, false);
  }

  // ---------- expresiones ----------
  expr(node, S) {
    const R = this.R;
    switch (node.type) {
      case 'Num': { const v = node.v; return () => v; }
      case 'Str': { const v = node.v; return () => v; }
      case 'Bool': { const v = node.v; return () => v; }
      case 'Color': { const v = norm(node.v); return () => v; }
      case 'Tuple': {
        const items = node.items.map((x) => this.expr(x, S));
        return (F) => items.map((f) => f(F));
      }
      case 'Ident': return this.ident(node, S);
      case 'Member': return this.member(node, S);
      case 'Index': return this.history(node, S);
      case 'Call': return this.call(node, S);
      case 'Unary': {
        const e = this.expr(node.e, S);
        if (node.op === '-') return (F) => -e(F);
        if (node.op === '+') return e;
        return (F) => !T(e(F));
      }
      case 'Binary': {
        const l = this.expr(node.l, S), r = this.expr(node.r, S);
        const op = node.op;
        const lazy = this.version >= 6;
        switch (op) {
          case 'and': return lazy ? (F) => T(l(F)) && T(r(F)) : (F) => { const a = T(l(F)); const b = T(r(F)); return a && b; };
          case 'or': return lazy ? (F) => T(l(F)) || T(r(F)) : (F) => { const a = T(l(F)); const b = T(r(F)); return a || b; };
          case '+': return (F) => { const a = l(F), b = r(F); if (typeof a === 'string' || typeof b === 'string') return (a === null || b === null) ? null : String(a) + String(b); return a + b; };
          case '-': return (F) => l(F) - r(F);
          case '*': return (F) => l(F) * r(F);
          case '/': return (F) => { const b = r(F); return b === 0 ? NaN : l(F) / b; };
          case '%': return (F) => { const b = r(F); return b === 0 ? NaN : l(F) % b; };
          case '==': return (F) => eq(l(F), r(F));
          case '!=': return (F) => ne(l(F), r(F));
          case '<': return (F) => l(F) < r(F);
          case '>': return (F) => l(F) > r(F);
          case '<=': return (F) => l(F) <= r(F);
          case '>=': return (F) => l(F) >= r(F);
          default: throw this.err(`operador desconocido ${op}`, node);
        }
      }
      case 'Ternary': {
        const c = this.expr(node.cond, S), a = this.expr(node.a, S), b = this.expr(node.b, S);
        return (F) => (T(c(F)) ? a(F) : b(F));
      }
      case 'If': {
        const c = this.expr(node.cond, S);
        const then = this.block(node.then, S);
        const other = node.otherwise ? this.block(node.otherwise, S) : null;
        return (F) => (T(c(F)) ? then(F) : other ? other(F) : NaN);
      }
      case 'Switch': {
        const subj = node.subject ? this.expr(node.subject, S) : null;
        const cases = node.cases.map((cs) => ({ when: cs.when ? this.expr(cs.when, S) : null, body: this.block(cs.body, S) }));
        return (F) => {
          const v = subj ? subj(F) : undefined;
          for (const cs of cases) {
            if (!cs.when) return cs.body(F);
            const w = cs.when(F);
            if (subj ? eq(v, w) : T(w)) return cs.body(F);
          }
          return NaN;
        };
      }
      case 'For': {
        const from = this.expr(node.from, S), to = this.expr(node.to, S), step = node.step ? this.expr(node.step, S) : null;
        const sc = new Scope(S, S.fn);
        const m = this.newSlot(node.v, sc);
        const body = this.block(node.body, sc, false);
        const dyn = this.version >= 6;
        const line = node.line;
        return (F) => {
          const a = from(F);
          let b = to(F);
          if (isna(a) || isna(b)) return NaN;
          const s = step ? Math.abs(step(F)) || 1 : 1;
          const dir = b >= a ? 1 : -1;
          let v = NaN, guard = 0;
          for (let i = a; dir > 0 ? i <= b : i >= b; i += dir * s) {
            F.v[m.idx] = i;
            if (m.hist) pushH(F, m.idx, i);
            v = body(F);
            if (R.ctl) { const c = R.ctl; R.ctl = 0; if (c === BREAK) break; }
            if (++guard > LOOP_LIMIT) throw new PineError('bucle demasiado largo (más de 500.000 vueltas)', line);
            if (dyn) { b = to(F); if (isna(b)) break; }
          }
          return v;
        };
      }
      case 'ForIn': {
        const arrC = this.expr(node.arr, S);
        const sc = new Scope(S, S.fn);
        const mi = node.index ? this.newSlot(node.index, sc) : null;
        const mx = this.newSlot(node.item, sc);
        const body = this.block(node.body, sc, false);
        return (F) => {
          const A = arrC(F);
          let v = NaN;
          if (A instanceof Map) {
            for (const [k, x] of A) {
              if (mi) F.v[mi.idx] = k;
              F.v[mx.idx] = x;
              v = body(F);
              if (R.ctl) { const c = R.ctl; R.ctl = 0; if (c === BREAK) break; }
            }
            return v;
          }
          if (!Array.isArray(A)) return NaN;
          for (let i = 0; i < A.length; i++) {
            if (mi) { F.v[mi.idx] = i; if (mi.hist) pushH(F, mi.idx, i); }
            F.v[mx.idx] = A[i];
            if (mx.hist) pushH(F, mx.idx, A[i]);
            v = body(F);
            if (R.ctl) { const c = R.ctl; R.ctl = 0; if (c === BREAK) break; }
          }
          return v;
        };
      }
      case 'While': {
        const c = this.expr(node.cond, S);
        const body = this.block(node.body, S);
        const line = node.line;
        return (F) => {
          let v = NaN, guard = 0;
          while (T(c(F))) {
            v = body(F);
            if (R.ctl) { const k = R.ctl; R.ctl = 0; if (k === BREAK) break; }
            if (++guard > LOOP_LIMIT) throw new PineError('bucle while demasiado largo (más de 500.000 vueltas)', line);
          }
          return v;
        };
      }
      default: throw this.err(`expresión no soportada (${node.type})`, node);
    }
  }

  ident(node, S) {
    const R = this.R;
    const name = node.name;
    const m = S.find(name);
    if (m) {
      const i = m.idx;
      if (m.global && !S.fn.global) return () => R.G.v[i];
      return (F) => F.v[i];
    }
    if (name === 'na') return () => NaN;
    let vname = name;
    if (!VARS.has(vname) && this.version <= 4 && V4_VARS.has(name)) vname = V4_VARS.get(name);
    if (CONSTS.has(vname)) { const v = CONSTS.get(vname); return () => v; }
    if (VARS.has(vname)) return this.builtinVar(VARS.get(vname));
    if (this.funcs.has(name)) throw this.err(`«${name}» es una función: llámala con ()`, node);
    throw this.err(`variable no declarada «${name}»`, node);
  }

  builtinVar(spec) {
    const R = this.R;
    if (spec.st) {
      const sid = this.site();
      return (F) => { let st = F.sites[sid]; if (st === undefined) st = F.sites[sid] = {}; return spec.get(R, st); };
    }
    const g = spec.get;
    return () => g(R);
  }

  member(node, S) {
    const R = this.R;
    const root = rootName(node);
    if (root && !S.find(root)) {
      const q = qualify(node);
      if (q) {
        if (CONSTS.has(q)) { const v = CONSTS.get(q); return () => v; }
        if (VARS.has(q)) return this.builtinVar(VARS.get(q));
        if (V4_CONSTS.has(q)) { const v = V4_CONSTS.get(q); return () => v; }
        if (this.enums.has(root) && node.obj.type === 'Ident') {
          const v = this.enums.get(root).values.get(node.name);
          if (!v) throw this.err(`«${node.name}» no existe en el enum ${root}`, node);
          return () => v;
        }
        if (NAMESPACES.has(root) || root === 'chart') throw this.err(`«${q}» no está soportado todavía`, node);
      }
    }
    const obj = this.expr(node.obj, S);
    const name = node.name;
    const line = node.line;
    return (F) => {
      const o = obj(F);
      if (o === null || o === undefined || typeof o !== 'object') {
        if (isna(o)) return NaN;
        R.line = line;
        throw new PineError(`«${name}» no existe en ${typeof o}`, line);
      }
      const v = o[name];
      return v === undefined ? NaN : v;
    };
  }

  history(node, S) {
    const R = this.R;
    const k = this.expr(node.idx, S);
    const e = node.e;
    if (e.type === 'Ident') {
      const m = S.find(e.name);
      if (m) {
        m.hist = true;
        const i = m.idx;
        const ref = this.slotRef(m, S);
        return (F) => {
          const T2 = ref(F);
          const n = Math.floor(k(F));
          if (n === 0) return T2.v[i];
          const h = T2.h[i];
          if (!h || !(n > 0)) return NaN;
          const j = h.length - 1 - n;
          return j >= 0 ? h[j] : NaN;
        };
      }
      const fld = SERIES[e.name] ?? (e.name === 'bar_index' ? null : undefined);
      if (fld) return (F) => { const j = R.bi - Math.floor(k(F)); return j >= 0 && j < R.n ? fld(R.bars[j]) : NaN; };
      if (e.name === 'bar_index') return (F) => { const j = R.bi - Math.floor(k(F)); return j >= 0 ? j : NaN; };
      if (e.name === 'time_close') return (F) => { const j = R.bi - Math.floor(k(F)); return j >= 0 ? R.bars[j].t + R.tfMs : NaN; };
    }
    // historial de una expresión cualquiera: se guarda por sitio
    const sub = this.expr(e, S);
    const sid = this.site();
    return (F) => {
      const v = sub(F);
      let h = F.sites[sid];
      if (h === undefined) h = F.sites[sid] = [];
      h.push(v);
      const n = Math.floor(k(F));
      const j = h.length - 1 - n;
      return j >= 0 && n >= 0 ? h[j] : NaN;
    };
  }

  // ---------- llamadas ----------
  call(node, S) {
    const c = node.callee;
    if (c.type === 'Ident') {
      const name = c.name;
      if (this.funcs.has(name) && !S.find(name)) return this.userCall(this.funcs.get(name), node, S, null);
      let q = name;
      if (this.version <= 4 && !FUNCS.has(q) && !SPECIAL.has(q) && V4_ALIASES.has(q)) q = V4_ALIASES.get(q);
      if (SPECIAL.has(q)) return SPECIAL.get(q).call(this, node, S, q);
      if (FUNCS.has(q)) return this.builtinCall(FUNCS.get(q), node, S, null);
      throw this.err(`función desconocida «${name}»`, node);
    }
    if (c.type === 'Member') {
      const root = rootName(c);
      if (root && !S.find(root)) {
        const q = qualify(c);
        if (q) {
          if (this.types.has(root) && c.obj.type === 'Ident') {
            if (c.name === 'new') return this.construct(root, node, S);
            if (c.name === 'copy') { const a = this.expr(node.args[0], S); return (F) => { const o = a(F); return o ? { ...o } : null; }; }
          }
          if (SPECIAL.has(q)) return SPECIAL.get(q).call(this, node, S, q);
          if (FUNCS.has(q)) return this.builtinCall(FUNCS.get(q), node, S, null);
          if (NAMESPACES.has(root)) throw this.err(`«${q}» no está soportado todavía`, node);
        }
      }
      return this.methodCall(c, node, S);
    }
    throw this.err('llamada no válida', node);
  }

  builtinCall(spec, node, S, firstC) {
    const R = this.R;
    const nodes = this.argNodes(spec.p, node, firstC ? 1 : 0, spec.named);
    const cl = [];
    for (let i = 0; i < nodes.length; i++) cl[i] = nodes[i] ? this.expr(nodes[i], S) : null;
    if (firstC) cl[0] = firstC;
    const k = cl.length;
    const f = spec.f, mk = spec.st, line = node.line;
    const sid = mk ? this.site() : -1;
    if (sid < 0) {
      if (k === 0) return () => f([], R, null);
      if (k === 1) { const c0 = cl[0]; return (F) => f([c0 ? c0(F) : undefined], R, null); }
      if (k === 2) { const c0 = cl[0], c1 = cl[1]; return (F) => f([c0 ? c0(F) : undefined, c1 ? c1(F) : undefined], R, null); }
      if (k === 3) { const c0 = cl[0], c1 = cl[1], c2 = cl[2]; return (F) => f([c0 ? c0(F) : undefined, c1 ? c1(F) : undefined, c2 ? c2(F) : undefined], R, null); }
    } else if (k === 2) {
      const c0 = cl[0], c1 = cl[1];
      return (F) => { let st = F.sites[sid]; if (st === undefined) st = F.sites[sid] = mk(); return f([c0 ? c0(F) : undefined, c1 ? c1(F) : undefined], R, st, null, F); };
    }
    return (F) => {
      const a = new Array(k);
      for (let i = 0; i < k; i++) { const c = cl[i]; a[i] = c ? c(F) : undefined; }
      let st = null;
      if (sid >= 0) { st = F.sites[sid]; if (st === undefined) st = F.sites[sid] = mk(); }
      return f(a, R, st, null, F);
    };
  }

  userCall(fi, node, S, firstC) {
    const R = this.R;
    const nodes = this.argNodes(fi.params, node, firstC ? 1 : 0);
    const cl = fi.params.map((_, i) => (nodes[i] ? this.expr(nodes[i], S) : null));
    if (firstC) cl[0] = firstC;
    const sid = this.site();
    const np = fi.params.length;
    const line = node.line;
    return (F) => {
      const vals = new Array(np);
      for (let i = 0; i < np; i++) {
        const c = cl[i];
        vals[i] = c ? c(F) : fi.defaults[i] ? fi.defaults[i](R.G) : NaN;
      }
      let child = F.kids[sid];
      if (!child) child = F.kids[sid] = new Frame(fi.fn.n, `${F.path}/${sid}`);
      for (let i = 0; i < np; i++) {
        child.v[i] = vals[i];
        if (fi.metas[i].hist) pushH(child, i, vals[i]);
      }
      const v = fi.body(child);
      R.ctl = 0;
      return v;
    };
  }

  construct(type, node, S) {
    const t = this.types.get(type);
    const names = t.fields.map((f) => f.name);
    const nodes = this.argNodes(names, node);
    const cl = t.fields.map((f, i) => (nodes[i] ? this.expr(nodes[i], S) : null));
    const R = this.R;
    return (F) => {
      const o = { _t: type };
      t.fields.forEach((f, i) => {
        o[f.name] = cl[i] ? cl[i](F) : f.def ? f.def(R.G) : f.obj ? null : NaN;
      });
      return o;
    };
  }

  methodCall(c, node, S) {
    const R = this.R;
    const objC = this.expr(c.obj, S);
    const name = c.name;
    const holder = { v: null };
    const getObj = () => holder.v;
    const user = (this.methods.get(name) ?? []).map((fi) => ({ type: fi.thisType, call: this.userCall(fi, node, S, getObj) }));
    if (!user.length && this.funcs.has(name)) {
      // en Pine las funciones normales también se pueden llamar como método si el primer parámetro encaja
      const fi = this.funcs.get(name);
      user.push({ type: null, call: this.userCall(fi, node, S, getObj) });
    }
    const cands = {};
    for (const ns of ['array', 'map', 'line', 'label', 'box', 'table', 'linefill', 'polyline', 'str', 'chart.point', 'color', 'math']) {
      const spec = FUNCS.get(`${ns}.${name}`);
      if (spec) cands[ns] = this.builtinCall(spec, node, S, getObj);
    }
    const line = node.line;
    return (F) => {
      const o = objC(F);
      holder.v = o;
      for (const u of user) if (matchType(o, u.type)) return u.call(F);
      const k = kindOf(o);
      const cand = cands[k];
      if (cand) return cand(F);
      if (name === 'copy' && o && typeof o === 'object') return Array.isArray(o) ? [...o] : o instanceof Map ? new Map(o) : { ...o };
      if (o === null || isna(o)) { R.line = line; throw new PineError(`llamada a «${name}()» sobre un valor na (vela ${R.bi})`, line); }
      R.line = line;
      throw new PineError(`«${name}()» no existe para ${k}`, line);
    };
  }

  /** Input: registra el ajuste y devuelve una función que lee su valor. */
  input(node, S, kind) {
    const R = this.R;
    const P = {
      input: this.version <= 4 ? ['defval', 'title', 'type', 'minval', 'maxval', 'confirm', 'step', 'options', 'group', 'inline', 'tooltip'] : ['defval', 'title', 'tooltip', 'inline', 'group', 'display', 'options', 'minval', 'maxval', 'step', 'type'],
      int: ['defval', 'title', 'minval', 'maxval', 'step', 'tooltip', 'inline', 'group', 'confirm', 'display', 'options'],
      float: ['defval', 'title', 'minval', 'maxval', 'step', 'tooltip', 'inline', 'group', 'confirm', 'display', 'options'],
      bool: ['defval', 'title', 'tooltip', 'inline', 'group', 'confirm', 'display'],
      color: ['defval', 'title', 'tooltip', 'inline', 'group', 'confirm', 'display'],
      string: ['defval', 'title', 'options', 'tooltip', 'inline', 'group', 'confirm', 'display'],
      text_area: ['defval', 'title', 'tooltip', 'group', 'confirm', 'display'],
      timeframe: ['defval', 'title', 'options', 'tooltip', 'inline', 'group', 'confirm', 'display'],
      session: ['defval', 'title', 'options', 'tooltip', 'inline', 'group', 'confirm', 'display'],
      source: ['defval', 'title', 'tooltip', 'inline', 'group', 'display'],
      symbol: ['defval', 'title', 'tooltip', 'inline', 'group', 'confirm', 'display'],
      price: ['defval', 'title', 'tooltip', 'inline', 'group', 'confirm', 'display'],
      time: ['defval', 'title', 'tooltip', 'inline', 'group', 'confirm', 'display'],
      enum: ['defval', 'title', 'options', 'tooltip', 'inline', 'group', 'confirm', 'display'],
    }[kind];
    const nodes = this.argNodes(P, node);
    const get = (k) => { const i = P.indexOf(k); return i >= 0 && nodes[i] ? this.constEval(nodes[i]) : undefined; };
    // int/float: la 3.ª posicional puede ser options
    let dv = get('defval');
    let options = get('options');
    let minval = get('minval');
    if ((kind === 'int' || kind === 'float') && Array.isArray(minval)) { options = minval; minval = undefined; }
    let type = kind;
    const v4type = get('type');
    if (kind === 'input') {
      if (v4type && v4type.__v4type) type = v4type.__v4type;
      else if (dv && dv.__source) type = 'source';
      else if (typeof dv === 'boolean') type = 'bool';
      else if (typeof dv === 'string' && parseColorish(nodes[0])) type = 'color';
      else if (typeof dv === 'number') type = nodes[0]?.type === 'Num' && nodes[0].int ? 'int' : Number.isInteger(dv) && !(nodes[0]?.type === 'Num') ? 'int' : 'float';
      else if (typeof dv === 'string') type = 'string';
      else type = 'float';
      if (type === 'integer') type = 'int';
      if (type === 'resolution') type = 'timeframe';
    }
    if (dv && dv.__tfperiod) dv = '';
    const id = `in_${this.inputs.length}`;
    const title = get('title');
    const spec = { id, label: typeof title === 'string' ? title : '', inline: get('inline'), group: get('group'), tooltip: get('tooltip') };
    let read;
    switch (type) {
      case 'int': case 'float': case 'price': case 'time':
        Object.assign(spec, { type: options ? 'string' : type === 'int' ? 'int' : 'float', def: typeof dv === 'number' ? dv : 0, min: minval, max: get('maxval'), step: get('step') });
        if (options) { spec.options = options; spec.numeric = true; }
        read = () => { const v = R.inputs[id]; return typeof v === 'number' ? v : Number(v ?? spec.def); };
        break;
      case 'bool':
        Object.assign(spec, { type: 'bool', def: dv === true });
        read = () => R.inputs[id] === true;
        break;
      case 'color':
        Object.assign(spec, { type: 'color', def: typeof dv === 'string' ? dv : null });
        read = () => norm(R.inputs[id]);
        break;
      case 'source': {
        const d = dv?.__source ?? (typeof dv === 'string' ? dv : 'close');
        Object.assign(spec, { type: 'string', def: d, options: SOURCE_OPTIONS, source: true });
        read = () => { const f = SERIES[R.inputs[id]] ?? SERIES.close; return f(R.B); };
        break;
      }
      case 'timeframe':
        Object.assign(spec, options ? { type: 'string', options: options.map(String) } : { type: 'timeframe' }, { def: typeof dv === 'string' ? dv : '' });
        read = () => R.inputs[id] ?? '';
        break;
      case 'session':
        Object.assign(spec, options ? { type: 'string', options } : { type: 'session' }, { def: typeof dv === 'string' ? dv : '0930-1600' });
        read = () => R.inputs[id];
        break;
      case 'enum': {
        const en = dv && dv._enum ? this.enums.get(dv._enum) : null;
        const opts = en ? [...en.values.values()] : [];
        const allowed = Array.isArray(options) ? options : opts;
        Object.assign(spec, { type: 'string', options: allowed.map((o) => o._enumTitle), def: dv?._enumTitle ?? '' });
        read = () => allowed.find((o) => o._enumTitle === R.inputs[id]) ?? dv;
        break;
      }
      default: // string, text_area, symbol
        if (options && type !== 'text_area') Object.assign(spec, { type: 'string', options: options.map(String), def: String(dv ?? options[0]) });
        else Object.assign(spec, { type: 'text', def: dv === undefined || dv === null || Number.isNaN(dv) ? '' : String(dv) });
        read = () => R.inputs[id] ?? spec.def;
    }
    if (spec.type === 'color' && spec.def) spec.def = norm(spec.def);
    if (spec.type === 'int' || spec.type === 'float') { if (minval === undefined) delete spec.min; if (spec.max === undefined) delete spec.max; if (spec.step === undefined) delete spec.step; }
    if (spec.type === 'bool') spec.label = spec.label || id;
    this.inputs.push(spec);
    return read;
  }

  /** Color con la transparencia "transp" de Pine v4. */
  colorArg(colorNode, transpNode, S) {
    if (!colorNode) return null;
    const c = this.expr(colorNode, S);
    if (!transpNode) return (F) => norm(c(F));
    const t = this.expr(transpNode, S);
    return (F) => withTransp(c(F), t(F));
  }
}

// ---------- funciones especiales (salidas del script, inputs, request.*) ----------
const SPECIAL = new Map();
const sp = (name, fn) => SPECIAL.set(name, fn);

sp('indicator', function () { return () => NaN; });
sp('strategy', function () { return () => NaN; });
for (const k of ['input', 'input.int', 'input.float', 'input.bool', 'input.color', 'input.string', 'input.text_area', 'input.timeframe', 'input.session', 'input.source', 'input.symbol', 'input.price', 'input.time', 'input.enum'])
  sp(k, function (node, S, q) { return this.input(node, S, q === 'input' ? 'input' : q.slice(6)); });

sp('plot', function (node, S) {
  const R = this.R;
  const P = ['series', 'title', 'color', 'linewidth', 'style', 'trackprice', 'histbase', 'offset', 'join', 'editable', 'show_last', 'display', 'format', 'precision', 'force_overlay', 'transp'];
  const n = this.argNodes(P, node);
  const k = this.plots.length;
  const ce = (i) => (n[i] ? this.constEval(n[i]) : undefined);
  const style = ce(4) ?? 'style_line';
  const [type, step] = PLOT_TYPE[style] ?? ['line'];
  const title = ce(1);
  const display = ce(11);
  const spec = {
    id: `p${k}`, title: typeof title === 'string' ? title : `Plot ${k + 1}`, color: typeof ce(2) === 'string' ? ce(2) : null, width: ce(3) ?? 1, type, step: !!step,
    offset: ce(7) ?? 0, hidden: display === 'none' || display === 'data_window', forceOverlay: ce(14) === true, bridge: style === 'style_line' || style === 'style_stepline',
  };
  this.plots.push(spec);
  const ser = this.expr(n[0], S);
  const col = this.colorArg(n[2], n[15], S);
  const off = spec.offset;
  const ref = { _k: 'plot', k };
  return (F) => {
    const v = ser(F);
    if (R.mode !== 'main') return ref;
    const i = R.bi + off;
    if (i >= 0 && i < R.n) {
      R.out.pv[k][i] = typeof v === 'boolean' ? (v ? 1 : 0) : v === null ? NaN : v;
      if (col) R.out.pc[k][i] = col(F);
    }
    return ref;
  };
});

function shapeOut(kind) {
  return function (node, S) {
    const R = this.R;
    const P = kind === 'char'
      ? ['series', 'title', 'char', 'location', 'color', 'offset', 'text', 'textcolor', 'editable', 'size', 'show_last', 'display', 'format', 'precision', 'force_overlay', 'transp']
      : kind === 'arrow'
        ? ['series', 'title', 'colorup', 'colordown', 'offset', 'minheight', 'maxheight', 'editable', 'show_last', 'display', 'format', 'precision', 'force_overlay', 'transp']
        : ['series', 'title', 'style', 'location', 'color', 'offset', 'text', 'textcolor', 'editable', 'size', 'show_last', 'display', 'format', 'precision', 'force_overlay', 'transp'];
    const n = this.argNodes(P, node);
    const ce = (i) => (n[i] ? this.constEval(n[i]) : undefined);
    const ser = this.expr(n[0], S);
    if (kind === 'arrow') {
      const up = this.colorArg(n[2], n[13], S), dn = this.colorArg(n[3], n[13], S);
      const off = ce(4) ?? 0;
      return (F) => {
        const v = ser(F);
        if (R.mode !== 'main' || isna(v) || v === 0) return NaN;
        const c = v > 0 ? (up ? up(F) : norm('#4CAF50')) : (dn ? dn(F) : norm('#F23645'));
        R.out.shapes.push({ x: R.bi + off, loc: v > 0 ? 'belowbar' : 'abovebar', shape: v > 0 ? 'arrowup' : 'arrowdown', color: c, size: 'small' });
        return NaN;
      };
    }
    const shape = kind === 'char' ? 'char' : ce(2) ?? 'xcross';
    const ch = kind === 'char' ? String(ce(2) ?? '★') : null;
    const loc = ce(3) ?? 'abovebar';
    const col = this.colorArg(n[4], n[15], S);
    const off = ce(5) ?? 0;
    const text = n[6] ? this.expr(n[6], S) : null;
    const tcol = n[7] ? this.colorArg(n[7], null, S) : null;
    const size = ce(9) ?? (kind === 'char' ? 'small' : 'auto');
    const display = ce(11);
    if (display === 'none') return (F) => { ser(F); return NaN; };
    return (F) => {
      const v = ser(F);
      if (R.mode !== 'main') return NaN;
      const on = loc === 'absolute' ? !isna(v) && v !== false : T(v);
      if (!on) return NaN;
      const c = col ? col(F) : norm('#2962FF');
      if (!c) return NaN;
      const t = text ? text(F) : null;
      const tc = tcol ? tcol(F) : c;
      const x = R.bi + off;
      if (shape === 'labelup' || shape === 'labeldown') {
        R.out.shapeLabels.push({ x, y: loc === 'absolute' ? v : NaN, yloc: loc === 'absolute' ? 'price' : loc === 'belowbar' || loc === 'bottom' ? 'belowbar' : 'abovebar', style: shape === 'labelup' ? 'label_up' : 'label_down', color: c, textcolor: tc ?? '#ffffff', text: t ?? '', size: size === 'auto' ? 'small' : size });
        return NaN;
      }
      R.out.shapes.push({ x, loc, y: loc === 'absolute' ? v : undefined, shape, char: ch, color: c, text: t, textcolor: tc, size });
      return NaN;
    };
  };
}
sp('plotshape', shapeOut('shape'));
sp('plotchar', shapeOut('char'));
sp('plotarrow', shapeOut('arrow'));

function candleOut(isBar) {
  return function (node, S) {
    const R = this.R;
    const P = isBar ? ['open', 'high', 'low', 'close', 'title', 'color', 'editable', 'show_last', 'display', 'format', 'precision', 'force_overlay']
      : ['open', 'high', 'low', 'close', 'title', 'color', 'wickcolor', 'editable', 'show_last', 'bordercolor', 'display', 'format', 'precision', 'force_overlay'];
    const n = this.argNodes(P, node);
    const [o, h, l, c] = [0, 1, 2, 3].map((i) => this.expr(n[i], S));
    const col = n[5] ? this.colorArg(n[5], null, S) : null;
    const wick = !isBar && n[6] ? this.colorArg(n[6], null, S) : null;
    if (this.candles) return (F) => { o(F); h(F); l(F); c(F); return NaN; };
    this.candles = true;
    return (F) => {
      const v = { o: o(F), h: h(F), l: l(F), c: c(F) };
      if (R.mode !== 'main') return NaN;
      const cc = col ? col(F) : null;
      v.color = cc ?? (v.c >= v.o ? 'rgba(8,153,129,1)' : 'rgba(242,54,69,1)');
      v.wick = wick ? wick(F) ?? v.color : v.color;
      R.out.candles[R.bi] = v;
      return NaN;
    };
  };
}
sp('plotcandle', candleOut(false));
sp('plotbar', candleOut(true));

sp('hline', function (node, S) {
  const R = this.R;
  const P = ['price', 'title', 'color', 'linestyle', 'linewidth', 'editable', 'display'];
  const n = this.argNodes(P, node);
  const k = this.hlines++;
  const price = this.expr(n[0], S);
  const col = n[2] ? this.colorArg(n[2], null, S) : null;
  const style = n[3] ? this.constEval(n[3]) ?? 'style_dashed' : 'style_dashed';
  const width = (n[4] ? this.constEval(n[4]) : 1) ?? 1;
  const hidden = n[6] && this.constEval(n[6]) === 'none';
  const ref = { _k: 'hline', k };
  return (F) => {
    const p = price(F);
    if (R.mode === 'main') R.out.hl[k] = { price: p, color: col ? col(F) : 'rgba(120,123,134,1)', style: LINE_STYLE[style] ?? 'dashed', width, hidden };
    ref.price = p;
    return ref;
  };
});

sp('fill', function (node, S) {
  const R = this.R;
  const P = ['hline1', 'hline2', 'color', 'title', 'editable', 'show_last', 'fillgaps', 'display', 'transp'];
  const n = this.argNodes(P, node, 0, { plot1: 0, plot2: 1 });
  const a = this.expr(n[0], S), b = this.expr(n[1], S);
  let col;
  if (node.named.top_color || node.named.bottom_color) {
    const tc = this.colorArg(node.named.top_color ?? node.named.bottom_color, null, S);
    col = tc;
  } else col = n[2] ? this.colorArg(n[2], n[8], S) : () => 'rgba(41,98,255,0.1)';
  const k = this.fills++;
  return (F) => {
    const ra = a(F), rb = b(F);
    if (R.mode !== 'main') return NaN;
    let f = R.out.fl[k];
    if (!f) f = R.out.fl[k] = { a: ra, b: rb, colors: new Array(R.n).fill(null) };
    f.colors[R.bi] = col(F);
    return NaN;
  };
});

sp('bgcolor', function (node, S) {
  const R = this.R;
  const P = ['color', 'offset', 'editable', 'show_last', 'title', 'display', 'force_overlay', 'transp'];
  const n = this.argNodes(P, node);
  const col = this.colorArg(n[0], n[7], S);
  const off = (n[1] ? this.constEval(n[1]) : 0) ?? 0;
  const k = this.bgs++;
  return (F) => {
    const c = col(F);
    if (R.mode !== 'main' || !c || isTransparent(c)) return NaN;
    const i = R.bi + off;
    if (i < 0 || i >= R.n) return NaN;
    (R.out.bg[i] ??= [])[k] = c;
    return NaN;
  };
});

sp('barcolor', function (node, S) {
  const R = this.R;
  const P = ['color', 'offset', 'editable', 'show_last', 'title', 'display', 'transp'];
  const n = this.argNodes(P, node);
  const col = this.colorArg(n[0], n[6], S);
  const off = (n[1] ? this.constEval(n[1]) : 0) ?? 0;
  return (F) => {
    const c = col(F);
    if (R.mode !== 'main' || !c) return NaN;
    const i = R.bi + off;
    if (i >= 0 && i < R.n) R.out.barColor[i] = c;
    return NaN;
  };
});

const fillMsg = (msg, R) => String(msg ?? '').replace(/\{\{(\w+)\}\}/g, (m, k) => {
  const B = R.B;
  const v = { close: B.c, open: B.o, high: B.h, low: B.l, volume: B.v, time: new Date(B.t).toISOString(), ticker: R.ticker, interval: R.tfPine, exchange: R.prefix }[k];
  return v === undefined ? m : String(v);
});
sp('alertcondition', function (node, S) {
  const R = this.R;
  const n = this.argNodes(['condition', 'title', 'message'], node);
  const cond = this.expr(n[0], S);
  const title = (n[1] && this.constEval(n[1])) || `Alerta ${this.alertconds.length + 1}`;
  const msg = n[2] ? this.constEval(n[2]) : undefined;
  const id = `ac${this.alertconds.length}`;
  this.alertconds.push({ id, label: String(title) });
  return (F) => {
    if (T(cond(F)) && R.mode === 'main') R.out.events.push({ i: R.bi, id, text: fillMsg(msg ?? title, R) });
    return NaN;
  };
});
sp('alert', function (node, S) {
  const R = this.R;
  const n = this.argNodes(['message', 'freq'], node);
  const msg = this.expr(n[0], S);
  this.usesAlert = true;
  return (F) => {
    const m = msg(F);
    if (R.mode === 'main') R.out.events.push({ i: R.bi, id: 'alert', text: String(m) });
    return NaN;
  };
});

/** request.security / request.security_lower_tf */
function security(lower) {
  return function (node, S) {
    const R = this.R;
    const P = lower ? ['symbol', 'timeframe', 'expression', 'ignore_invalid_symbol', 'currency', 'ignore_invalid_timeframe', 'calc_bars_count']
      : ['symbol', 'timeframe', 'expression', 'gaps', 'lookahead', 'ignore_invalid_symbol', 'currency', 'calc_bars_count'];
    const n = this.argNodes(P, node);
    if (!n[2]) throw this.err('request.security necesita una expresión', node);
    const sym = this.expr(n[0], S), tf = this.expr(n[1], S), ex = this.expr(n[2], S);
    const gaps = !lower && n[3] && this.constEval(n[3]) === 'gaps_on';
    const look = !lower && n[4] && this.constEval(n[4]) === 'lookahead_on';
    const tupleLen = n[2].type === 'Tuple' ? n[2].items.length : 0;
    const pure = isPure(n[2], S);
    const naV = () => (tupleLen ? new Array(tupleLen).fill(NaN) : NaN);
    // lower_tf con tupla → una lista por elemento de la tupla
    const emptyL = () => (tupleLen ? Array.from({ length: tupleLen }, () => []) : []);
    const wrapL = (vals) => (tupleLen ? Array.from({ length: tupleLen }, (_, k) => vals.map((v) => (Array.isArray(v) ? v[k] : NaN))) : vals);
    const sid = this.site();
    return (F) => {
      const key = R.keyOf(sym(F), tf(F));
      if (key === null) return lower ? wrapL([ex(F)]) : ex(F);
      if (key === undefined) return lower ? emptyL() : naV();
      const rk = `${F.path}#${sid}`;
      if (R.mode === 'sec') {
        if (key !== R.secKey) return lower ? emptyL() : naV();
        const v = ex(F);
        let rec = R.rec.get(rk);
        if (!rec) { rec = []; R.rec.set(rk, rec); }
        rec[R.bi] = v;
        return lower ? wrapL([v]) : v;
      }
      R.usedKeys.add(key);
      if (!pure) R.impure.add(key);
      const d = R.sec.get(key);
      if (!d) { R.missing.add(key); return lower ? emptyL() : naV(); }
      if (pure) {
        // expresión que solo usa la vela (open, close, volume…): se evalúa directamente sobre las velas del otro TF
        const B0 = R.B;
        try {
          if (lower) {
            if (!d.from) return emptyL();
            const out = [];
            for (let j = d.from[R.bi], e = d.to[R.bi]; j < e; j++) { R.B = d.bars[j]; out.push(ex(F)); }
            return wrapL(out);
          }
          const map = look ? d.mapOn : d.map;
          const j = map[R.bi];
          if (j < 0) return naV();
          if (gaps && R.bi > 0 && map[R.bi - 1] === j) return naV();
          R.B = d.bars[j];
          return ex(F);
        } finally { R.B = B0; }
      }
      if (!d.rec) { R.missing.add(key); return lower ? emptyL() : naV(); }
      const rec = d.rec.get(rk);
      if (lower) {
        if (!rec || !d.from) return emptyL();
        const s = d.from[R.bi], e = d.to[R.bi];
        const out = [];
        for (let j = s; j < e; j++) { const v = rec[j]; if (v !== undefined) out.push(v); }
        return wrapL(out);
      }
      if (!rec) return naV();
      const map = look ? d.mapOn : d.map;
      const j = map[R.bi];
      if (j < 0) return naV();
      if (gaps && R.bi > 0 && map[R.bi - 1] === j) return naV();
      const v = rec[j];
      return v === undefined ? naV() : v;
    };
  };
}
sp('request.security', security(false));
sp('request.security_lower_tf', security(true));
for (const k of ['request.financial', 'request.quandl', 'request.dividends', 'request.earnings', 'request.splits', 'request.economic', 'request.seed', 'request.currency_rate'])
  sp(k, function () { return () => NaN; });
sp('__offset', function (node, S) {
  const R = this.R;
  const s = this.expr(node.args[0], S), k = this.expr(node.args[1], S);
  const sid = this.site();
  return (F) => { const v = s(F); let h = F.sites[sid]; if (!h) h = F.sites[sid] = []; h.push(v); const j = h.length - 1 - Math.floor(k(F)); return j >= 0 ? h[j] : NaN; };
});

// ---------- análisis de dependencias (para las pasadas de request.security) ----------
const SEC_FNS = new Set(['request.security', 'request.security_lower_tf', 'security']);
function visit(node, cb) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const x of node) visit(x, cb); return; }
  if (node.type) cb(node);
  for (const k in node) {
    if (k === 'line' || k === 'type') continue;
    const v = node[k];
    if (v && typeof v === 'object') visit(v, cb);
  }
}
function info(node) {
  const uses = new Set(), defs = new Set(), calls = new Set();
  let sec = false;
  const root = (n) => (n.type === 'Ident' ? n.name : n.type === 'Member' || n.type === 'Index' ? root(n.obj ?? n.e) : null);
  visit(node, (n) => {
    if (n.type === 'Ident') uses.add(n.name);
    else if (n.type === 'VarDecl') defs.add(n.name);
    else if (n.type === 'TupleDecl') n.names.forEach((x) => defs.add(x));
    else if (n.type === 'Assign') { const r = root(n.target); if (r) defs.add(r); }
    else if (n.type === 'For') defs.add(n.v);
    else if (n.type === 'Call') {
      const q = qualify(n.callee);
      if (q && SEC_FNS.has(q)) sec = true;
      if (n.callee.type === 'Ident') calls.add(n.callee.name);
      if (n.callee.type === 'Member') { calls.add(n.callee.name); const r = root(n.callee.obj); if (r) defs.add(r); }
      // los argumentos (arrays, objetos) pueden modificarse dentro de la llamada
      for (const a of n.args) { const r = root(a); if (r) defs.add(r); }
    }
  });
  return { uses, defs, calls, sec };
}
/** Marca qué sentencias globales hacen falta para calcular los request.security. null = todas. */
function sliceForSecurity(nodes, body) {
  const fninfo = new Map();
  for (const st of body) if (st.type === 'FuncDef') fninfo.set(st.name, info(st.body));
  // cierre transitivo de las funciones
  let changed = true;
  while (changed) {
    changed = false;
    for (const [, fi] of fninfo) {
      for (const c of fi.calls) {
        const g = fninfo.get(c);
        if (!g || g === fi) continue;
        const before = fi.uses.size + fi.defs.size + (fi.sec ? 1 : 0);
        g.uses.forEach((x) => fi.uses.add(x)); g.defs.forEach((x) => fi.defs.add(x)); if (g.sec) fi.sec = true;
        if (fi.uses.size + fi.defs.size + (fi.sec ? 1 : 0) !== before) changed = true;
      }
    }
  }
  const infos = nodes.map((st) => {
    const x = info(st);
    for (const c of x.calls) { const g = fninfo.get(c); if (g) { g.uses.forEach((u) => x.uses.add(u)); g.defs.forEach((d) => x.defs.add(d)); if (g.sec) x.sec = true; } }
    return x;
  });
  if (!infos.some((x) => x.sec)) return null;
  const keep = infos.map((x) => x.sec);
  const need = new Set();
  infos.forEach((x, i) => { if (keep[i]) x.uses.forEach((u) => need.add(u)); });
  changed = true;
  while (changed) {
    changed = false;
    infos.forEach((x, i) => {
      if (keep[i]) return;
      for (const d of x.defs) if (need.has(d)) { keep[i] = true; x.uses.forEach((u) => need.add(u)); changed = true; break; }
    });
  }
  return keep;
}

/** ¿La expresión depende solo de la vela actual (sin historial, estado ni variables)? */
function isPure(node, S) {
  switch (node.type) {
    case 'Num': case 'Str': case 'Bool': case 'Color': return true;
    case 'Ident': return !S.find(node.name) && (!!SERIES[node.name] || node.name === 'na');
    case 'Member': { const q = qualify(node); return !!q && CONSTS.has(q) && !S.find(rootName(node)); }
    case 'Tuple': return node.items.every((x) => isPure(x, S));
    case 'Unary': return isPure(node.e, S);
    case 'Binary': return isPure(node.l, S) && isPure(node.r, S);
    case 'Ternary': return isPure(node.cond, S) && isPure(node.a, S) && isPure(node.b, S);
    case 'Call': {
      const q = qualify(node.callee);
      if (!q || S.find(rootName(node.callee))) return false;
      if (!/^math\.(abs|max|min|round|floor|ceil|sign|sqrt|pow|log|exp|avg)$/.test(q) && !['nz', 'na', 'float', 'int'].includes(q)) return false;
      return node.args.every((x) => isPure(x, S)) && Object.values(node.named).every((x) => isPure(x, S));
    }
    default: return false;
  }
}

function parseColorish(node) { return node && (node.type === 'Color' || (node.type === 'Member' && /^color\./.test(qualify(node) ?? '')) || (node.type === 'Call' && /^color\./.test(qualify(node.callee) ?? ''))); }

function eq(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a === b;
  if (isna(a) && isna(b)) return true;
  return a === b;
}
function ne(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a === a && b === b && a !== b;
  return !eq(a, b);
}
function binop(op, a, b) {
  switch (op) {
    case '+': return typeof a === 'string' || typeof b === 'string' ? String(a) + String(b) : a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/': return b === 0 ? NaN : a / b;
    case '%': return b === 0 ? NaN : a % b;
    case '==': return eq(a, b);
    case '!=': return ne(a, b);
    case '<': return a < b;
    case '>': return a > b;
    case '<=': return a <= b;
    case '>=': return a >= b;
    case 'and': return T(a) && T(b);
    case 'or': return T(a) || T(b);
    default: return NaN;
  }
}
function kindOf(o) {
  if (Array.isArray(o)) return 'array';
  if (o instanceof Map) return 'map';
  if (typeof o === 'string') return 'str';
  if (typeof o === 'number') return 'math';
  if (o && typeof o === 'object') return o._k === 'point' ? 'chart.point' : o._k ?? o._t ?? 'object';
  return typeof o;
}
function matchType(o, t) {
  if (!t) return true;
  const n = t.name;
  if (Array.isArray(o)) return n === 'array' || t.arr;
  if (o instanceof Map) return n === 'map';
  if (o && typeof o === 'object') return o._t === n || o._k === n || (o._k === 'point' && n === 'chart.point');
  if (typeof o === 'string') return n === 'string';
  if (typeof o === 'number') return n === 'float' || n === 'int';
  if (typeof o === 'boolean') return n === 'bool';
  return false;
}

// ---------- ejecución ----------
function timeToIndex(bars, t, tfMs) {
  const n = bars.length;
  if (!n || isna(t)) return NaN;
  if (t >= bars[n - 1].t) return n - 1 + (t - bars[n - 1].t) / tfMs;
  if (t <= bars[0].t) return (t - bars[0].t) / tfMs;
  let lo = 0, hi = n - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (bars[m].t <= t) lo = m; else hi = m - 1; }
  const b = bars[lo], nx = bars[lo + 1];
  return lo + (nx ? (t - b.t) / (nx.t - b.t) : 0);
}

function securityMap(chartBars, chartTfMs, otherBars, otherTfMs) {
  const n = chartBars.length;
  const map = new Int32Array(n).fill(-1), on = new Int32Array(n).fill(-1);
  let j = -1, k = -1;
  for (let i = 0; i < n; i++) {
    const close = chartBars[i].t + chartTfMs;
    while (j + 1 < otherBars.length && otherBars[j + 1].t + otherTfMs <= close) j++;
    while (k + 1 < otherBars.length && otherBars[k + 1].t <= chartBars[i].t) k++;
    map[i] = j;
    on[i] = k;
  }
  if (n && otherBars.length) { const last = otherBars.length - 1; if (otherBars[last].t <= chartBars[n - 1].t + chartTfMs) map[n - 1] = Math.max(map[n - 1], last); }
  return { map, on };
}

/**
 * Compila el código Pine. Devuelve un def de indicador (o lanza PineError con la línea).
 * @param {string} source
 * @param {{id?:string, name?:string}} meta
 */
export function compilePine(source, meta = {}) {
  const ast = parse(source);
  if (ast.version < 3) throw new PineError(`Pine v${ast.version} no está soportado (usa v4, v5 o v6)`);
  const C = new Compiler(ast, meta);
  C.compileProgram();
  return buildDef(C, source, meta);
}

function buildDef(C, source, meta) {
  const R = C.R;
  const I = C.ind;
  const overlay = I.overlay;
  // inputs agrupados como en TradingView (cada grupo donde aparece por primera vez)
  const inputs = [];
  const groups = new Map();
  for (const inp of C.inputs) {
    if (!inp.group) { inputs.push(inp); continue; }
    let g = groups.get(inp.group);
    if (!g) { g = { header: { group: inp.group }, items: [] }; groups.set(inp.group, g); inputs.push(g); }
    g.items.push(inp);
  }
  const flat = [];
  for (const x of inputs) { if (x.header) { flat.push(x.header, ...x.items); } else flat.push(x); }
  if (flat.length && flat[0].group === undefined && groups.size) flat.unshift({ group: 'Entradas' });

  const plots = C.plots.map((p) => ({
    id: p.id, title: p.title, color: p.color ?? 'rgba(41,98,255,1)', width: p.width, type: p.type === 'line' ? undefined : p.type, step: p.step,
    pane: overlay ? false : !p.forceOverlay, hidden: p.hidden, bridge: p.bridge,
  }));
  const keysCache = new Map();
  const sigOf = (inputs, tf) => `${tf}|${JSON.stringify(inputs)}`;

  const alertEvents = [...C.alertconds];
  if (C.usesAlert) alertEvents.push({ id: 'alert', label: 'Cualquier llamada a alert()' });
  const id = meta.id ?? 'pine:script';

  const def = {
    id, isPine: true, source,
    title: I.title, shortTitle: I.shorttitle ?? I.title,
    overlay, paneCandles: !overlay && C.candles ? true : false,
    format: I.format, precision: I.precision, isStrategy: I.isStrategy, version: C.version,
    inputs: flat, plots, alertEvents,
    userPreset: {},
    autoscale: !overlay,
    requiredTimeframes(inputs, tf) { return [...(keysCache.get(sigOf(inputs, tf))?.keys() ?? [])]; },
    compute(env) {
      const sig = sigOf(env.inputs, env.tf);
      let keys = keysCache.get(sig) ?? new Map();
      let out;
      for (let attempt = 0; attempt < 3; attempt++) {
        out = run(C, env, keys);
        const used = out._used;
        const fresh = [...used].filter(([k, imp]) => !keys.has(k) || (imp && !keys.get(k))).map(([k]) => k);
        keys = new Map([...keys, ...used]);
        if (keysCache.size > 40) keysCache.clear();
        keysCache.set(sig, keys);
        // si apareció una temporalidad nueva y ya hay datos, se recalcula enseguida
        if (!fresh.length || !fresh.some((k) => env.series?.(k)?.length)) break;
      }
      out.needSeries = [...out._missing];
      delete out._used; delete out._missing;
      return out;
    },
    legend(i, bars, out, compact) {
      const prec = I.precision ?? (overlay ? autoPrec(bars[bars.length - 1]?.c) : 2);
      const f = (v) => (I.format === 'volume' ? compact(v) : I.format === 'percent' ? `${v.toFixed(prec)}%` : v.toLocaleString('es-CO', { minimumFractionDigits: prec, maximumFractionDigits: prec }));
      let s = '';
      for (const p of plots) {
        if (p.hidden) continue;
        const v = out.plots[p.id]?.[i];
        if (!Number.isFinite(v)) continue;
        const c = out.plotColors?.[p.id]?.[i] ?? out.baseColors?.[p.id] ?? p.color;
        s += `<b style="color:${c}">${f(v)}</b>`;
      }
      return s;
    },
  };
  return def;
}

const autoPrec = (p) => (!Number.isFinite(p) ? 2 : p >= 1000 ? 2 : p >= 10 ? 3 : p >= 1 ? 4 : p >= 0.01 ? 5 : 8);

/** Prepara el contexto R para una pasada sobre `bars`. */
function setup(C, env, bars, tf, mode) {
  const R = C.R;
  R.bars = bars;
  R.n = bars.length;
  R.tf = tf;
  R.tfMs = TF_MS[tf] ?? 60e3;
  R.tfPine = oursToPine(tf);
  R.tfSec = tfSeconds(R.tfPine);
  R.mode = mode;
  R.ctl = 0;
  R.G = new Frame(C.globalFn.n, '');
}

function run(C, env, keys) {
  const R = C.R;
  const bars = env.bars;
  const chartTf = env.tf;
  const symbol = env.symbol ?? 'BTCUSDT';
  // valores de inputs (por defecto + del usuario)
  const inputs = {};
  for (const inp of C.inputs) {
    let v = env.inputs?.[inp.id];
    if (v === undefined) v = inp.def;
    if (inp.numeric && typeof v === 'string') v = Number(v);
    inputs[inp.id] = v;
  }
  R.inputs = inputs;
  R.version = C.version;
  R.ticker = symbol.replace(/^\w+:/, '');
  R.prefix = /^CTX:/.test(symbol) ? 'TVC' : /^BYBIT:/.test(symbol) ? 'BYBIT' : 'BINANCE';
  R.tickerid = `${R.prefix}:${R.ticker}${R.prefix === 'TVC' ? '' : '.P'}`;
  R.symType = /^CTX:/.test(symbol) ? 'index' : 'crypto';
  R.mintick = env.mintick ?? autoTick(bars);
  R.tz = 'Etc/UTC';
  R.mainTfPine = oursToPine(chartTf);
  R.live = !!bars.length && bars[bars.length - 1].t + (TF_MS[chartTf] ?? 0) > Date.now();
  const chartSym = symbol;
  /** Clave de request.security: null = mismo contexto, undefined = no soportado. */
  R.keyOf = (sym, tf) => {
    const t = tf === '' || tf === undefined || tf === null || isna(tf) ? R.tf : pineToOurs(tf);
    if (!t) return undefined;
    const s = sym === undefined || sym === null || isna(sym) ? '' : String(sym);
    const same = !s || s === R.tickerid || s === R.ticker || s === chartSym || s === `${R.ticker}.P` || s === `${R.prefix}:${R.ticker}`;
    const key = same ? t : `${s}@${t}`;
    if (R.mode === 'sec') return key;
    return same && t === chartTf ? null : key;
  };

  // pasadas de otras temporalidades / símbolos
  const sec = new Map();
  for (const [key, impure] of keys) {
    const sb = env.series?.(key);
    if (!sb || !sb.length) continue;
    const tf = key.includes('@') ? key.split('@').pop() : key;
    const d = { bars: sb, rec: null };
    if (impure) {
      setup(C, env, sb, tf, 'sec');
      R.secKey = key;
      R.rec = new Map();
      R.pools = mkPools(C);
      try {
        for (let i = 0; i < R.n; i++) { R.bi = i; R.B = sb[i]; C.secMain(R.G); R.ctl = 0; }
      } catch (e) { e.message = `${e.message} [en ${key}]`; throw e; }
      d.rec = R.rec;
    }
    const otherMs = TF_MS[tf];
    const cMs = TF_MS[chartTf];
    if (otherMs < cMs) {
      d.from = new Int32Array(bars.length); d.to = new Int32Array(bars.length);
      let j = 0;
      for (let i = 0; i < bars.length; i++) {
        const t0 = bars[i].t, t1 = t0 + cMs;
        while (j < sb.length && sb[j].t < t0) j++;
        let e = j;
        while (e < sb.length && sb[e].t < t1) e++;
        d.from[i] = j; d.to[i] = e;
      }
    }
    const m = securityMap(bars, cMs, sb, otherMs);
    d.map = m.map; d.mapOn = m.on;
    sec.set(key, d);
  }

  // pasada principal
  setup(C, env, bars, chartTf, 'main');
  R.secKey = null;
  R.sec = sec;
  R.usedKeys = new Set();
  R.impure = new Set();
  R.missing = new Set();
  R.pools = mkPools(C);
  const n = bars.length;
  R.out = {
    pv: C.plots.map(() => new Float64Array(n).fill(NaN)), pc: C.plots.map(() => new Array(n).fill(undefined)),
    hl: [], fl: [], bg: new Array(n).fill(null), barColor: new Array(n).fill(null), shapes: [], shapeLabels: [], events: [], candles: C.candles ? new Array(n) : null,
  };
  for (let i = 0; i < n; i++) { R.bi = i; R.B = bars[i]; C.main(R.G); R.ctl = 0; }
  return finalize(C, bars, chartTf);
}

const mkPools = (C) => ({ line: new Pool(C.ind.maxLines), label: new Pool(C.ind.maxLabels), box: new Pool(C.ind.maxBoxes), linefill: new Pool(500), polyline: new Pool(C.ind.maxPolylines), table: new Pool(100) });
function autoTick(bars) {
  const p = bars.length ? bars[bars.length - 1].c : 1;
  let d = 0;
  for (const b of bars.slice(-50)) { const s = String(b.c); const k = s.includes('.') ? s.split('.')[1].length : 0; d = Math.max(d, k); }
  return d ? 10 ** -Math.min(d, 8) : p >= 1000 ? 0.1 : 0.01;
}

function finalize(C, bars, tf) {
  const R = C.R;
  const O = R.out;
  const n = bars.length;
  const tfMs = TF_MS[tf] ?? 60e3;
  const X = (x, xloc) => (xloc === 'bar_time' ? timeToIndex(bars, x, tfMs) : x);
  const out = { plots: {}, plotColors: {}, baseColors: {} };
  C.plots.forEach((p, k) => {
    out.plots[p.id] = O.pv[k];
    const cols = O.pc[k];
    let base, varies = false;
    for (let i = 0; i < n; i++) {
      const c = cols[i];
      if (c === undefined) continue;
      if (base === undefined) base = c;
      else if (c !== base) { varies = true; break; }
    }
    if (base !== undefined) out.baseColors[p.id] = base ?? 'rgba(0,0,0,0)';
    if (varies) out.plotColors[p.id] = cols.map((c) => (c === undefined ? undefined : c ?? 'rgba(0,0,0,0)'));
    else if (base === null) out.plotColors[p.id] = cols.map(() => 'rgba(0,0,0,0)');
  });
  out.hlines = O.hl.filter((h) => h && !h.hidden && Number.isFinite(h.price)).map((h) => ({ price: h.price, color: h.color, style: h.style }));
  // rellenos entre plots / hlines
  const seriesOf = (ref) => (ref?._k === 'plot' ? O.pv[ref.k] : ref?._k === 'hline' ? (O.hl[ref.k]?.price ?? ref.price) : null);
  out.fills = O.fl.filter(Boolean).map((f) => ({ a: seriesOf(f.a), b: seriesOf(f.b), colors: f.colors })).filter((f) => f.a !== null && f.b !== null);
  // fondo por capas
  let layers = 0;
  for (const b of O.bg) if (b) layers = Math.max(layers, b.length);
  out.bg = O.bg.map((b) => (b ? Array.from({ length: layers }, (_, k) => b[k] ?? null) : null));
  out.bgLayers = layers;
  out.barColor = O.barColor.some(Boolean) ? O.barColor : null;
  // dibujos
  const cssOr = (c, d) => (c === null || c === undefined || isna(c) ? d : c);
  out.lines = R.pools.line.list().map((o) => ({
    x1: X(o.x1, o.xloc), y1: o.y1, x2: X(o.x2, o.xloc), y2: o.y2, color: cssOr(o.color, 'rgba(0,0,0,0)'), width: o.width ?? 1, style: LINE_STYLE[o.style] ?? 'solid', extend: o.extend ?? 'none',
    arrow: /arrow/.test(o.style ?? '') ? o.style.replace('style_arrow_', '') : null,
  })).filter((l) => [l.x1, l.y1, l.x2, l.y2].every(Number.isFinite));
  for (const pl of R.pools.polyline.list()) {
    const pts = pl.points.map((p) => [X(pl.xloc === 'bar_time' ? p.time : p.index, pl.xloc), p.price]);
    if (pl.closed && pts.length > 2) pts.push(pts[0]);
    for (let i = 1; i < pts.length; i++) out.lines.push({ x1: pts[i - 1][0], y1: pts[i - 1][1], x2: pts[i][0], y2: pts[i][1], color: pl.color, width: pl.width, style: LINE_STYLE[pl.style] ?? 'solid', extend: 'none' });
  }
  const lab = (o) => ({
    x: X(o.x, o.xloc), y: o.y, text: o.text === null || o.text === undefined ? '' : String(o.text), yloc: o.yloc ?? 'price', style: LABEL_STYLE[o.style] ?? o.style ?? 'label_down',
    color: cssOr(o.color, 'rgba(0,0,0,0)'), textcolor: cssOr(o.textcolor, 'rgba(0,0,0,0)'), size: o.size === 'auto' ? 'normal' : o.size ?? 'normal',
    textalign: (o.textalign ?? 'align_center').replace('align_', ''), tooltip: o.tooltip,
  });
  out.labels = R.pools.label.list().map(lab).concat(O.shapeLabels).filter((l) => Number.isFinite(l.x) && (l.yloc !== 'price' || Number.isFinite(l.y)));
  out.boxes = R.pools.box.list().map((o) => ({
    left: X(o.left, o.xloc), right: X(o.right, o.xloc), top: o.top, bottom: o.bottom, bgcolor: cssOr(o.bgcolor, 'rgba(0,0,0,0)'), border_color: cssOr(o.border_color, 'rgba(0,0,0,0)'),
    border_width: o.border_width ?? 1, border_style: LINE_STYLE[o.border_style] ?? 'solid', extend: o.extend ?? 'none', text: o.text ? String(o.text) : '', text_color: cssOr(o.text_color, '#000'),
    text_size: o.text_size, text_halign: (o.text_halign ?? 'align_center').replace('align_', ''), text_valign: (o.text_valign ?? 'align_center').replace('align_', ''),
  })).filter((b) => [b.left, b.right, b.top, b.bottom].every(Number.isFinite));
  const lineOut = (o) => (o && o.alive !== false ? { x1: X(o.x1, o.xloc), y1: o.y1, x2: X(o.x2, o.xloc), y2: o.y2, extend: o.extend ?? 'none' } : null);
  out.linefills = R.pools.linefill.list().map((f) => ({ l1: lineOut(f.l1), l2: lineOut(f.l2), color: f.color })).filter((f) => f.l1 && f.l2 && f.color);
  out.shapes = O.shapes.filter((s) => s.x >= 0 && s.x < n);
  // tabla (la última visible)
  const tbls = R.pools.table.list();
  const tb = tbls[tbls.length - 1];
  if (tb) {
    const rows = [];
    for (let r = 0; r < tb.cells.length; r++) {
      const row = tb.cells[r];
      if (!row) continue;
      const cells = [];
      for (let c = 0; c < Math.max(row.length, tb.columns ?? 0); c++) {
        const x = row[c];
        cells.push(x ? { text: String(x.text ?? ''), color: x.color ?? '#000', bg: x.bg ?? tb.bgcolor ?? null } : { text: '', color: '#000', bg: tb.bgcolor ?? null });
      }
      rows.push(cells);
    }
    const sz = tb.cells.flat().find((x) => x && x.size && x.size !== 'auto')?.size ?? 'normal';
    out.table = { position: tb.position ?? 'top_right', size: { tiny: 'Tiny', small: 'Small', normal: 'Normal', large: 'Normal', huge: 'Normal' }[sz] ?? 'Normal', border: tb.border_color ?? 'transparent', rows };
  }
  out.events = O.events;
  if (O.candles) {
    const fallback = { o: NaN, h: NaN, l: NaN, c: NaN };
    out.pane = { candles: Array.from({ length: n }, (_, i) => O.candles[i] ?? fallback) };
  }
  out._used = new Map([...R.usedKeys].map((k) => [k, R.impure.has(k)]));
  out._missing = R.missing;
  return out;
}
