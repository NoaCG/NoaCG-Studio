// The standings contract in src/templates/competition/results/shared.ts uses
// f2 for Team | value | ... lines and f3 for their column labels. Position is
// the original line number, even when a team loses its name.
const rows = [
  'Hilltown | 12 | 4 | 2 | 40',
  'Bay City | 11 | 3 | 4 | 36',
  'West Park | 9 | 5 | 4 | 32',
  'East Vale | 8 | 2 | 8 | 26',
  'Lakeside | 6 | 6 | 6 | 24',
];

export function standingsCases(sample: Record<string, string>) {
  const withNames = (keep: (position: number) => boolean) => ({
    ...sample,
    f2: rows.map((row, i) => keep(i + 1) ? row : row.slice(row.indexOf('|'))).join('\n'),
    f3: 'W | D | L | PTS',
  });
  return {
    'standings-complete': withNames(() => true),
    'standings-missing-third': withNames((position) => position !== 3),
    'standings-no-names': withNames(() => false),
  };
}

function editorialRows(value: string) {
  const clubs = ['Atlético de San Cristóbal', 'Union', 'Riverside Athletic Club', 'St. Anne’s United', 'Étoile Saint-Martin'];
  return value.split('\n').map((line, i) => {
    const split = line.indexOf('|');
    return clubs[i] && split > 0 && line.slice(0, split).trim() ? `${clubs[i]} ${line.slice(split)}` : line;
  }).join('\n');
}

/** Custom graphics have no standard cells to measure. Show the reviewer what remains
 *  when names disappear from a single list of labels followed by several figures. */
export function tableNameCases(sample: Record<string, string>, key: string) {
  const lines = sample[key].trim().split('\n');
  const width = lines[0].split('|').length;
  if (lines.length < 3 || width < 3 || !lines.every((line) => {
    const [label, ...cells] = line.split('|');
    return label.trim() && cells.length === width - 1 && cells.every((cell) => /^[+−-]?\d+(?:[.,]\d+)?%?$/.test(cell.trim()));
  })) return {};
  const omit = (all: boolean) => lines.map((line, i) => all || i === 2 ? line.slice(line.indexOf('|')) : line).join('\n');
  return {
    'missing-third': { ...sample, [key]: omit(false) },
    'no-names': { ...sample, [key]: omit(true) },
    editorial: { ...sample, [key]: editorialRows(sample[key]) },
  };
}

/** Keep the production's column order, figures and any extra cells such as team colours. */
export function editorialTable(sample: Record<string, string>) {
  return {
    ...sample,
    ...('f0' in sample ? { f0: 'International Clubs Championship' } : {}),
    ...('f1' in sample ? { f1: 'Northern Conference · Provisional standings' } : {}),
    f2: editorialRows(sample.f2),
  };
}

/** Free text is a live control. Test a second, explicitly supported set of labels or
 *  make this a show setting. Column names and their number are up to the production. */
export function headingControlProblem(configured = '', example?: string) {
  const labels = (s: string) => s.split('|').map((label) => label.trim());
  const current = labels(configured);
  const other = labels(example ?? '');
  if (other.length === current.length && other.every(Boolean) && other.some((s, i) => s !== current[i])) return null;
  return 'Standings column headings (f3) are editable. Set f3 to hidden for show settings or supply a second supported set of labels for the same columns in the f3 entry of your --stress file.';
}

/** Runs in the graphic's page. Read the visible cells, never the hidden data fields. */
export function readStandings() {
  const visible = (el: HTMLElement) => {
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.left < innerWidth && r.top < innerHeight;
  };
  const texts = (root: ParentNode, selector: string) =>
    Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(visible).map((el) => el.innerText);
  const body = document.getElementById('results-board-rows');
  const rows = Array.from(body?.querySelectorAll<HTMLElement>('.results-board-row') ?? []);
  return {
    columns: texts(document, '#results-board-columns .results-board-col'),
    cellCount: body ? texts(body, '.results-board-cell').length : 0,
    rows: rows.filter(visible).map((row) => ({
      ranks: texts(row, '.results-board-row-index'),
      names: texts(row, '.results-board-row-name'),
      cells: texts(row, '.results-board-cell'),
    })),
  };
}

export function standingsProblem(data: Record<string, string>, table: ReturnType<typeof readStandings>, headingsOnly = false): string | null {
  const normal = (text: string) => text.trim().replace(/\s+/g, ' ').toUpperCase();
  const match = (actual: string[], expected: string[]) =>
    actual.length === expected.length && actual.every((value, i) => normal(value) === normal(expected[i]));
  if (!match(table.columns, data.f3.split('|'))) return 'Show the supplied standings column headings in order.';
  if (headingsOnly) return null;
  const expected = data.f2.split('\n').map((line, i) => {
    const [name, ...cells] = line.split('|');
    return { position: i + 1, name: name.trim(), cells };
  }).filter((row) => row.name);
  if (table.rows.length !== expected.length) return `Show only the ${expected.length} named teams. Omit an unnamed row and its statistics.`;
  if (table.cellCount !== expected.length * table.columns.length) return 'Show a complete set of statistics for each named team only.';
  for (const [i, team] of expected.entries()) {
    const row = table.rows[i];
    if (!match(row.names, [team.name]) || row.ranks.length !== 1 || Number(row.ranks[0]) !== team.position) {
      return `Keep ${team.name} at position ${team.position}. Do not renumber teams after an unnamed row.`;
    }
    if (!match(row.cells, team.cells)) return `Keep the supplied statistics with ${team.name} at position ${team.position}.`;
  }
  return null;
}
