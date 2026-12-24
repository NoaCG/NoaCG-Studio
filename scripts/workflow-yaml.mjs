// READ A WORKFLOW FILE AS DATA, with node builtins only: the E2E plan job runs the capacity line
// (scripts/e2e-capacity.mjs) before any `npm ci`, so no YAML package is there to import.
//
// It reads the YAML that workflow files are written in: block maps and sequences at any
// indentation, flow `{}` and `[]`, quoted, plain and block scalars, comments. Every scalar comes
// back as a string and an empty value as null. What it does not read (anchors, aliases, tags,
// multi-document files, tabs) THROWS, so a caller never prices a file it misread.

/** `line` without a trailing comment: a `#` outside quotes, at the start or after a space. */
function uncomment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === '\\' && quote === '"') i++; else if (c === quote) quote = null; continue; }
    if ((c === '"' || c === "'") && (i === 0 || /[\s[{,:]/.test(line[i - 1]))) quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i).trimEnd();
  }
  return line.trimEnd();
}

const KEY = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s"'[\]{},#&*!|>%@`-][^#]*?|-[^\s#][^#]*?)\s*:(?:\s+(.*))?$/;
const unquote = (s) => (s[0] === '"' ? JSON.parse(s) : s[0] === "'" ? s.slice(1, -1).replace(/''/g, "'") : s);

/** The value of one flow or quoted text that starts at `text[at]`, and where it ends. */
function flow(text, at) {
  const skip = () => { while (/\s/.test(text[at] ?? '')) at++; };
  const scalar = (stop) => {
    const q = text[at];
    if (q === '"' || q === "'") {
      const m = (q === '"' ? /"(?:[^"\\]|\\.)*"/y : /'(?:[^']|'')*'/y);
      m.lastIndex = at;
      const got = m.exec(text);
      if (!got) throw new Error('unterminated quote');
      at = m.lastIndex;
      return unquote(got[0]);
    }
    // An expression may hold commas and brackets of its own.
    const from = at;
    while (at < text.length && !stop.test(text[at])) {
      if (text.startsWith('${{', at)) { const end = text.indexOf('}}', at); if (end < 0) throw new Error('unterminated expression'); at = end + 2; } else at++;
    }
    const got = text.slice(from, at).trim();
    if (/^[&*!]/.test(got)) throw new Error(`unsupported YAML: ${got}`);
    return got === '' || got === '~' || got === 'null' ? null : got;
  };
  const value = () => {
    skip();
    if (text[at] === '[') {
      const out = [];
      for (at++, skip(); text[at] !== ']'; skip()) {
        if (at >= text.length) throw new Error('unterminated [');
        out.push(value());
        skip();
        if (text[at] === ',') at++; else if (at < text.length && text[at] !== ']') throw new Error('expected , or ]');
      }
      at++;
      return out;
    }
    if (text[at] === '{') {
      const out = {};
      for (at++, skip(); text[at] !== '}'; skip()) {
        if (at >= text.length) throw new Error('unterminated {');
        const key = scalar(/[:,}]/);
        skip();
        if (text[at] === ':') { at++; out[key] = value(); } else out[key] = null;
        skip();
        if (text[at] === ',') at++; else if (at < text.length && text[at] !== '}') throw new Error('expected , or }');
      }
      at++;
      return out;
    }
    return scalar(/[,\]}]/);
  };
  const got = value();
  skip();
  return { got, end: at };
}

/** A workflow's text as plain objects, arrays and strings. Throws on YAML it does not read. */
export function parseWorkflow(source) {
  const raw = String(source ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const indentOf = (line) => line.search(/\S/);
  let at = 0;
  // `inline` is what is left of a line after `- `, read as if it stood on its own at that column.
  let inline = null;
  const peek = () => {
    if (inline) return inline;
    for (; at < raw.length; at++) {
      const text = uncomment(raw[at]);
      if (text.trim() === '') continue;
      if (/^\s*\t/.test(text)) throw new Error(`line ${at + 1}: a tab indents it`);
      if (/^(---|\.\.\.)/.test(text)) { if (text.trim() === '---' && raw.slice(0, at).every((l) => uncomment(l).trim() === '')) continue; throw new Error(`line ${at + 1}: more than one document`); }
      return { indent: indentOf(text), text: text.trim() };
    }
    return null;
  };
  const take = () => { if (inline) inline = null; at++; };

  /** A value written after `key:` or `- `, whose owner sits at `indent`. The line is not taken yet. */
  const valueOf = (rest, indent, inMap) => {
    const line = at + 1;
    if (rest === undefined || rest === '') {
      take();
      const next = peek();
      // A sequence may sit at its key's own indentation.
      if (next && (next.indent > indent || (inMap && next.indent === indent && /^-(\s|$)/.test(next.text)))) return node(next.indent);
      return null;
    }
    if (/^[|>]/.test(rest)) {
      if (!/^[|>][+-]?\d?[+-]?$/.test(rest)) throw new Error(`line ${line}: unreadable block scalar`);
      take();
      const body = [];
      for (; at < raw.length && (raw[at].trim() === '' || indentOf(raw[at]) > indent); at++) body.push(raw[at]);
      const cut = Math.min(...body.filter((l) => l.trim()).map(indentOf));
      return body.map((l) => l.slice(cut)).join(rest[0] === '|' ? '\n' : ' ').trimEnd();
    }
    if (/^[&*!]/.test(rest)) throw new Error(`line ${line}: unsupported YAML: ${rest}`);
    // Flow, quoted and plain values may run on over more indented lines.
    let text = rest;
    take();
    // Inside brackets the indentation means nothing, so the closing one may sit at the key's own.
    const more = () => { const next = peek(); if (!next || (next.indent <= indent && !/^[[{]/.test(rest))) return false; text += ` ${next.text}`; take(); return true; };
    if (/^["'[{]/.test(rest)) {
      for (;;) {
        try {
          const { got, end } = flow(text, 0);
          if (end !== text.length) throw new Error(`line ${line}: unexpected text after a value`);
          return got;
        } catch (e) { if (!/unterminated/.test(e.message) || !more()) throw e; }
      }
    }
    while (more()) { /* a folded plain scalar */ }
    return text === '~' || text === 'null' ? null : text;
  };

  const node = (indent) => {
    const first = peek();
    if (/^-(\s|$)/.test(first.text)) {
      const out = [];
      for (let next = first; next && next.indent === indent && /^-(\s|$)/.test(next.text); next = peek()) {
        const rest = next.text.slice(1).trimStart();
        if (rest && KEY.test(rest) && !/^[[{]/.test(rest)) {
          const column = indent + (next.text.length - rest.length);
          inline = { indent: column, text: rest };
          out.push(node(column));
        } else if (/^-(\s|$)/.test(rest)) {
          const column = indent + (next.text.length - rest.length);
          inline = { indent: column, text: rest };
          out.push(node(column));
        } else out.push(valueOf(rest, indent, false));
      }
      return out;
    }
    if (!KEY.test(first.text)) return valueOf(first.text, indent - 1, false);
    const out = {};
    for (let next = first; next && next.indent === indent; next = peek()) {
      const m = KEY.exec(next.text);
      if (!m) throw new Error(`line ${at + 1}: expected a key`);
      const key = unquote(m[1]);
      if (Object.hasOwn(out, key)) throw new Error(`line ${at + 1}: ${key} is there twice`);
      out[key] = valueOf(m[2], indent, true);
    }
    return out;
  };

  const first = peek();
  if (!first) return {};
  const doc = node(first.indent);
  if (peek()) throw new Error(`line ${at + 1}: indented less than the lines before it`);
  return doc;
}
