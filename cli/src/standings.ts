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

export function standingsProblem(data: Record<string, string>, table: ReturnType<typeof readStandings>): string | null {
  const normal = (text: string) => text.trim().replace(/\s+/g, ' ').toUpperCase();
  const match = (actual: string[], expected: string[]) =>
    actual.length === expected.length && actual.every((value, i) => normal(value) === normal(expected[i]));
  const expected = data.f2.split('\n').map((line, i) => {
    const [name, ...cells] = line.split('|');
    return { position: i + 1, name: name.trim(), cells };
  }).filter((row) => row.name);
  if (!match(table.columns, data.f3.split('|'))) return 'Show the supplied standings column headings in order.';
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
