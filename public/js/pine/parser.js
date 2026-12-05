// Parser de Pine Script: líneas lógicas → árbol de sintaxis (AST).
import { lex, PineError } from './lexer.js';

const QUALIFIERS = new Set(['series', 'simple', 'const', 'input']);
const ASSIGN_OPS = new Set([':=', '+=', '-=', '*=', '/=', '%=']);

class Cursor {
  constructor(tokens, line) { this.t = tokens; this.i = 0; this.line = line; }
  peek(k = 0) { return this.t[this.i + k]; }
  next() { return this.t[this.i++]; }
  done() { return this.i >= this.t.length; }
  is(v, k = 0) { const x = this.t[this.i + k]; return !!x && (x.t === 'op' || x.t === 'kw') && x.v === v; }
  isId(k = 0) { const x = this.t[this.i + k]; return !!x && x.t === 'id'; }
  accept(v) { if (this.is(v)) { this.i++; return true; } return false; }
  expect(v) {
    if (!this.is(v)) this.fail(`se esperaba «${v}»${this.peek() ? ` y llegó «${this.peek().v}»` : ' al final de la línea'}`);
    return this.next();
  }
  ident() { if (!this.isId()) this.fail(`se esperaba un nombre${this.peek() ? ` y llegó «${this.peek().v}»` : ''}`); return this.next().v; }
  fail(msg) { throw new PineError(msg, this.peek()?.line ?? this.line, this.peek()?.col); }
}

export function parse(source) {
  const { version, lines } = lex(source);
  const p = new Parser(lines, version);
  const body = p.block(0);
  if (p.pos < lines.length) throw new PineError('sangría inesperada', lines[p.pos].line);
  return { type: 'Program', version, body };
}

class Parser {
  constructor(lines, version) { this.lines = lines; this.pos = 0; this.version = version; }

  /** Sentencias de un bloque con sangría `lvl`. */
  block(lvl) {
    const out = [];
    while (this.pos < this.lines.length) {
      const L = this.lines[this.pos];
      if (L.indent < lvl) break;
      if (L.indent > lvl) throw new PineError('sangría inesperada (usa múltiplos de 4 espacios)', L.line);
      out.push(this.statement(lvl));
    }
    return out;
  }

  /** Bloque hijo (sangría lvl+1); vacío es error. */
  childBlock(lvl, line) {
    if (this.pos >= this.lines.length || this.lines[this.pos].indent <= lvl) throw new PineError('falta el bloque sangrado', line);
    return this.block(lvl + 1);
  }

  statement(lvl) {
    const L = this.lines[this.pos++];
    const c = new Cursor(L.tokens, L.line);
    const line = L.line;
    const w0 = c.peek().t === 'id' ? c.peek().v : null;
    if (w0 === 'import') return { type: 'Import', line, text: L.tokens.slice(1).map((t) => t.v).join('') };
    if (w0 === 'export' && c.isId(1)) c.next();
    const w = c.peek().t === 'id' ? c.peek().v : null;
    if (w === 'type' && c.isId(1) && c.t.length - c.i === 2) return this.typeDef(c, lvl, line);
    if (w === 'enum' && c.isId(1) && c.t.length - c.i === 2) return this.enumDef(c, lvl, line);
    if (w === 'method' && c.isId(1) && c.is('(', 2)) { c.next(); return this.funcDef(c, lvl, line, true); }
    if (c.isId() && c.is('(', 1) && this.isFuncDef(c)) return this.funcDef(c, lvl, line, false);
    if (c.is('break')) return { type: 'Break', line };
    if (c.is('continue')) return { type: 'Continue', line };
    if (c.is('if') || c.is('for') || c.is('while') || c.is('switch')) {
      const s = this.blockExpr(c, lvl);
      return { type: 'ExprStmt', expr: s, line };
    }
    // [a, b] = expr
    if (c.is('[')) {
      const save = c.i;
      const names = this.tryTupleTarget(c);
      if (names && (c.is('=') || c.is(':='))) {
        const op = c.next().v;
        const init = this.rhs(c, lvl);
        return { type: 'TupleDecl', names, init, reassign: op === ':=', line };
      }
      c.i = save;
    }
    const decl = this.tryDecl(c, lvl, line);
    if (decl) return decl;
    // asignación: a := x / a.b += x
    const save = c.i;
    if (c.isId()) {
      const target = this.lvalue(c);
      if (target && c.peek() && c.peek().t === 'op' && ASSIGN_OPS.has(c.peek().v)) {
        const op = c.next().v;
        const value = this.rhs(c, lvl);
        return { type: 'Assign', target, op, value, line };
      }
    }
    c.i = save;
    const expr = this.expr(c);
    if (!c.done()) c.fail(`no se esperaba «${c.peek().v}»`);
    return { type: 'ExprStmt', expr, line };
  }

  isFuncDef(c) {
    let d = 0;
    for (let k = c.i + 1; k < c.t.length; k++) {
      const t = c.t[k];
      if (t.t !== 'op') continue;
      if (t.v === '(') d++;
      else if (t.v === ')') { d--; if (d === 0) return !!c.t[k + 1] && c.t[k + 1].v === '=>'; }
    }
    return false;
  }

  lvalue(c) {
    let node = { type: 'Ident', name: c.next().v, line: c.line };
    while (c.is('.') && c.isId(1)) { c.next(); node = { type: 'Member', obj: node, name: c.next().v, line: c.line }; }
    return node;
  }

  tryTupleTarget(c) {
    c.expect('[');
    const names = [];
    while (true) {
      if (!c.isId()) return null;
      names.push(c.next().v);
      if (c.accept(',')) continue;
      if (c.accept(']')) return names;
      return null;
    }
  }

  /** Tipo: float, array<float>, map<string,int>, float[], chart.point, MiTipo */
  tryType(c) {
    if (!c.isId()) return null;
    let name = c.next().v;
    while (c.is('.') && c.isId(1)) { c.next(); name += '.' + c.next().v; }
    let args = null;
    if (c.is('<')) {
      const save = c.i;
      c.next();
      args = [];
      let ok = true;
      while (true) {
        const t = this.tryType(c);
        if (!t) { ok = false; break; }
        args.push(t);
        if (c.accept(',')) continue;
        if (c.accept('>')) break;
        ok = false; break;
      }
      if (!ok) { c.i = save; args = null; }
    }
    let arr = false;
    if (c.is('[') && c.is(']', 1)) { c.next(); c.next(); arr = true; }
    return { name, args, arr };
  }

  tryDecl(c, lvl, line) {
    const save = c.i;
    let mode = null;
    if (c.is('var') || c.is('varip')) mode = c.next().v;
    while (c.isId() && QUALIFIERS.has(c.peek().v) && c.isId(1)) c.next();
    // con tipo: TYPE name =
    const s2 = c.i;
    const ty = this.tryType(c);
    if (ty && c.isId() && c.is('=', 1)) {
      const name = c.next().v;
      c.next();
      return { type: 'VarDecl', name, mode, vtype: ty, init: this.rhs(c, lvl), line };
    }
    c.i = s2;
    if (c.isId() && c.is('=', 1)) {
      const name = c.next().v;
      c.next();
      return { type: 'VarDecl', name, mode, vtype: null, init: this.rhs(c, lvl), line };
    }
    c.i = save;
    return null;
  }

  /** Lado derecho de = / := : expresión o if/switch/for/while en bloque. */
  rhs(c, lvl) {
    if (c.is('if') || c.is('switch') || c.is('for') || c.is('while')) return this.blockExpr(c, lvl);
    const e = this.expr(c);
    if (!c.done()) c.fail(`no se esperaba «${c.peek().v}»`);
    return e;
  }

  blockExpr(c, lvl) {
    const line = c.line;
    const kw = c.next().v;
    if (kw === 'if') {
      const cond = this.expr(c);
      if (!c.done()) c.fail(`no se esperaba «${c.peek().v}»`);
      const then = this.childBlock(lvl, line);
      let otherwise = null;
      if (this.pos < this.lines.length) {
        const L = this.lines[this.pos];
        if (L.indent === lvl && L.tokens[0].v === 'else' && L.tokens[0].t === 'kw') {
          this.pos++;
          const c2 = new Cursor(L.tokens, L.line);
          c2.next();
          if (c2.is('if')) otherwise = [{ type: 'ExprStmt', expr: this.blockExpr(c2, lvl), line: L.line }];
          else {
            if (!c2.done()) c2.fail('tras «else» va un bloque sangrado');
            otherwise = this.childBlock(lvl, L.line);
          }
        }
      }
      return { type: 'If', cond, then, otherwise, line };
    }
    if (kw === 'while') {
      const cond = this.expr(c);
      return { type: 'While', cond, body: this.childBlock(lvl, line), line };
    }
    if (kw === 'for') {
      if (c.is('[')) { // for [i, x] in arr
        c.next();
        const a = c.ident(); c.expect(','); const b = c.ident(); c.expect(']'); c.expect('in');
        const arr = this.expr(c);
        return { type: 'ForIn', index: a, item: b, arr, body: this.childBlock(lvl, line), line };
      }
      const v = c.ident();
      if (c.accept('in')) {
        const arr = this.expr(c);
        return { type: 'ForIn', index: null, item: v, arr, body: this.childBlock(lvl, line), line };
      }
      c.expect('=');
      const from = this.expr(c);
      c.expect('to');
      const to = this.expr(c);
      const step = c.accept('by') ? this.expr(c) : null;
      return { type: 'For', v, from, to, step, body: this.childBlock(lvl, line), line };
    }
    // switch
    const subject = c.done() ? null : this.expr(c);
    const cases = [];
    if (this.pos >= this.lines.length || this.lines[this.pos].indent <= lvl) throw new PineError('switch sin casos', line);
    while (this.pos < this.lines.length && this.lines[this.pos].indent === lvl + 1) {
      const L = this.lines[this.pos++];
      const c2 = new Cursor(L.tokens, L.line);
      let when = null;
      if (!c2.is('=>')) when = this.expr(c2);
      c2.expect('=>');
      let body;
      if (c2.done()) body = this.childBlock(lvl + 1, L.line);
      else {
        const st = this.inlineStmt(c2, lvl + 1, L.line);
        body = [st];
      }
      cases.push({ when, body });
    }
    return { type: 'Switch', subject, cases, line };
  }

  /** Sentencia en la misma línea tras => (expresión, asignación o declaración). */
  inlineStmt(c, lvl, line) {
    if (c.is('if') || c.is('switch') || c.is('for') || c.is('while')) return { type: 'ExprStmt', expr: this.blockExpr(c, lvl), line };
    const save = c.i;
    if (c.isId()) {
      const target = this.lvalue(c);
      if (c.peek() && c.peek().t === 'op' && ASSIGN_OPS.has(c.peek().v)) {
        const op = c.next().v;
        return { type: 'Assign', target, op, value: this.rhs(c, lvl), line };
      }
    }
    c.i = save;
    const d = this.tryDecl(c, lvl, line);
    if (d) return d;
    const e = this.expr(c);
    if (!c.done()) c.fail(`no se esperaba «${c.peek().v}»`);
    return { type: 'ExprStmt', expr: e, line };
  }

  funcDef(c, lvl, line, isMethod) {
    const name = c.ident();
    c.expect('(');
    const params = [];
    if (!c.is(')')) {
      while (true) {
        while (c.isId() && QUALIFIERS.has(c.peek().v) && c.isId(1)) c.next();
        let ptype = null;
        const save = c.i;
        const ty = this.tryType(c);
        if (ty && c.isId()) ptype = ty; else c.i = save;
        const pname = c.ident();
        let def = null;
        if (c.accept('=')) def = this.expr(c);
        params.push({ name: pname, ptype, def });
        if (c.accept(',')) continue;
        break;
      }
    }
    c.expect(')');
    c.expect('=>');
    let body;
    if (c.done()) body = this.childBlock(lvl, line);
    else body = [this.inlineStmt(c, lvl, line)];
    return { type: 'FuncDef', name, params, body, isMethod, line };
  }

  typeDef(c, lvl, line) {
    c.next();
    const name = c.ident();
    const fields = [];
    if (this.pos < this.lines.length && this.lines[this.pos].indent === lvl + 1) {
      while (this.pos < this.lines.length && this.lines[this.pos].indent === lvl + 1) {
        const L = this.lines[this.pos++];
        const c2 = new Cursor(L.tokens, L.line);
        if (c2.is('varip')) c2.next();
        while (c2.isId() && QUALIFIERS.has(c2.peek().v) && c2.isId(1)) c2.next();
        const ty = this.tryType(c2);
        const fname = c2.ident();
        let def = null;
        if (c2.accept('=')) def = this.expr(c2);
        fields.push({ name: fname, ftype: ty, def });
      }
    }
    return { type: 'TypeDef', name, fields, line };
  }

  enumDef(c, lvl, line) {
    c.next();
    const name = c.ident();
    const fields = [];
    while (this.pos < this.lines.length && this.lines[this.pos].indent === lvl + 1) {
      const L = this.lines[this.pos++];
      const c2 = new Cursor(L.tokens, L.line);
      const fname = c2.ident();
      let title = fname;
      if (c2.accept('=')) { const t = c2.next(); title = t.v; }
      fields.push({ name: fname, title });
    }
    return { type: 'EnumDef', name, fields, line };
  }

  // ---------- expresiones ----------
  expr(c) { return this.ternary(c); }

  ternary(c) {
    const cond = this.or(c);
    if (c.accept('?')) {
      const a = this.ternary(c);
      c.expect(':');
      const b = this.ternary(c);
      return { type: 'Ternary', cond, a, b, line: c.line };
    }
    return cond;
  }

  bin(c, sub, ops) {
    let l = sub.call(this, c);
    while (c.peek() && (c.peek().t === 'op' || c.peek().t === 'kw') && ops.includes(c.peek().v)) {
      const op = c.next().v;
      const r = sub.call(this, c);
      l = { type: 'Binary', op, l, r, line: c.line };
    }
    return l;
  }
  or(c) { return this.bin(c, this.and, ['or']); }
  and(c) { return this.bin(c, this.eq, ['and']); }
  eq(c) { return this.bin(c, this.rel, ['==', '!=']); }
  rel(c) { return this.bin(c, this.add, ['<', '>', '<=', '>=']); }
  add(c) { return this.bin(c, this.mul, ['+', '-']); }
  mul(c) { return this.bin(c, this.unary, ['*', '/', '%']); }

  unary(c) {
    if (c.is('-') || c.is('+') || c.is('not')) {
      const op = c.next().v;
      return { type: 'Unary', op, e: this.unary(c), line: c.line };
    }
    return this.postfix(c);
  }

  postfix(c) {
    let e = this.primary(c);
    while (true) {
      if (c.is('(')) {
        c.next();
        const args = [], named = {};
        if (!c.is(')')) {
          while (true) {
            if (c.isId() && c.is('=', 1)) { const k = c.next().v; c.next(); named[k] = this.expr(c); }
            else args.push(this.expr(c));
            if (c.accept(',')) continue;
            break;
          }
        }
        c.expect(')');
        e = { type: 'Call', callee: e, args, named, line: c.line };
      } else if (c.is('.') && c.isId(1)) {
        c.next();
        e = { type: 'Member', obj: e, name: c.next().v, line: c.line };
      } else if (c.is('<') && e.type === 'Member' && /^(new|from)/.test(e.name)) {
        const save = c.i;
        c.next();
        const targs = [];
        let ok = true;
        while (true) {
          const t = this.tryType(c);
          if (!t) { ok = false; break; }
          targs.push(t);
          if (c.accept(',')) continue;
          if (c.accept('>')) break;
          ok = false; break;
        }
        if (ok && c.is('(')) { e = { ...e, generic: targs }; continue; }
        c.i = save;
        break;
      } else if (c.is('[')) {
        c.next();
        const idx = this.expr(c);
        c.expect(']');
        e = { type: 'Index', e, idx, line: c.line };
      } else break;
    }
    return e;
  }

  primary(c) {
    const t = c.next();
    if (!t) c.fail('expresión incompleta');
    const line = t.line;
    switch (t.t) {
      case 'num': return { type: 'Num', v: t.v, int: t.int, line };
      case 'str': return { type: 'Str', v: t.v, line };
      case 'color': return { type: 'Color', v: t.v, line };
      case 'id': return { type: 'Ident', name: t.v, line };
      case 'kw':
        if (t.v === 'true' || t.v === 'false') return { type: 'Bool', v: t.v === 'true', line };
        if (t.v === 'if' || t.v === 'switch') { c.i--; c.fail(`«${t.v}» solo puede ir al inicio de una línea o tras = / :=`); }
        break;
      case 'op':
        if (t.v === '(') { const e = this.expr(c); c.expect(')'); return e; }
        if (t.v === '[') {
          const items = [];
          if (!c.is(']')) { while (true) { items.push(this.expr(c)); if (c.accept(',')) continue; break; } }
          c.expect(']');
          return { type: 'Tuple', items, line };
        }
        break;
    }
    c.i--;
    c.fail(`no se esperaba «${t.v}»`);
  }
}
