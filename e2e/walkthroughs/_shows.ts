// The three shows the control walkthroughs run (docs/work-specs/show-control-surfaces/spec.md,
// "Measure"). Each is made the way an operator receives one: two are packs imported through the
// Productions page's import card, the sports show is built from the catalog through the same model
// calls the rundown's "+ Add" makes. Fixed content, so a later run measures the same show.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';

const repoFile = (file: string) => fileURLToPath(new URL(`../../${file}`, import.meta.url));
const readPack = (name: string) => JSON.parse(readFileSync(repoFile(`public/packs/${name}.noacgpack.json`), 'utf8'));


/** The routine show: an evening news rundown of 18 cues over the newsroom pack's six graphics. */
export const NEWS = {
  name: 'Evening News',
  cues: [
    ['Uutishuone opener', 'Opener', { f0: 'NEWS', f1: 'EVENING', f2: 'Monday 17 August' }],
    ['Uutishuone bug', 'Channel bug', { f0: 'N', f1: 'NEWS' }],
    ['Uutishuone headline', 'Headline: budget talks', { f0: 'Budget talks run into the night', f1: 'NEWS' }],
    ['Uutishuone name strap', 'Strap: Anna Virtanen, reporter', { f0: 'Anna Virtanen', f1: 'Reporter' }],
    ['Uutishuone name strap', 'Strap: Mikko Rantanen, professor', { f0: 'Mikko Rantanen', f1: 'Professor of economics' }],
    ['Uutishuone headline', 'Headline: rail strike', { f0: 'Rail strike called off', f1: 'NEWS' }],
    ['Uutishuone name strap', 'Strap: Sara Niemi, union chair', { f0: 'Sara Niemi', f1: 'Union chair' }],
    ['Uutishuone headline', 'Headline: hospital funding', { f0: 'Hospital funding agreed', f1: 'NEWS' }],
    ['Uutishuone name strap', 'Strap: Jari Laine, doctor', { f0: 'Jari Laine', f1: 'Chief physician' }],
    ['Uutishuone ticker', 'Ticker: headlines', {}],
    ['Uutishuone headline', 'Headline: local elections', { f0: 'Turnout up in local elections', f1: 'NEWS' }],
    ['Uutishuone name strap', 'Strap: Emma Koski, mayor', { f0: 'Emma Koski', f1: 'Mayor' }],
    ['Uutishuone headline', 'Headline: weather', { f0: 'Colder at the weekend', f1: 'WEATHER' }],
    ['Uutishuone name strap', 'Strap: Liisa Korhonen, meteorologist', { f0: 'Liisa Korhonen', f1: 'Meteorologist' }],
    ['Uutishuone headline', 'Headline: sport', { f0: 'Late winner in the cup', f1: 'SPORT' }],
    ['Uutishuone name strap', 'Strap: Pekka Salo, coach', { f0: 'Pekka Salo', f1: 'Head coach' }],
    ['Uutishuone name strap', 'Strap: Liisa Korhonen, anchor', { f0: 'Liisa Korhonen', f1: 'Anchor' }],
    ['Uutishuone endboard', 'Endboard', { f0: 'Thanks for watching', f1: 'news.example.com', f2: 'N' }],
  ] as const,
};

const FIRST = ['Aino', 'Leo', 'Sara', 'Eero', 'Liisa', 'Mikko', 'Anna', 'Jari', 'Emma', 'Pekka', 'Helmi', 'Ville'];
const LAST = ['Example', 'Sample', 'Virta', 'Koski', 'Laine', 'Niemi', 'Salo', 'Heino', 'Lahti', 'Mäki'];
const DISTRICTS = ['Helsinki', 'Uusimaa', 'Varsinais-Suomi', 'Satakunta', 'Häme', 'Pirkanmaa', 'Kaakkois-Suomi', 'Savo-Karjala', 'Vaasa', 'Oulu'];
const PARTIES = ['National Coalition', 'Social Democrats', 'Finns Party', 'Centre', 'Greens', 'Left Alliance'];

/** 120 candidates: twelve in each of ten districts, numbered 101 to 112 inside their district. */
export function electionCandidates() {
  const people = [];
  for (let d = 0; d < DISTRICTS.length; d += 1) {
    for (let n = 0; n < 12; n += 1) {
      const i = d * 12 + n;
      people.push({
        district: String(d + 1).padStart(2, '0'),
        candidate: 101 + n,
        name: `${FIRST[i % FIRST.length]} ${LAST[(i * 7 + d) % LAST.length]}`,
        affiliation: `${PARTIES[(i * 5 + d) % PARTIES.length]} · ${DISTRICTS[d]}`,
        color: '#2F6FD6',
        votes: 1000 + ((i * 7919) % 9000),
        status: 'Counting',
      });
    }
  }
  return people;
}

/** What the shows are set up with, from WALKTHROUGH_SETUP: nothing (the phase A receipts), `spare` (the
 *  election's rundown also ends in one cue for any candidate, which today's page can use too), or
 *  `dashboard` (that spare cue and an operator dashboard, docs/work-specs/operator-dashboards/spec.md). */
export const SETUP = (process.env.WALKTHROUGH_SETUP ?? '') as '' | 'spare' | 'dashboard';
export const SPARE = 'Any candidate';
const BOARD = SETUP === 'dashboard';

/** The election show: the rehearsal pack with 120 candidates and a 60-cue rundown (three standing
 *  cues, then the 57 candidates the night is planned around, district by district). */
export const ELECTION = { cues: 60, standing: ['Party totals', 'Count status', 'Headlines'] };
export const candidateLabel = (p: { name: string; affiliation: string }) => `${p.name}, ${p.affiliation.split(' · ')[1]}`;
/** The candidates the night is planned around: the first six (101 to 106) of every district, in
 *  district order, cut to 57 after the three standing cues, so districts 1 to 9 have six planned cues
 *  each and district 10 has three. The other 63 are in no cue, reachable only through a cue's
 *  candidate menu. */
const plannedCandidates = () => electionCandidates().filter((p) => p.candidate <= 106).slice(0, ELECTION.cues - ELECTION.standing.length);

/** The election rundown's labels, in order: what the pack installs and what the walkthrough reads. */
export const electionLabels = () => [...ELECTION.standing, ...plannedCandidates().map(candidateLabel)];

function electionPack() {
  const pack = readPack('election-rehearsal');
  pack.data.external.election.candidates.items = electionCandidates();
  const graphics: Record<string, string> = { 'Party totals': 'Party totals', 'Count status': 'Count bug', Headlines: 'Ticker' };
  pack.cues = [
    ...ELECTION.standing.map((label) => ({ graphic: graphics[label], label })),
    ...plannedCandidates().map((p) => ({ graphic: 'Candidate card', label: candidateLabel(p), selection: { v: 1, recipe: 'candidates', key: [p.district, p.candidate] } })),
    ...(SETUP ? [{ graphic: 'Candidate card', label: SPARE, selection: { v: 1, recipe: 'candidates', key: ['10', 112] } }] : []),
  ];
  // Handed over with the pack, by name, as an agent that builds the show would.
  if (BOARD) pack.dashboards = [{ name: 'Results', groups: [{ tiles: [...ELECTION.standing, SPARE].map((cue) => ({ cue })) }, { name: 'Candidates', tiles: [{ choice: [SPARE] }] }] }];
  return pack;
}

function newsPack() {
  const pack = readPack('uutishuone');
  pack.name = NEWS.name;
  for (const g of pack.graphics) delete g.cues;
  pack.cues = NEWS.cues.map(([graphic, label, values]) => ({ graphic, label, values: { ...values } }));
  if (BOARD) pack.dashboards = [{ name: 'Show', groups: [{ tiles: NEWS.cues.map(([, label]) => ({ cue: label })) }] }];
  return pack;
}

/** Write a pack where the run can hand it to the import card. */
function packFile(dir: string, name: string, pack: unknown): string {
  mkdirSync(dir, { recursive: true });
  const file = `${dir}/${name}.noacgpack.json`;
  writeFileSync(file, JSON.stringify(pack));
  return file;
}

/** Import a pack through the Productions page's card and land on its production page. */
async function importPack(page: Page, file: string): Promise<void> {
  await page.goto('/app#/home/productions');
  await page.getByTestId('import-pack-card').getByTestId('import-pack-file').setInputFiles(file);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('select-cue').first()).toBeVisible();
  await openBoard(page);
}

/** The set-up operator's uncounted press: the dashboard beside the rundown. */
async function openBoard(page: Page): Promise<void> {
  if (!BOARD) return;
  await page.getByTestId('look-dashboard').click();
  await expect(page.getByTestId('dashboard')).toBeVisible();
}

export async function openNews(page: Page, dir: string) {
  await importPack(page, packFile(dir, 'evening-news', newsPack()));
}
export async function openElection(page: Page, dir: string) {
  await importPack(page, packFile(dir, 'election-night', electionPack()));
}

/** The sports show: a pinned scorebug with live controls, player straps, a sponsor bug and the
 *  halftime card, 16 cues in match order. */
export const SPORTS = {
  name: 'Saturday Football',
  scorebug: 'Club Scorebug',
  graphics: { title: ['info-card', 0], scorebug: ['scoreboard', 'Club Scorebug'], strap: ['lower-third', 'House Strap'], sponsor: ['corner-bug', 0], halftime: ['results-board', 0] },
  cues: [
    ['title', 'Match title'],
    ['scorebug', 'Scorebug'],
    ['strap', 'Player: Mikko Laine (7)', 'Mikko Laine', 'Ashton United · 7'],
    ['strap', 'Player: Jari Koski (9)', 'Jari Koski', 'Ashton United · 9'],
    ['strap', 'Player: Eero Salo (1)', 'Eero Salo', 'Marske Town · 1'],
    ['strap', 'Player: Ville Niemi (10)', 'Ville Niemi', 'Marske Town · 10'],
    ['strap', 'Player: Pekka Heino (4)', 'Pekka Heino', 'Ashton United · 4'],
    ['strap', 'Player: Leo Lahti (11)', 'Leo Lahti', 'Marske Town · 11'],
    ['sponsor', 'Sponsor: first half'],
    ['halftime', 'Halftime stats'],
    ['sponsor', 'Sponsor: second half'],
    ['strap', 'Sub on: Aino Mäki (14)', 'Aino Mäki', 'Ashton United · 14'],
    ['strap', 'Sub on: Helmi Virta (17)', 'Helmi Virta', 'Marske Town · 17'],
    ['strap', 'Goal scorer', 'Jari Koski', 'Goal · 38 min'],
    ['halftime', 'Full time'],
    ['title', 'Sign off'],
  ] as const,
  /** The shortcuts the operator who set the show up gave the moments outside the order. */
  shortcuts: { 'Sponsor: first half': 'q', 'Halftime stats': 'w' } as Record<string, string>,
};

export async function openSports(page: Page): Promise<void> {
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(async (spec) => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const { formatTemplate } = await __noacgImport('/src/format/formatCode.ts');
    const m = await __noacgImport('/src/model/shows.ts');
    const { withDashboards, withPinnedGraphic } = await __noacgImport('/src/model/profile.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { useRouter } = await __noacgImport('/src/app/router.ts');
    const { show, error } = m.createShowNamedChecked(spec.name);
    if (error) throw new Error(error);
    const names: Record<string, string> = {};
    for (const [role, [category, pick]] of Object.entries(spec.graphics)) {
      const pool = variantsFor(category as never);
      const variant = typeof pick === 'number' ? pool[pick] : pool.find((v) => v.name === pick);
      if (!variant) throw new Error(`no ${category} ${pick}`);
      const draft = mergeDraft(initialDraft(), {
        variantId: variant.id,
        lines: variant.suggestedLines.map((l) => ({ ...l })),
        zone: null,
        logoEnabled: null,
        animation: { presetId: null, outPresetId: null },
        paletteId: null,
        customPalette: null,
        fontId: null,
      });
      const template = await formatTemplate(buildDraftTemplate(variant, draft));
      const added = m.addGraphicToShow(show.id, { ...template, name: variant.name });
      if (added.error) throw new Error(added.error);
      names[role] = variant.name;
    }
    const current = () => m.loadShows().find((s) => s.id === show.id)!;
    const sourceOf = (role: string) => current().graphics.find((g) => g.name === names[role])!.id;
    const cues = spec.cues.map(([role, label, name, title]) => ({ sourceId: sourceOf(role), label, ...(name ? { values: { f0: name, f1: title! } } : {}) }));
    const set = m.setShowCues(show.id, cues);
    if (set.error) throw new Error(set.error);
    for (const [label, key] of Object.entries(spec.shortcuts)) {
      const cue = current().cues!.find((c) => c.label === label)!;
      const bound = m.setCueShortcut(show.id, cue.id, key);
      if (bound.error) throw new Error(bound.error);
    }
    const pool = current().graphics.map((g) => g.name);
    m.setShowProfile(show.id, withPinnedGraphic(current().profile, names.scorebug, true, pool));
    if (spec.board) {
      const id = (label: string) => current().cues!.find((c) => c.label === label)!.id;
      const cue = (label: string) => ({ kind: 'cue' as const, id: id(label) });
      m.setShowProfile(show.id, withDashboards(current().profile, [{ id: 'board', name: 'Match', groups: [
        { name: '', tiles: [{ kind: 'live', id: sourceOf('scorebug') }] },
        { name: '', tiles: spec.board.map(cue) },
      ] }]));
    }
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    useRouter.getState().navigate({ view: 'production', id: show.id });
    await new Promise((resolve) => setTimeout(resolve));
  }, { name: SPORTS.name, graphics: SPORTS.graphics, cues: SPORTS.cues as unknown as [string, string, string?, string?][], shortcuts: SPORTS.shortcuts, board: BOARD ? ['Scorebug', 'Sponsor: first half', 'Halftime stats', 'Sponsor: second half', 'Goal scorer', 'Full time'] : null });
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.getByTestId('select-cue')).toHaveCount(SPORTS.cues.length);
  await openBoard(page);
}
