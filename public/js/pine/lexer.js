// Lexer de Pine Script (v4–v6): convierte el código en "líneas lógicas" con su sangría y sus tokens.
// Une las líneas partidas (paréntesis abiertos, sangría que no es múltiplo de 4, operador al final).

export class PineError extends Error {
  constructor(msg, line, col) {
    super(line ? `Línea ${line}: ${msg}` : msg);
    this.pineLine = line;
    this.col = col;
    this.raw = msg;
  }
}

// Palabras reservadas "duras". type/enum/method/import/export se reconocen por contexto (pueden ser nombres en v4).
const KEYWORDS = new Set(['if', 'else', 'for', 'to', 'by', 'in', 'while', 'break', 'continue', 'switch', 'var', 'varip',
  'and', 'or', 'not', 'true', 'false']);

const OPS = ['=>', ':=', '+=', '-=', '*=', '/=', '%=', '==', '!=', '<=', '>=', '+', '-', '*', '/', '%', '<', '>', '=', '?', ':', ',', '(', ')', '[', ']', '.'];

/** Operadores que, al final de una línea, indican que sigue en la siguiente. */
const TRAIL = new Set(['+', '-', '*', '/', '%', '==', '!=', '<', '>', '<=', '>=', '?', ':', ',', '(', '[', 'and', 'or', 'not', ':=', '+=', '-=', '*=', '/=', '=']);

/** Quita el comentario // de una línea respetando las cadenas. */
function stripComment(s) {
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '\\') { i++; continue; }
      if (ch === q) q = null;
    } else if (ch === '"' || ch === "'") q = ch;
    else if (ch === '/' && s[i + 1] === '/') return s.slice(0, i);
  }
  return s;
}

function tokenizeLine(text, lineNo, out) {
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t') { i++; continue; }
    const col = i + 1;
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] ?? ''))) {
      const m = /^(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)/.exec(text.slice(i));
      const s = m[0];
      out.push({ t: 'num', v: Number(s), int: !/[.eE]/.test(s), line: lineNo, col });
      i += s.length;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1, s = '';
      while (j < n && text[j] !== ch) {
        if (text[j] === '\\' && j + 1 < n) {
          const e = text[j + 1];
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          j += 2;
          continue;
        }
        s += text[j++];
      }
      if (j >= n) throw new PineError('cadena sin cerrar', lineNo, col);
      out.push({ t: 'str', v: s, line: lineNo, col });
      i = j + 1;
      continue;
    }
    if (ch === '#') {
      const m = /^#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_])/.exec(text.slice(i));
      if (!m) throw new PineError(`color no válido «${text.slice(i, i + 9)}»`, lineNo, col);
      out.push({ t: 'color', v: m[0], line: lineNo, col });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i));
      const w = m[0];
      out.push({ t: KEYWORDS.has(w) ? 'kw' : 'id', v: w, line: lineNo, col });
      i += w.length;
      continue;
    }
    const op = OPS.find((o) => text.startsWith(o, i));
    if (!op) throw new PineError(`carácter inesperado «${ch}»`, lineNo, col);
    out.push({ t: 'op', v: op, line: lineNo, col });
    i += op.length;
  }
}

/**
 * @returns {{version:number, lines:{indent:number, tokens:any[], line:number}[]}}
 */
export function lex(source) {
  const raw = String(source).replace(/\r\n?/g, '\n').split('\n');
  let version = 0;
  const lines = [];
  let cur = null;
  let depth = 0;
  for (let k = 0; k < raw.length; k++) {
    const lineNo = k + 1;
    const full = raw[k];
    const vm = /^\s*\/\/\s*@version\s*=\s*(\d+)/.exec(full);
    if (vm) { version = Number(vm[1]); continue; }
    const text = stripComment(full).replace(/\s+$/, '');
    if (!text.trim()) continue;
    let ind = 0;
    for (const ch of text) { if (ch === ' ') ind++; else if (ch === '\t') ind += 4; else break; }
    const toks = [];
    tokenizeLine(text, lineNo, toks);
    if (!toks.length) continue;
    const prevLast = cur?.tokens.at(-1);
    const cont = cur && (depth > 0 || ind % 4 !== 0 || (prevLast && prevLast.t !== 'str' && TRAIL.has(prevLast.v)));
    if (cont) cur.tokens.push(...toks);
    else {
      cur = { indent: ind / 4, tokens: toks, line: lineNo };
      lines.push(cur);
    }
    for (const t of toks) {
      if (t.t !== 'op') continue;
      if (t.v === '(' || t.v === '[') depth++;
      else if (t.v === ')' || t.v === ']') depth = Math.max(0, depth - 1);
    }
  }
  return { version: version || 1, lines };
}
