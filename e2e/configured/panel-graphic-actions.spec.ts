// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). Only a real backend relays a press to a page.
//
// GRAPHIC ACTIONS THROUGH A HARDWARE PANEL (docs/work-specs/playout-companion-actions/spec.md E6.1,
// AC-1 to AC-3; pinned live controls AC-8; protocol.md §10): the production page offers each pool
// graphic's live controls to a paired panel exactly as its live block draws them, and runs a press
// through the block's own verbs on the cue live on that graphic's layer, never the selection. A
// duplicate, a replaced instance, an unknown capability, bad arguments and an off-air graphic are
// refused without a second effect; the relay (0103) refuses what is out of its bounds; a database
// without 0103 is said so on the page and refused by the relay. The "module" is an anonymous
// Supabase client holding only the panel key (./_panel.ts).
// covers: src/components/home/ProductionPage.tsx, src/components/control/PanelControl.tsx
// covers: src/control/panelRelay.ts, src/control/panelActions.ts, src/control/panelFeedback.ts
// covers: src/control/graphicVerbs.ts, src/control/liveControls.ts
// covers: supabase/migrations/0103_panel_graphic_actions.sql
//
// FOREIGN ACTIONS END TO END (E6.2), the third test: a stranger's OGraf package on a real foreign
// rundown cue (E3), mounted on a real browser output. Its declared action is offered under the
// block's own label, pressed through the relay on the program instance the key named, with the
// cue's own arguments or the key's, and reaches the Graphic once: a duplicate, a key drawn on
// another instance and arguments the declaration refuses move nothing, read off the output's frame.
// covers: src/control/typedSend.ts, src/model/ografTyped.ts
//
// AN ARRANGED IMPORT THROUGH A REIMPORT (docs/work-specs/jev-svg-import/spec.md row 28, AC-25), the
// fourth test: an imported score board, its controls pinned, hidden and renamed on the block, the
// production reopened and the artwork reimported under the same name. The panel is offered the
// arrangement, and its press of the renamed control reaches the same field on the live cue.
//
// A PAGE OF THE DASHBOARD ON A DECK (docs/work-specs/dashboard-pages/deck-rules.md, protocol.md §11), the last test: while the
// page itself shows the rundown, its buttons are pressed by their ids: a cue on and off, a figure on and off air,
// one that asks first, what is refused because it changed since the key was drawn, and a page whose presses go to Preview.
// covers: src/control/deckPages.ts

import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import JSZip from 'jszip';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addToProductionFromFinish } from '../_create';
import { settleDurableWrites } from '../_durable';
import { publishProduction } from '../_publish';
import { SCORE_SVG, dropSvg, intoProduction } from '../_svg-import';
import { clearPublishedShows, haveCreds, haveServiceKey, serviceRoleKey, signIn, SUPABASE_URL, wipeMyGraphics } from './_helpers';
import { answerPanel, ANON_KEY, pairPanel, publishTwoCues, shutStatusPanel, type Json } from './_panel';
import { installDoor } from '../_door';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

test.skip(!haveCreds || !SUPABASE_URL || !ANON_KEY, 'E2E_EMAIL / E2E_PASSWORD and the Supabase pair unset - configured-mode spec');

const GRAPHIC = 'House Score';

type Cap = { id: string; label: string; kind: string; allowed: boolean; args: Json | null; note?: string };
type Offered = { graphic: string; live: string | null; caps: Cap[] };
const graphicOf = (a: Json) => (a.graphics as Offered[]).find((g) => g.graphic === GRAPHIC);

/** A published production of two House Score cues, paired and answered, Anna on air and Ben
 *  selected: what the deck sees, and PROGRAM's frame. */
async function scoreWithDeck(page: Page, name: string) {
  const slug = await publishTwoCues(page, `${name} ${Date.now()}`, GRAPHIC);
  await shutStatusPanel(page);
  const deck = await pairPanel(page);
  await answerPanel(page);
  await page.getByTestId('panel-close').click();
  await deck.hello();
  const rows = await deck.rows();
  const [anna, ben] = rows.map((r) => r.id);
  const first = await deck.state((s) => Array.isArray(s.live));
  expect((await deck.press('select-cue', anna, first.ver as number)).outcome).toBe('ran');
  const selected = await deck.state((s) => s.selected === anna, 'Anna selected');
  expect((await deck.press('take', anna, selected.ver as number)).outcome).toBe('ran');
  await expect(page.getByTestId('live-cue-chip')).toContainText('Anna');
  const onAir = await deck.state((s) => (s.live as string[]).includes(anna), 'Anna on air');
  // The selection moves to Ben: a graphic action still acts on Anna, the cue live on the layer.
  expect((await deck.press('select-cue', ben, onAir.ver as number)).outcome).toBe('ran');
  await deck.state((s) => s.selected === ben, 'Ben selected');
  await expect(page.getByTestId('cue-label')).toHaveValue('Ben');
  const program = page.frameLocator('[data-testid="program-stage"] iframe').first();
  return { slug, deck, anna, ben, program };
}

test('a panel presses the live graphic\'s own controls through the one dispatcher, once, and is refused what no longer holds', async ({ page }) => {
  test.setTimeout(120_000);
  const { deck, anna, ben, program } = await scoreWithDeck(page, 'Panel actions');

  // AC-1: the offer is the graphic's card, control for control, by id and label. The card stands a team's
  // controls on the team's own line, so the two are compared by id and not by place.
  const offer = await deck.actions((a) => graphicOf(a)?.live === anna, 'House Score offered with Anna live');
  expect(offer).toMatchObject({ av: 2, relay: true });
  expect('v' in offer, 'an actions event carries no `v`, so an older module ignores it').toBe(false);
  const caps = graphicOf(offer)!.caps;
  // With nothing pinned the page draws one card, the selected graphic's: House Score's.
  const drawnEvents = await page.locator('.pd-action[data-testid^="cue-action-"]:not(.pd-pick-option)').evaluateAll((els) =>
    els.map((el) => [el.getAttribute('data-testid')!.replace('cue-action-', 'event:'), el.getAttribute('aria-label')!]),
  );
  const drawnNumbers = await page.locator('.pd-card-figure').evaluateAll((els) =>
    // Its plus is named by the team, where it has one, and then the figure: "Reds, Score 1 +1".
    els.map((el) => [el.getAttribute('data-testid')!.replace('live-number-', 'step:'), el.querySelector('button')!.getAttribute('aria-label')!.replace(/^.*, /, '').replace(/ −1$/, '')]),
  );
  expect(drawnEvents.length, 'House Score draws ⚡ controls').toBeGreaterThan(0);
  const byId = (list: (string | null)[][]) => [...list].sort((a, b) => a[0]!.localeCompare(b[0]!));
  expect(byId(caps.filter((c) => c.kind === 'event' && !c.args).map((c) => [c.id, c.label]))).toEqual(byId(drawnEvents));
  expect(byId(caps.filter((c) => c.kind === 'step').map((c) => [c.id, c.label]))).toEqual(byId(drawnNumbers));
  expect(caps.find((c) => c.id === 'event:goalA')?.allowed).toBe(true);

  // AC-2: one press, one effect, on Anna (live), not Ben (selected).
  // House Score's f1 is the home score Goal A moves (playout-adjust-race.spec.ts).
  await expect(program.locator('#f1')).toHaveText(/^\d+$/, { timeout: 20_000 });
  const base = Number(await program.locator('#f1').textContent());
  const score = (n: number) => String(base + n);
  const seen = offer.actionsVer as number;
  const goal = await deck.action({ target: GRAPHIC, cap: 'event:goalA', instance: anna, seen });
  expect(goal.outcome).toBe('ran');
  expect(goal.settled).toMatchObject({ outcome: 'accepted' });
  await expect(program.locator('#f1')).toHaveText(score(1), { timeout: 20_000 });
  await expect(page.getByTestId('cue-label')).toHaveValue('Ben');

  // The same press again (a lost acknowledgement, a replay) is a duplicate and moves nothing: the
  // next press counts from one goal, so a second Goal would read three.
  const again = await deck.action({ target: GRAPHIC, cap: 'event:goalA', instance: anna, seen, id: goal.id });
  expect(again.outcome).toBe('duplicate');
  const step = await deck.action({ target: GRAPHIC, cap: 'step:f1', instance: anna, seen, args: { delta: 1 } });
  expect(step.settled).toMatchObject({ outcome: 'accepted' });
  await expect(program.locator('#f1')).toHaveText(score(2), { timeout: 20_000 });

  // Refused by the page, nothing sent: a replaced instance, an unknown capability, arguments the
  // schema does not take, a key drawn from an offer the page no longer holds.
  const refusals = [
    [{ cap: 'event:goalA', instance: ben }, 'stale', `the cue on ${GRAPHIC} changed`],
    [{ cap: 'event:nosuch', instance: anna }, 'stale', `that action is no longer on ${GRAPHIC}`],
    [{ cap: 'step:f1', instance: anna, args: { delta: 5 } }, 'invalid', /delta 5 is not one of the declared values/],
    [{ cap: 'event:goalA', instance: anna, seen: 1 }, 'stale', 'the key was drawn too long ago'],
  ] as const;
  for (const [press, outcome, note] of refusals) {
    const r = await deck.action({ target: GRAPHIC, seen, ...press });
    expect(r.outcome, JSON.stringify(press)).toBe(outcome);
    if (typeof note === 'string') expect(r.note).toBe(note);
    else expect(r.note).toMatch(note);
  }
  // Refused by the relay (0103), before any page hears it.
  const big = await deck.action({ target: GRAPHIC, cap: 'event:goalA', instance: anna, seen, args: { t: 'x'.repeat(4096) } });
  expect(big).toMatchObject({ outcome: 'refused bad-press', note: 'args-size' });
  const verb = await deck.action({ target: GRAPHIC, cap: 'paste:goalA', instance: anna, seen });
  expect(verb).toMatchObject({ outcome: 'refused bad-press', note: 'cap' });
  await expect(program.locator('#f1')).toHaveText(score(2));
  // A refused press is in the activity feed, naming the panel.
  await expect(page.getByTestId('action-log')).toContainText(`on ${GRAPHIC} refused, the cue on ${GRAPHIC} changed`);

  // Off air: the offer says so, and a press is refused with the reason.
  const now = await deck.state(() => true);
  expect((await deck.press('all-out', '', now.ver as number)).outcome).toBe('ran');
  const off = await deck.actions((a) => graphicOf(a)?.live === null, 'House Score off air');
  expect(graphicOf(off)!.caps.every((c) => !c.allowed && c.note === `${GRAPHIC} is off air`)).toBe(true);
  const late = await deck.action({ target: GRAPHIC, cap: 'event:goalA', instance: '', seen: off.actionsVer as number });
  expect(late).toMatchObject({ outcome: 'not-allowed', note: `${GRAPHIC} is off air` });
  await deck.close();
});

test('a database without graphic actions is said so on the page, and the offer tells the panel', async ({ page }) => {
  test.setTimeout(120_000);
  // The relay as an older database answers it: no panel_relay function at all.
  await page.route('**/rest/v1/rpc/panel_relay', (route) =>
    route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST202', message: 'Could not find the function public.panel_relay without parameters in the schema cache' }) }),
  );
  const { deck, anna } = await scoreWithDeck(page, 'Panel old relay');
  const offer = await deck.actions((a) => graphicOf(a)?.live === anna, 'House Score offered');
  expect(offer.relay).toBe(false);
  // The header's panel status opens the dialog.
  await page.getByTestId('panel-header-status').click();
  await expect(page.getByTestId('panel-old-relay')).toHaveText('Graphic actions on the panel wait for a NoaCG server update.');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await deck.close();
});

const PACKAGE = fileURLToPath(new URL('../fixtures/foreign-ograf/rundown/', import.meta.url));

test('a foreign OGraf action is pressed from a panel on a real foreign rundown cue, on its program instance, once', async ({ page, context }) => {
  test.skip(!haveServiceKey, 'SUPABASE_SERVICE_ROLE_KEY unset: the output slug is read as the server holds it');
  test.setTimeout(120_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  const zip = new JSZip();
  for (const name of readdirSync(PACKAGE)) zip.file(`rundown/${name}`, readFileSync(join(PACKAGE, name)));
  const showId = await page.evaluate(async (b64) => {
    const { importForeignOgraf } = await __noacgImport('/src/export/targets/ografForeign.ts');
    const m = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { useRouter } = await __noacgImport('/src/app/router.ts');
    const read = await importForeignOgraf('rundown.zip', Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    if (!read || !read.ok) throw new Error(`the package did not import: ${read && !read.ok ? read.reason : 'not foreign'}`);
    const { show, error } = m.createShowNamedChecked(`Foreign deck ${Date.now()}`);
    if (error) throw new Error(error);
    m.addGraphicToShow(show.id, { ...read.template, name: 'Board' });
    const board = m.loadShows().find((x) => x.id === show.id)!.graphics.find((g) => g.name === 'Board')!;
    const first = m.loadShows().find((x) => x.id === show.id)!.cues!.find((c) => c.sourceId === board.id)!;
    m.updateShowCueChecked(show.id, first.id, { label: 'Board', values: { headline: 'Deck', score: '1' } });
    m.addShowCue(show.id, board.id, { label: 'Board again', values: { headline: 'Again', score: '2' } });
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    useRouter.getState().navigate({ view: 'production', id: show.id });
    await new Promise((resolve) => setTimeout(resolve));
    return show.id;
  }, (await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })).toString('base64'));
  await expect(page.getByTestId('production-page')).toBeVisible();
  await publishProduction(page);
  await shutStatusPanel(page);

  // A real browser output mounts the package behind its boundary (E3.2a).
  const admin = createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
  const { data: row } = await admin.from('control_shows').select('output_slug').eq('id', showId).single();
  const output = await context.newPage();
  await output.goto(`/output?production=${encodeURIComponent(row!.output_slug)}`);
  const card = output.frameLocator('iframe[title="Board"]').locator('.card');
  await expect(card).toHaveAttribute('data-on', 'false', { timeout: 30_000 });

  const deck = await pairPanel(page);
  await answerPanel(page);
  await page.getByTestId('panel-close').click();
  await deck.hello();
  const [first, again] = (await deck.rows()).map((r) => r.id);
  const ready = await deck.state((s) => Array.isArray(s.live));
  expect((await deck.press('take-cue', first, ready.ver as number)).outcome).toBe('ran');
  await expect(card).toHaveAttribute('data-on', 'true', { timeout: 20_000 });
  // The cue's own arguments, typed in its form as the operator does.
  await page.getByTestId('cue-list').locator('.pd-cue').first().getByTestId('select-cue').click();
  await page.getByTestId('cue-args-mark-v').fill('from the rundown');
  await page.getByTestId('cue-args-mark-v').blur();

  // AC-1: the declared action under the block's own label, pressable, its typed argument form.
  type Foreign = { graphic: string; live: string | null; caps: Cap[] };
  const board = (a: Json) => (a.graphics as Foreign[]).find((g) => g.graphic === 'Board');
  const offer = await deck.actions((a) => board(a)?.live === first && !!board(a)?.caps.find((c) => c.id === 'foreign:mark')?.allowed, 'Board offered live');
  const mark = board(offer)!.caps.find((c) => c.id === 'foreign:mark')!;
  await expect(page.getByTestId('cue-action-mark')).toContainText(mark.label);
  expect(mark).toMatchObject({ kind: 'foreign', allowed: true, invocable: true });
  expect((mark.args as { properties: { key: string }[] }).properties.map((p) => p.key)).toEqual(['v']);
  const seen = offer.actionsVer as number;

  // AC-2: no arguments of its own sends the cue's, as the ⚡ button does; its own replace them. One each.
  const own = await deck.action({ target: 'Board', cap: 'foreign:mark', instance: first, seen });
  expect(own).toMatchObject({ outcome: 'ran', settled: { outcome: 'accepted' } });
  await expect(card).toHaveAttribute('data-mark', 'from the rundown', { timeout: 20_000 });
  await expect(card).toHaveAttribute('data-marks', '1');
  const keyed = await deck.action({ target: 'Board', cap: 'foreign:mark', instance: first, seen, args: { v: 'from the deck' } });
  expect(keyed.settled).toMatchObject({ outcome: 'accepted' });
  await expect(card).toHaveAttribute('data-mark', 'from the deck', { timeout: 20_000 });
  await expect(card).toHaveAttribute('data-marks', '2');

  // Refused, nothing reaches the Graphic: the same press again, a key drawn on another instance
  // (the program instance is explicit), and arguments the declaration does not take.
  expect((await deck.action({ target: 'Board', cap: 'foreign:mark', instance: first, seen, id: keyed.id })).outcome).toBe('duplicate');
  expect(await deck.action({ target: 'Board', cap: 'foreign:mark', instance: again, seen, args: { v: 'elsewhere' } })).toMatchObject({ outcome: 'stale', note: 'the cue on Board changed' });
  const bad = await deck.action({ target: 'Board', cap: 'foreign:mark', instance: first, seen, args: { v: 5 } });
  expect(bad.outcome).toBe('invalid');
  // The next press is the third mark: none of those ran.
  const last = await deck.action({ target: 'Board', cap: 'foreign:mark', instance: first, seen, args: { v: 'third' } });
  expect(last.settled).toMatchObject({ outcome: 'accepted' });
  await expect(card).toHaveAttribute('data-mark', 'third', { timeout: 20_000 });
  await expect(card).toHaveAttribute('data-marks', '3');

  await deck.close();
  await output.close();
  await clearPublishedShows(page);
});

test('a panel press on a renamed control of a reimported score board reaches the same field on the live cue', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  const show = `Board reimport ${Date.now()}`;
  await page.goto('/app');
  await dropSvg(page, SCORE_SVG);
  await intoProduction(page, 'Board', show);

  // Two cues: the press must reach the one on air, not the one selected.
  const rows = page.getByTestId('cue-list').locator('.pd-cue');
  await page.getByTestId('cue-label').fill('Anna');
  await expect(rows.first()).toContainText('Anna');
  await page.getByTestId('rundown-add').click();
  await page.getByTestId('add-cue').click();
  await expect(rows).toHaveCount(2);
  await page.getByTestId('cue-label').fill('Ben');
  await expect(rows.nth(1)).toContainText('Ben');
  await page.getByTestId('cue-label').blur();

  // Arranged on the block: Team 3's point pinned, Team 1's renamed, New game hidden.
  await page.getByTestId('cue-actions-arrange').click();
  await page.getByTestId('arrange-pin-score3').click();
  await page.getByTestId('arrange-name-score1').fill('Reds score');
  await page.getByTestId('arrange-name-score1').press('Enter');
  await page.getByTestId('arrange-hide-newGame').click();
  await page.getByTestId('cue-actions-arrange').click();
  await expect(page.getByTestId('cue-action-score1')).toHaveText('Reds score');

  /** The saved graphic and the production's copy of it: their fields, the Score 1 field, and
   *  what Team 1's point moves in each. */
  const saved = () =>
    page.evaluate(async (name) => {
      const { loadGraphics } = await __noacgImport('/src/model/library.ts');
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const { eventButtons } = await __noacgImport('/src/control/controlModel.ts');
      const named = loadGraphics().filter((d) => d.name === 'Board');
      const g = named[0];
      const pooled = loadShows().find((x) => x.name === name)!.graphics.find((d) => d.name === 'Board')!;
      const moves = (js: string) => Object.keys(eventButtons(js).find((b) => b.event === 'score1')?.adjust ?? {});
      return {
        named: named.length,
        id: g.id,
        fields: g.template.fields.map((f) => `${f.field} ${f.title}`),
        poolFields: pooled.template.fields.map((f) => `${f.field} ${f.title}`),
        field: g.template.fields.find((f) => f.title === 'Score 1')!.field,
        moves: moves(g.template.js),
        poolMoves: moves(pooled.template.js),
      };
    }, show);
  const before = await saved();
  expect(before.named).toBe(1);
  expect(before.moves).toEqual([before.field]);
  expect(before.poolMoves).toEqual([before.field]);

  // Reopen, then reimport the same board with a badge drawn first (a fresh build would number
  // every field after it one higher) under the same name, into the same production.
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('cue-action-score1')).toHaveText('Reds score');
  const file = join(mkdtempSync(join(tmpdir(), 'panel-reimport-')), 'board.svg');
  writeFileSync(file, readFileSync(SCORE_SVG, 'utf8').replace(/<svg([^>]*)>/, '<svg$1><text x="20" y="30" font-size="20" id="badge">LIVE</text>'));
  await page.goto('/app');
  await dropSvg(page, file);
  await page.getByTestId('wz-skip-to-finish').click();
  await expect(page.getByTestId('wz-stepcount')).toContainText('5');
  await page.getByTestId('wz-finish-name').fill('Board');
  const pick = page.getByTestId('wz-finish-production');
  await pick.selectOption((await pick.locator('option', { hasText: show }).getAttribute('value'))!);
  // Nothing unresolved: Finish says the name is held and lists nothing, so the save replaces Board.
  await expect(page.getByTestId('wz-finish-name-taken')).toBeVisible();
  await expect(page.getByTestId('wz-finish-reimport')).toHaveCount(0);
  await addToProductionFromFinish(page);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  // The reimport replaced Board, here and in the production: one graphic of that name, the badge a
  // field of its own in both copies, every earlier field on its earlier id, and Team 1's point
  // still moving Score 1 in both.
  const after = await saved();
  expect(after.named).toBe(1);
  expect(after.id).toBe(before.id);
  expect(after.fields.filter((f) => !f.endsWith(' badge'))).toEqual(before.fields);
  expect(after.fields.length, 'the badge is a field of its own').toBe(before.fields.length + 1);
  expect(after.poolFields).toEqual(after.fields);
  expect({ field: after.field, moves: after.moves, poolMoves: after.poolMoves }).toEqual({ field: before.field, moves: before.moves, poolMoves: before.poolMoves });
  await expect(rows).toHaveCount(2);

  await publishProduction(page);
  await shutStatusPanel(page);
  const deck = await pairPanel(page);
  await answerPanel(page);
  await page.getByTestId('panel-close').click();
  await deck.hello();
  const [anna, ben] = (await deck.rows()).map((r) => r.id);
  const first = await deck.state((s) => Array.isArray(s.live));
  expect((await deck.press('select-cue', anna, first.ver as number)).outcome).toBe('ran');
  const selected = await deck.state((s) => s.selected === anna, 'Anna selected');
  expect((await deck.press('take', anna, selected.ver as number)).outcome).toBe('ran');
  const onAir = await deck.state((s) => (s.live as string[]).includes(anna), 'Anna on air');
  expect((await deck.press('select-cue', ben, onAir.ver as number)).outcome).toBe('ran');
  await deck.state((s) => s.selected === ben, 'Ben selected');

  // The offer is the arrangement: pinned, renamed and hidden, by the same event ids.
  const board = (a: Json) => (a.graphics as (Offered & { caps: (Cap & { place: string })[] })[]).find((g) => g.graphic === 'Board');
  const offer = await deck.actions((a) => board(a)?.live === anna, 'Board offered with Anna live');
  const cap = (id: string) => board(offer)!.caps.find((c) => c.id === id)!;
  expect(cap('event:score3')).toMatchObject({ place: 'pinned', allowed: true });
  expect(cap('event:score1')).toMatchObject({ label: 'Reds score', allowed: true });
  expect(cap('event:newGame')).toMatchObject({ place: 'more' });

  // One press of the renamed control: Team 1's score on Anna, the cue on air, moves by one.
  const program = page.frameLocator('[data-testid="program-stage"] iframe').first();
  await expect(program.locator(`#${before.field}`)).toHaveText(/^\d+$/, { timeout: 20_000 });
  const base = Number(await program.locator(`#${before.field}`).textContent());
  const press = await deck.action({ target: 'Board', cap: 'event:score1', instance: anna, seen: offer.actionsVer as number });
  expect(press).toMatchObject({ outcome: 'ran', settled: { outcome: 'accepted' } });
  await expect(program.locator(`#${before.field}`)).toHaveText(String(base + 1), { timeout: 20_000 });
  await expect(page.getByTestId('cue-label')).toHaveValue('Ben');

  await deck.close();
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

test('a deck runs a page of the dashboard while the rundown is open: each button by its id, once, and nothing that changed since', async ({ page }) => {
  test.setTimeout(150_000);
  await publishTwoCues(page, `Deck pages ${Date.now()}`, GRAPHIC);
  await page.evaluate(async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const id = decodeURIComponent(/#\/production\/([^/?#]+)/.exec(location.hash)![1]);
    const error = m.setDashboard(id, true).error ?? m.writeShowChange(id, (s) => {
      const cue = (label: string) => s.cues!.find((c) => c.label === label)!.id;
      const button = (id: string, kind: 'cue' | 'control', target: string, more = {}) => ({ id, kind, target, ...more });
      return {
        ...s,
        cues: s.cues!.map((c) => (c.label === 'Ben' ? { ...c, askFirst: true as const } : c)),
        dashboardPages: [{ id: 'match', name: 'Match', groups: [
          { id: 'g1', name: '', size: 'N' as const, buttons: [button('anna', 'cue', cue('Anna')), button('ben', 'cue', cue('Ben'))] },
          { id: 'g2', name: '', size: 'N' as const, buttons: [button('home', 'control', s.graphics[0].id, { control: 'step:f1', by: 2 }), button('goal', 'control', s.graphics[0].id, { control: 'event:goalA' })] },
        ] }, { id: 'first', name: 'Preview first', press: 'preview', groups: [
          { id: 'g3', name: '', size: 'N' as const, buttons: [button('p-anna', 'cue', cue('Anna')), button('p-ben', 'cue', cue('Ben')), ...['take', 'out', 'all-out'].map((verb) => ({ id: verb, kind: 'verb' as const, target: verb }))] },
        ] }],
      };
    }).error;
    if (error) throw new Error(error);
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
  });
  await page.reload();
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(2, { timeout: 20_000 });
  await shutStatusPanel(page);
  const deck = await pairPanel(page);
  await answerPanel(page);
  await page.getByTestId('panel-close').click();
  await expect(page.getByTestId('dashboard')).toHaveCount(0);
  await deck.hello();

  type Key = { id: string; look: string; offer?: string; value?: string; refused?: string; picks?: string };
  const key = (p: Json, id: string) => (p.buttons as Key[]).find((b) => b.id === id)!;
  const drawn = (id: string, pred: (b: Key) => boolean, what: string) => deck.deckPage('match', (p) => pred(key(p, id)), what);
  const push = (cap: string, seen: number, args?: Json, id?: string) => deck.action({ target: 'page:match', cap, instance: '', seen, ...(args ? { args } : {}), ...(id ? { id } : {}) });
  const program = page.frameLocator('[data-testid="program-stage"] iframe').first();

  const off = await drawn('anna', (b) => b.offer === 'take', 'Anna off air');
  expect((off.page.buttons as Key[]).map((b) => b.id)).toEqual(['anna', 'ben', 'home', 'goal']);
  expect(key(off.page, 'goal').refused).toBe(`${GRAPHIC} is off air`);
  expect(await push('event:goal', off.seen)).toMatchObject({ outcome: 'not-allowed', note: `${GRAPHIC} is off air` });

  // One press takes it; the same key pressed again as it was drawn, and the same press again, do nothing.
  const took = await push('event:anna', off.seen);
  expect(took.settled).toMatchObject({ outcome: 'accepted' });
  await expect(page.getByTestId('live-cue-chip')).toContainText('Anna');
  const up = await drawn('anna', (b) => b.look === 'air', 'Anna on air');
  expect(await push('event:anna', off.seen)).toMatchObject({ outcome: 'stale' });
  expect((await push('event:anna', off.seen, undefined, took.id)).outcome).toBe('duplicate');
  await expect(page.getByTestId('live-cue-chip')).toContainText('Anna');

  // Five quick presses of plus count five times its step, and the graphic's own action once.
  await expect(program.locator('#f1')).toHaveText(/^\d+$/, { timeout: 20_000 });
  const base = Number(await program.locator('#f1').textContent());
  const five = await Promise.all(Array.from({ length: 5 }, () => push('step:home', up.seen, { delta: 1 })));
  expect(five.map((r) => r.outcome)).toEqual(Array(5).fill('ran'));
  await expect(program.locator('#f1')).toHaveText(String(base + 10), { timeout: 20_000 });
  const counted = await drawn('home', (b) => b.value === String(base + 10), 'the new figure');
  expect((await push('event:goal', counted.seen)).settled).toMatchObject({ outcome: 'accepted' });
  await expect(program.locator('#f1')).toHaveText(String(base + 11), { timeout: 20_000 });

  // One that asks first is asked about on the page.
  const asks = await drawn('ben', (b) => b.offer === 'take', 'Ben off air');
  expect(await push('event:ben', asks.seen)).toMatchObject({ outcome: 'not-allowed', note: 'Asks first: answer on the page' });
  await expect(page.getByTestId('live-cue-chip')).toContainText('Anna');

  // Out by the same key. Two cues use the graphic, so its figure off air belongs to neither, and the key says so.
  const now = await drawn('anna', (b) => b.offer === 'out', 'Anna offers Out');
  expect((await push('event:anna', now.seen)).settled).toMatchObject({ outcome: 'accepted' });
  const down = await drawn('anna', (b) => b.offer === 'take' && b.look === 'off', 'Anna off air again');
  expect(key(down.page, 'home').refused, 'two cues use the graphic').toMatch(/Several cues use/);

  // A page where a press goes to Preview (preview-rules.md O2): a cue key and Take sent together, both as the keys were drawn before.
  const push2 = (cap: string, seen: number, about?: string) => deck.action({ target: 'page:first', cap, instance: '', seen, ...(about ? { args: { about } } : {}) });
  const second = (id: string, pred: (b: Key) => boolean, what: string) => deck.deckPage('first', (p) => pred(key(p, id)), what);
  const cueOf = (id: string) => key(first, `p-${id}`).picks!;
  const first = (await second('take', () => true, 'the page')).page;
  await (await push2('event:p-ben', down.seen)).settled;
  const ready = await second('take', (b) => b.value === 'Ben', 'Take of Ben');
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing');
  expect(await push2('event:take', ready.seen, cueOf('ben'))).toMatchObject({ outcome: 'not-allowed', note: 'Asks first: answer on the page' });
  const [, both] = await Promise.all([push2('event:p-anna', ready.seen), push2('event:take', ready.seen, cueOf('anna'))]);
  expect(both.settled).toMatchObject({ outcome: 'accepted' });
  await expect(page.getByTestId('live-cue-chip')).toContainText('Anna');
  // A press of what is on air sends nothing, and Take takes nothing off.
  const live = await second('take', (b) => /up already/.test(b.refused ?? ''), 'Take with Anna up');
  expect(key(live.page, 'p-anna')).toMatchObject({ look: 'air', picks: expect.any(String), preview: true });
  expect((await push2('event:p-anna', live.seen)).settled).toMatchObject({ outcome: 'accepted' });
  expect((await push2('event:take', live.seen, cueOf('anna'))).outcome).toBe('not-allowed');
  await expect(page.getByTestId('live-cue-chip')).toContainText('Anna');
  // Preview moved on the screen: a Take from before that is for nothing.
  expect((await push2('event:out', live.seen)).settled).toMatchObject({ outcome: 'accepted' });
  const free = await second('take', (b) => !b.refused, 'Take free again');
  // This deck pressed Ben and Take, and Ben never got to Preview: Anna, whom the key still says, does not air.
  expect((await push2('event:take', free.seen, cueOf('ben'))).outcome).toBe('stale');
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing');
  // For 0.7 s after a cue went off by another hand, Take does nothing (V5).
  await page.waitForTimeout(1_000);
  expect((await push2('event:take', free.seen, cueOf('anna'))).settled).toMatchObject({ outcome: 'accepted' });
  const again = await second('all-out', () => true, 'Anna up again');
  expect((await push2('event:all-out', again.seen)).settled).toMatchObject({ outcome: 'accepted' });
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing');
  await second('take', (b) => !b.refused, 'Take free once more');
  await page.waitForTimeout(2_100);
  await page.getByTestId('cue-list').locator('.pd-cue').filter({ hasText: 'Ben' }).getByTestId('select-cue').click();
  await second('take', (b) => b.value === 'Ben', 'Take of Ben again');
  expect((await push2('event:take', free.seen, cueOf('anna'))).outcome).toBe('stale');
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing');
  await deck.close();
});
