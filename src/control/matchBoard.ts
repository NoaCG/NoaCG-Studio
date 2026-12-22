// A graphic can describe match dependencies as data. The host never evaluates
// graphic code in its own document. Results are normal Studio fields.
type Fields = Record<string, string>;
type Spec = [string, string, string, string, string?];
export interface MatchBoardSpec {
  title: string;
  matches: Spec[];
}

export function readMatchBoard(js: string, fields: { field: string }[]): MatchBoardSpec | null {
  const line = js.match(/^\/\/ @noacg-dashboard ([^\r\n]+)/m)?.[1];
  if (!line || line.length > 8192) return null;
  try {
    const { version, title, matches } = JSON.parse(line);
    if (
      version !== 1 ||
      typeof title !== 'string' ||
      title.length > 60 ||
      !Array.isArray(matches) ||
      !matches.length ||
      matches.length > 32
    )
      return null;
    const ids = new Set(fields.map((f) => f.field));
    const validField = (f: string) => /^f\d+$/.test(f) && ids.has(f);
    const results = new Set<string>();
    const teams = new Set<string>();
    for (const [i, row] of matches.entries()) {
      if (
        !Array.isArray(row) ||
        row.length < 4 ||
        row.length > 5 ||
        row.some((x) => typeof x !== 'string' || !x.trim() || x.length > 48)
      )
        return null;
      const [, key, a, b, condition] = row;
      if (!validField(key) || results.has(key) || a === b) return null;
      results.add(key);
      for (const source of [a, b]) {
        if (validField(source)) teams.add(source);
        else if (!/^[WL][1-9]\d*$/.test(source) || Number(source.slice(1)) > i) return null;
      }
      if (condition && (!/^[1-9]\d*[AB]$/.test(condition) || Number(condition.slice(0, -1)) > i)) return null;
    }
    if ([...teams].some((f) => results.has(f))) return null;
    return { title, matches };
  } catch {
    return null;
  }
}

interface Match {
  key: string;
  name: string;
  available: boolean;
  a: string;
  b: string;
  result: string;
  winner: string;
  loser: string;
}

export function matchRows(spec: MatchBoardSpec, data: Fields): Match[] {
  const rows: Match[] = [];
  function source(ref: string) {
    if (ref.startsWith('f')) return data[ref]?.trim() || '';
    return rows[Number(ref.slice(1)) - 1][ref.startsWith('W') ? 'winner' : 'loser'];
  }
  for (const [name, key, left, right, condition] of spec.matches) {
    const available = !condition || rows[Number(condition.slice(0, -1)) - 1].result === condition.slice(-1);
    const a = available ? source(left) : '';
    const b = available ? source(right) : '';
    const result = a && b && ['A', 'B'].includes(data[key]) ? data[key] : '';
    rows.push({
      name,
      key,
      available,
      a,
      b,
      result,
      winner: !result ? '' : result === 'A' ? a : b,
      loser: !result ? '' : result === 'A' ? b : a,
    });
  }
  return rows;
}

// Stable field ids, never display labels. Repeated presses are idempotent.
// Corrections invalidate only descendants, including conditional reset matches.
export function matchDecision(spec: MatchBoardSpec, data: Fields, key: string, side: 'A' | 'B' | '') {
  const rows = matchRows(spec, data);
  const target = rows.find((row) => row.key === key);
  if (!target?.a || !target.b || target.result === side) return null;
  const patch: Fields = { [key]: side };
  const affected = new Set<number>();
  const cleared: string[] = [];
  for (const [i, [name, field, a, b, condition]] of spec.matches.entries()) {
    if (field === key) {
      affected.add(i + 1);
      continue;
    }
    if (
      ![a, b].some((s) => !s.startsWith('f') && affected.has(Number(s.slice(1)))) &&
      !(condition && affected.has(Number(condition.slice(0, -1))))
    )
      continue;
    affected.add(i + 1);
    if (data[field]) {
      patch[field] = '';
      cleared.push(name);
    }
  }
  return { patch, cleared };
}
