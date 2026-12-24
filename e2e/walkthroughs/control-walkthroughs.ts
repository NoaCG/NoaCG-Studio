// THE CONTROL WALKTHROUGHS: the before and after receipt for phase A of
// docs/work-specs/show-control-surfaces/spec.md ("Measure", from issue #3604). Not a spec of any suite:
// run it through the job queue with e2e/walkthroughs/walkthrough.config.ts, unchanged before and
// after each phase A step, and commit the receipt it writes as that step's evidence.
//
// Three shows, each run by two operators at 1366x768 and 1920x1080:
// - a routine rundown show (Evening News, 18 cues);
// - an election night (60 cues, 120 candidates, 63 of them in no cue);
// - a sports show (a pinned scorebug with live controls, player straps, sponsor and halftime).
// The operator who set the show up knows its order and uses the keyboard and the shortcuts they
// gave. A second operator opens the same production cold and uses what is on screen: buttons and
// visible fields, none of the keys a person has to know. Every task starts from a prepared state (a
// planned cue selected, things on air) and counts presses, pointer moves and scrolls through
// ./_operator.ts, from the request to the right graphic up on PROGRAM, and from there back to the
// planned rundown. A slip is a selection or a prepared edit the page lost or changed against the
// operator's intent.
//
// PHASE A'S WAYS ARE ALREADY HERE. Each helper below takes the way phase A adds when the page offers
// it, by the names the spec gives (a pinned chip with Play and Out, Out on a pinned live-controls
// block, the rundown's find box, "Pin cue" in a cue's menu), and today's way when it does not. So
// the script runs unchanged before and after each step, and each task records which way it took.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { settleDurableWrites, awaitDurableReady } from '../_durable';
import { Operator, expectDown, expectUp, rowOf, selectOf, selectedLabel, type TaskResult } from './_operator';
import { NEWS, SETUP, SPARE, SPORTS, electionCandidates, electionLabels, openElection, openNews, openSports } from './_shows';

const OUT = process.env.WALKTHROUGH_OUT ?? fileURLToPath(new URL('../../walkthrough-output/', import.meta.url));
const SIZES = [
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
] as const;
type Size = (typeof SIZES)[number];
type Who = 'set it up' | 'second operator';
const WHO: Who[] = ['set it up', 'second operator'];

interface Fold {
  control: string;
  above: boolean;
  /** Pixels below the fold the control's bottom edge sits, 0 when it fits. */
  below: number;
}
interface Run {
  show: string;
  /** Distinct moments outside the planned order the show's tasks needed one press for. */
  triggers?: number;
  size: string;
  operator: Who;
  tasks: TaskResult[];
  fold: Fold[];
  rowsInView: string;
}
const runs: Run[] = [];
/** How many walkthrough tests this file declares: a receipt is complete when each wrote its part. */
let declared = 0;

test.beforeEach(async ({ page }) => {
  const consent = page.getByTestId('analytics-consent');
  await page.addLocatorHandler(consent, () => consent.getByRole('button', { name: 'No thanks' }).click());
});

// ── Phase A's ways, by the spec's names (absent today) ───────────────────────────────────────

const chip = (page: Page, label: string) => page.getByTestId('pin-strip').getByTestId('pin-chip').filter({ hasText: label });
const findBox = (page: Page) => page.getByTestId('rundown-find');
const blockOut = (page: Page, graphic: string) => page.locator(`[data-testid="live-block"][data-graphic="${graphic}"]`).getByTestId('live-block-out');
/** A dashboard's key for a cue: one button that takes it or takes it off. */
const boardKey = (page: Page, label: string) => page.getByTestId('dashboard').locator('.pd-key').filter({ hasText: label }).getByTestId('dashboard-key');
const offered = async (locator: Locator) => (await locator.count()) > 0;

/** A set-up act, uncounted: pin a cue from its ⋯ menu. Says whether the page offered "Pin cue". */
async function pinCue(page: Page, label: string): Promise<boolean> {
  await rowOf(page, label).getByTestId('cue-menu').click();
  const item = page.getByRole('menuitem', { name: /^Pin cue$/ });
  const offeredHere = (await item.count()) > 0;
  if (offeredHere) await item.click();
  else await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  return offeredHere;
}

// ── The operator's moves ─────────────────────────────────────────────────────────────────────

interface Plan {
  /** The cue the operator has prepared and means to come back to. */
  planned: string | null;
  /** The selection has left it (said once, until the operator is back). */
  left?: boolean;
}

/** Select a cue: point at it, or, when it is out of view and the rundown has a find box, find it:
 *  type, Down through the matches to the one asked for, Enter (which selects, never airs). */
async function select(op: Operator, page: Page, plan: Plan, label: string, query: string, slips: string[]) {
  const row = selectOf(page, label);
  if (!(await op.inView(row)) && (await offered(findBox(page)))) {
    op.way('find');
    if (op.pointerOnly) await op.click(findBox(page));
    else await op.key('/');
    await op.typeKeys(query);
    const active = page.getByTestId('rundown-find-match').and(page.locator('[aria-current="true"]'));
    for (let i = 0; i < 30 && !(await offered(active.filter({ hasText: label }))); i += 1) await op.key('ArrowDown');
    await op.key('Enter');
  } else {
    await op.click(row);
  }
  if (plan.planned && label !== plan.planned && !plan.left) {
    slips.push(`the selection left the planned cue ${plan.planned}`);
    plan.left = true;
  }
  expect(await selectedLabel(page)).toBe(label);
}

/** Put a cue on air: its pinned chip, the operator's shortcut, or select it and Take. */
async function air(op: Operator, page: Page, plan: Plan, label: string, slips: string[], opts: { query?: string; shortcut?: string } = {}) {
  op.decide();
  if (await offered(boardKey(page, label))) {
    op.way('dashboard key');
    await op.click(boardKey(page, label));
  } else if (await offered(chip(page, label))) {
    op.way('pin chip');
    await op.click(chip(page, label).getByTestId('pin-play'));
  } else if (opts.shortcut && !op.pointerOnly) {
    op.way('shortcut');
    await op.key(opts.shortcut);
  } else {
    await select(op, page, plan, label, opts.query ?? label, slips);
    if (op.pointerOnly) await op.click(page.getByTestId('verb-take'));
    else await op.key(' ');
  }
  await expectUp(page, label);
}

/** Take a cue off: its pinned live-controls block's Out (where the hand already is for that
 *  graphic), its pinned chip's Out, or select it and Out. */
async function off(op: Operator, page: Page, plan: Plan, label: string, slips: string[], opts: { graphic?: string; query?: string } = {}) {
  op.decide();
  if (opts.graphic && (await offered(blockOut(page, opts.graphic)))) {
    op.way('pinned block Out');
    await op.click(blockOut(page, opts.graphic));
  } else if (await offered(boardKey(page, label))) {
    op.way('dashboard key');
    // A second press within 0.7 s of the first is taken as one press; no person is that fast here.
    await page.waitForTimeout(750);
    await op.click(boardKey(page, label));
  } else if (await offered(chip(page, label))) {
    op.way('pin chip');
    await op.click(chip(page, label).getByTestId('pin-out'));
  } else {
    if ((await selectedLabel(page)) !== label) await select(op, page, plan, label, opts.query ?? label, slips);
    if (op.pointerOnly) await op.click(page.getByTestId('verb-out'));
    else await op.key('0');
  }
  await expectDown(page, label);
}

/** Put one candidate on air from the dashboard: pick them from its list (which stages), then the spare
 *  candidate cue's key. The planned cue is not touched. */
async function airChoice(op: Operator, page: Page, who: { name: string; district: string; candidate: number }) {
  const item = page.getByTestId('choice-item').filter({ hasText: `${who.name} · ${who.district} ${who.candidate}` });
  op.way('dashboard choice');
  op.decide(2);
  if (!(await offered(item)) || !(await op.inView(item))) {
    await op.click(page.getByTestId('choice-find'));
    await op.typeKeys(who.name.toLowerCase());
  }
  await op.click(item);
  // A spare cue that is up already gets the new person by Update all; its key would take it off.
  const update = page.getByTestId('choice-update');
  await op.click((await update.isEnabled()) ? update : boardKey(page, SPARE));
  await expectUp(page, SPARE);
  await expect(page.getByTestId('choice-open')).toContainText(`${who.name} · ${who.district} ${who.candidate} ●`);
}

/** Back to the planned cue, if the selection left it. */
async function back(op: Operator, page: Page, plan: Plan, slips: string[], query?: string) {
  if (!plan.planned || (await selectedLabel(page)) === plan.planned) return;
  op.decide();
  await select(op, page, plan, plan.planned, query ?? plan.planned, slips);
  plan.left = false;
}

/** Walk the rundown in order: Down and Space, or point and Take. FOCUS: a clicked row leaves its
 *  select button focused, and the playout keys take Space from there (measured: Space on a focused
 *  row airs it), so the keyboard operator's Space is the page's Take, not the button's. */
async function runInOrder(op: Operator, page: Page, labels: readonly string[]) {
  op.decide();
  for (const [i, label] of labels.entries()) {
    if (i === 0 || op.pointerOnly) await op.click(selectOf(page, label));
    else await op.key('ArrowDown');
    if (op.pointerOnly) await op.click(page.getByTestId('verb-take'));
    else await op.key(' ');
    await expectUp(page, label);
  }
}

// ── Set-up and reading ───────────────────────────────────────────────────────────────────────

async function begin(page: Page, size: Size, who: Who) {
  await page.setViewportSize(size);
  return new Operator(page, who === 'second operator');
}

/** The second operator comes to a production somebody else set up: a cold open of the same page. */
async function handOver(page: Page) {
  // The set-up's writes (the import, any pins) land on disk before the page is torn down.
  await settleDurableWrites(page);
  await page.reload();
  await awaitDurableReady(page);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('select-cue').first()).toBeVisible();
}

/** Uncounted preparation: select a cue and take it, as before the walk began. */
async function prepareUp(page: Page, label: string) {
  await page.getByTestId('select-cue').filter({ hasText: label }).first().click();
  await page.getByTestId('verb-take').click();
  await expectUp(page, label);
}

/** Is each essential control fully on screen with nothing scrolled? Read before any task. */
async function fold(page: Page, controls: Record<string, string>): Promise<{ fold: Fold[]; rowsInView: string }> {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    for (const el of document.querySelectorAll<HTMLElement>('*')) if (el.scrollTop) el.scrollTop = 0;
  });
  const height = page.viewportSize()!.height;
  const fold: Fold[] = [];
  for (const [control, selector] of Object.entries(controls)) {
    const box = await page.locator(selector).first().boundingBox();
    const below = box ? Math.max(0, Math.ceil(box.y + box.height - height)) : height;
    fold.push({ control, above: !!box && below === 0, below });
  }
  const rowsInView = await page.evaluate(() => {
    const list = document.querySelector('[data-testid="cue-list"]')!.getBoundingClientRect();
    const rows = [...document.querySelectorAll('[data-testid="cue-list"] .pd-cue')];
    const seen = rows.filter((r) => {
      const b = r.getBoundingClientRect();
      return b.top >= list.top - 1 && b.bottom <= Math.min(list.bottom, innerHeight) + 1;
    });
    return `${seen.length} of ${rows.length}`;
  });
  return { fold, rowsInView };
}

/** The pin strip joins the fold check once the page draws one. */
const strip = async (page: Page): Promise<Record<string, string>> => ((await offered(page.getByTestId('pin-strip'))) ? { 'Pin strip': '[data-testid="pin-strip"]' } : {});

const COMMON = {
  Take: '[data-testid="verb-take"]',
  Out: '[data-testid="verb-out"]',
  'All out': '[data-testid="verb-out-all"]',
  'PROGRAM monitor': '[data-testid="program-stage"]',
  'Selected cue in the rundown': '.pd-cue.selected',
};

// ── The routine rundown show ─────────────────────────────────────────────────────────────────

const PLANNED_STRAP = 'Strap: Jari Laine, doctor';
const NEWS_INTERRUPT = 'Strap: Liisa Korhonen, meteorologist';
for (const size of SIZES) {
  for (const who of WHO) {
    declared += 1;
    test(`routine rundown, ${size.width}x${size.height}, ${who}`, async ({ page }, info) => {
      const op = await begin(page, size, who);
      await openNews(page, info.outputDir);
      if (who === 'second operator') await handOver(page);
      await op.rest();
      const labels = NEWS.cues.map(([, label]) => label);
      await op.task('Run the first eight cues in order', () => runInOrder(op, page, labels.slice(0, 8)));
      // Prepared: the next strap selected, its title being corrected, not yet on air.
      await page.getByTestId('select-cue').filter({ hasText: PLANNED_STRAP }).click();
      const draft = 'Chief physician, City Hospital';
      // Preparation, uncounted: a dashboard opens the editor over the rundown's column.
      if (SETUP === 'dashboard') await page.getByTestId('dashboard-edit').click();
      await page.getByTestId('cue-field-f1').fill(draft);
      const folded = await fold(page, { ...COMMON, 'First field of the selected cue': '[data-testid="cue-field-f0"]' });
      if (SETUP === 'dashboard') await page.getByTestId('dashboard-back').click();
      const plan: Plan = { planned: PLANNED_STRAP };
      await op.rest();
      await op.task('Unexpected request: Liisa, the meteorologist, now', (slips) => air(op, page, plan, NEWS_INTERRUPT, slips, { query: 'liisa' }));
      await op.task('Take her off and return to the prepared strap', async (slips) => {
        await off(op, page, plan, NEWS_INTERRUPT, slips, { query: 'liisa' });
        await back(op, page, plan, slips, 'jari');
        const kept = await page.getByTestId('cue-field-f1').inputValue();
        if (kept !== draft) slips.push(`the prepared title edit was lost (reads "${kept}")`);
      });
      runs.push({ show: `Routine rundown (${labels.length} cues)`, size: `${size.width}x${size.height}`, operator: who, triggers: 1, tasks: op.results, ...folded });
    });
  }
}

// ── The election night ───────────────────────────────────────────────────────────────────────

const people = electionCandidates();
for (const size of SIZES) {
  for (const who of WHO) {
    declared += 1;
    test(`election night, ${size.width}x${size.height}, ${who}`, async ({ page }, info) => {
      const op = await begin(page, size, who);
      await openElection(page, info.outputDir);
      await pinCue(page, 'Count status');
      if (who === 'second operator') await handOver(page);
      const cues = electionLabels();
      // On air before the walk: the party totals and the count bug, as for the whole night.
      await prepareUp(page, 'Party totals');
      await prepareUp(page, 'Count status');
      await op.rest();
      await op.task('Run six candidates in order', () => runInOrder(op, page, cues.slice(3, 9)));
      const planned = cues[10];
      await page.getByTestId('select-cue').filter({ hasText: planned }).first().click();
      const folded = await fold(page, { ...COMMON, ...(await strip(page)), 'Candidate menu of the selected cue': '[data-testid="cue-candidate-pick"]' });
      const plan: Plan = { planned };
      await op.rest();

      const far = cues[51];
      await op.task(`Unexpected request: a planned candidate far down (cue 52, ${far})`, async (slips) => {
        if (SETUP === 'dashboard') await airChoice(op, page, people.filter((p) => p.candidate <= 106)[48]);
        else await air(op, page, plan, far, slips, { query: 'aino example' });
      });
      await op.task('Return to the planned candidate', (slips) => back(op, page, plan, slips, 'leo virta'));

      const pick = page.getByTestId('cue-candidate-pick');
      const original = (await pick.locator('option:checked').textContent())!;
      // The planned cue by its place, since what it is called can change under the operator.
      const plannedRow = page.getByTestId('select-cue').nth(10);
      const stranger = people.find((p) => p.district === '05' && p.candidate === 109)!;
      await op.task(`Unexpected request: a candidate in no cue (${stranger.name}, district 05)`, async (slips) => {
        if (SETUP === 'dashboard') return airChoice(op, page, stranger);
        // With a spare candidate cue the planned one is left alone, but the operator must go there.
        if (SETUP === 'spare') await select(op, page, plan, SPARE, 'any cand', slips);
        op.decide(2);
        // Today the only way is a candidate cue's menu: the planned cue is the one selected.
        await op.choose(pick, (t) => t.includes(stranger.name) && t.includes('05 109'));
        await expect(page.locator('.pd-cue.selected .pd-cue-label strong')).not.toHaveText(planned);
        const label = (await selectedLabel(page))!;
        // Space belongs to a field while focus is in it (src/components/playoutKeys.ts `typingInto`):
        // pressed in the menu it takes nothing, and the keyboard operator reaches for Take.
        const inMenu = await pick.evaluate((el) => el === document.activeElement);
        if (!op.pointerOnly) await op.key(' ');
        if (!op.pointerOnly && inMenu) {
          slips.push('Space took nothing: focus was still in the candidate menu');
          op.decide();
        }
        if (op.pointerOnly || inMenu) await op.click(page.getByTestId('verb-take'));
        await expectUp(page, label);
        if (!SETUP) slips.push(`the planned cue ${planned} was rewritten to ${label} to air them`);
      });
      await op.task('Return to the planned candidate, as planned', async (slips) => {
        if (SETUP) {
          await back(op, page, plan, slips, 'leo virta');
          expect(await pick.locator('option:checked').textContent()).toBe(original);
          return;
        }
        // Another row and back: what the planned cue now holds is what the operator finds.
        op.decide();
        await op.click(selectOf(page, cues[9]));
        await op.click(plannedRow);
        const now = await pick.locator('option:checked').textContent();
        if (now !== original) {
          slips.push(`the planned cue still named ${now} and was set back by hand`);
          op.decide();
          await op.choose(pick, (t) => t === original);
        }
        const label = (await selectedLabel(page))!;
        if (label !== planned) slips.push(`the planned cue is now called ${label}, not ${planned}`);
        plan.planned = label;
        plan.left = false;
      });

      await op.task('Take the count bug off, keep the planned candidate selected', async (slips) => {
        await off(op, page, plan, 'Count status', slips, { query: 'count' });
        await back(op, page, plan, slips, 'leo virta');
      });
      runs.push({ show: `Election night (${cues.length} cues, ${people.length} candidates)`, size: `${size.width}x${size.height}`, operator: who, triggers: 3, tasks: op.results, ...folded });
    });
  }
}

// ── The sports show ──────────────────────────────────────────────────────────────────────────

const PLANNED_PLAYER = 'Player: Jari Koski (9)';
const PLANNED_SUB = 'Sub on: Aino Mäki (14)';
const SPONSOR = 'Sponsor: first half';
const HALFTIME = 'Halftime stats';
for (const size of SIZES) {
  for (const who of WHO) {
    declared += 1;
    test(`sports show, ${size.width}x${size.height}, ${who}`, async ({ page }) => {
      const op = await begin(page, size, who);
      await openSports(page);
      for (const label of ['Scorebug', SPONSOR, HALFTIME]) await pinCue(page, label);
      if (who === 'second operator') await handOver(page);
      await prepareUp(page, 'Scorebug');
      await page.getByTestId('select-cue').filter({ hasText: PLANNED_PLAYER }).click();
      const folded = await fold(page, {
        ...COMMON,
        ...(await strip(page)),
        'Pinned scorebug block': '[data-testid="live-block"], [data-testid="dashboard-live"]',
        'Goal button (pinned scorebug)': '[data-testid="cue-action-goalA"]',
        'Score +1 (pinned scorebug)': '[data-testid="live-number-f1-up"]',
      });
      const plan: Plan = { planned: PLANNED_PLAYER };
      await op.rest();

      await op.task('Goal for the home side, the prepared player stays selected', async (slips) => {
        op.decide();
        await op.click(page.getByTestId('cue-action-goalA'));
        if ((await selectedLabel(page)) !== PLANNED_PLAYER) slips.push('the goal press moved the selection');
      });
      await op.task('Unexpected request: the sponsor now', (slips) => air(op, page, plan, SPONSOR, slips, { shortcut: SPORTS.shortcuts[SPONSOR], query: 'sponsor' }));
      await op.task('Sponsor off, back to the prepared player', async (slips) => {
        // A shortcut only plays: pressing it again replays the sponsor, so Out needs it selected.
        await off(op, page, plan, SPONSOR, slips, { query: 'sponsor' });
        await back(op, page, plan, slips, 'koski');
      });
      await op.task('Halftime: scorebug off, halftime stats on', async (slips) => {
        await off(op, page, plan, 'Scorebug', slips, { graphic: SPORTS.scorebug, query: 'scorebug' });
        await air(op, page, plan, HALFTIME, slips, { shortcut: SPORTS.shortcuts[HALFTIME], query: 'halftime' });
      });
      // Halftime ends the first half's plan: the next planned cue is the substitute's strap.
      plan.planned = null;
      plan.left = false;
      await op.task('Second half: halftime off, scorebug back, the next planned strap selected', async (slips) => {
        await off(op, page, plan, HALFTIME, slips, { query: 'halftime' });
        await air(op, page, plan, 'Scorebug', slips, { query: 'scorebug' });
        op.decide();
        await select(op, page, plan, PLANNED_SUB, 'aino', slips);
      });
      runs.push({ show: `Sports show (${SPORTS.cues.length} cues, pinned scorebug)`, size: `${size.width}x${size.height}`, operator: who, triggers: 4, tasks: op.results, ...folded });
    });
  }
}

// ── The strip's capacity (the dashboard gate's first test) ──────────────────────────────────

const CAPACITY = 16;
interface Capacity {
  size: string;
  asked: number;
  pinned: number;
  fold: Fold[];
}
const capacity: Capacity[] = [];
for (const size of SIZES) {
  declared += 1;
  test(`pin strip capacity, ${size.width}x${size.height}`, async ({ page }, info) => {
    await page.setViewportSize(size);
    await openElection(page, info.outputDir);
    // More one-press moments than the gate allows: the standing cues and thirteen candidates.
    // Today's page offers no "Pin cue": the first menu says so, and the rest are not opened.
    for (const label of electionLabels().slice(0, CAPACITY)) if (!(await pinCue(page, label))) break;
    const pinned = await page.getByTestId('pin-strip').getByTestId('pin-chip').count();
    await page.getByTestId('select-cue').nth(10).click();
    const { fold: read } = await fold(page, { Take: COMMON.Take, Out: COMMON.Out, ...(await strip(page)) });
    capacity.push({ size: `${size.width}x${size.height}`, asked: CAPACITY, pinned, fold: read });
  });
}

// ── The receipt ──────────────────────────────────────────────────────────────────────────────

test.afterAll(async ({ browser }) => {
  if (!runs.length && !capacity.length) return;
  mkdirSync(OUT, { recursive: true });
  // A failed test restarts the worker, whose own afterAll would write a partial receipt over the
  // first one: only a complete run writes the receipt.
  const name = runs.length + capacity.length === declared ? 'receipt' : 'receipt-incomplete';
  let revision = 'unknown';
  try {
    revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    // Outside a checkout the receipt says so.
  }
  const order = (r: Run) => `${r.show}|${r.size === '1366x768' ? 0 : 1}|${r.operator}`;
  runs.sort((a, b) => order(a).localeCompare(order(b)));
  const meta = { revision, date: new Date().toISOString().slice(0, 10), browser: `Chromium ${browser.version()}`, script: 'e2e/walkthroughs/control-walkthroughs.ts' };
  writeFileSync(`${OUT}/${name}.json`, `${JSON.stringify({ ...meta, runs, capacity }, null, 2)}\n`);
  writeFileSync(`${OUT}/${name}.md`, markdown(meta, runs, capacity));
});

function markdown(meta: { revision: string; date: string; browser: string; script: string }, all: Run[], caps: Capacity[]): string {
  const lines = [
    `Revision ${meta.revision}, ${meta.date}, ${meta.browser}, offline production page, \`${meta.script}\`.`,
    '',
    'Columns: presses (keys + clicks), pointer moves (travel in px), wheel scrolls (+ modelled in a drop-down), decisions, estimated seconds for a person, scripted wall-clock milliseconds, the way the page offered, slips.',
    '',
  ];
  for (const show of [...new Set(all.map((r) => r.show))]) {
    lines.push(`### ${show}`, '');
    for (const r of all.filter((x) => x.show === show)) {
      lines.push(`**${r.size}, ${r.operator}**`, '');
      lines.push('| Task | Presses | Moves (px) | Scrolls | Decisions | Est. s | Wall ms | Way | Slips |', '|---|---|---|---|---|---|---|---|---|');
      for (const t of r.tasks) {
        const scrolls = t.modelledScrolls ? `${t.scrolls} + ${t.modelledScrolls}` : `${t.scrolls}`;
        lines.push(`| ${t.task} | ${t.presses} (${t.keys} + ${t.clicks}) | ${t.moves} (${t.travel}) | ${scrolls} | ${t.decisions} | ${t.estimateS} | ${t.wallMs} | ${t.ways.join(', ')} | ${t.slips.join('; ') || 'none'} |`);
      }
      const total = r.tasks.reduce((s, t) => ({ presses: s.presses + t.presses, moves: s.moves + t.moves, scrolls: s.scrolls + t.scrolls + t.modelledScrolls, est: s.est + t.estimateS, slips: s.slips + t.slips.length }), { presses: 0, moves: 0, scrolls: 0, est: 0, slips: 0 });
      lines.push(`| **Total** | ${total.presses} | ${total.moves} | ${total.scrolls} | | ${Math.round(total.est * 10) / 10} | | | ${total.slips} |`, '');
      const missing = r.fold.filter((f) => !f.above).map((f) => `${f.control} (${f.below} px below)`);
      lines.push(`Above the fold with nothing scrolled: ${r.fold.filter((f) => f.above).length} of ${r.fold.length} essential controls${missing.length ? `; below it: ${missing.join(', ')}` : ''}. Rundown rows in view: ${r.rowsInView}. One-press moments outside the order: ${r.triggers ?? 0}.`, '');
    }
  }
  if (caps.length) {
    lines.push('### Pin strip capacity (election night, the dashboard gate\'s first test)', '');
    for (const c of caps) {
      const fit = c.fold.map((f) => `${f.control} ${f.above ? 'above the fold' : `${f.below} px below`}`).join(', ');
      lines.push(`- ${c.size}: ${c.asked} cues asked to be pinned, ${c.pinned} chips drawn${c.pinned ? '' : ' (the page offers no "Pin cue")'}; ${fit}.`);
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
