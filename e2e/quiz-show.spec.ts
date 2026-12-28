// covers: src/model/themeTokens.ts, src/templates/**
//
// THE QUIZ SHOW SET: the show board (answer count as a field, no lock), the two-player duel
// score, and the three game-show families they ship in. quiz-show.spec.ts is the only place
// the pick / reveal arc, the hidden rows and the duel runtime's leader mark are driven. The
// family tokens and palettes ride along because those nine designs are their only readers.
// covers: src/templates/{types/{quizShow,duelScore}.ts,scoreboards/{duelShared,sb2[678]}.ts,lowerThirds/lt{68,69,70}.ts}
//
// The rest of the Quiz Show kit: five more designs per game-show family and the pack that
// gathers all eight. quiz-show.spec.ts holds the kit's resolution (three looks and no other).
// covers: src/templates/{infoCards/card8[456],infographics/ig4[012],infographics/pack4/gameShowFacts,cornerBug/bug{38,39,40},gameTimers/gt0[789],startingSoon/ss2[234],shared/gameShowShapes}.ts
//
// WHAT A KIT CONTAINS is resolved in kit.ts + packs.ts and offered by the Browse step's kit half,
// so a pack edit or a change to `kitChoices` moves what the picker offers, what the count promises
// and what the production ends up holding. The three quiz kits are pinned in quiz-show.spec.ts.
// Unions with the `src/templates` covers line.
// covers: src/templates/{kit,packs}.ts
//
// A two-player quiz: the board, the score and the three looks to pick between, driven through
// the pick / reveal arc and the wizard's "Answers shown" choice.
// focus

import { test, expect, type Page } from '@playwright/test';
import { finishIntoNewEditor } from './_create';
import { chooseType, pickDesign } from './_browse';
import { installDoor } from './_door';
import type { SpxTemplate } from '../src/model/types';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

// THE QUIZ SHOW SET: a quiz board whose answer count is a FIELD, a two-player score, and the
// three game-show looks they ship in (sticker, showtime, arcade).
//
// The board's arc is three moments - the question, the contestant's pick, the correct answer -
// and the operator builds the graphic ONCE in the wizard, then duplicates it in the rundown per
// question. That is why "how many answers" cannot be baked into the markup the way the classic
// two-, three- and four-answer boards bake it: it has to travel with each copy's data.

// Each type's NEUTRAL scaffold (`noacg scaffold --type <t> --design neutral`, #769) runs the same
// arcs: the plain spine has to carry the machine and the runtime the catalog designs carry.
const QUIZ_DESIGNS = ['qz13', 'qz14', 'qz15', 'neutral:quiz-show'];
const SCORE_DESIGNS = ['sb26', 'sb27', 'sb28', 'neutral:duel-score'];

declare global {
  interface Window { __buildDesign(id: string, options: Record<string, unknown>): Promise<SpxTemplate> }
}

/** Put `window.__buildDesign` on the page: a catalog id, or `neutral:<type>` for that type's
 *  neutral scaffold, built with the given options. */
async function installBuilder(page: Page) {
  await page.evaluate(() => {
    window.__buildDesign = async (id, options) => {
      if (id.startsWith('neutral:')) {
        const { typeById } = await __noacgImport('/src/templates/types/registry.ts');
        const { neutralDesignFor } = await __noacgImport('/src/templates/types/neutralDesign.ts');
        const { variantFromType } = await __noacgImport('/src/templates/types/graphicType.ts');
        const type = typeById(id.slice('neutral:'.length))!;
        const design = neutralDesignFor(type);
        if (!design) throw new Error(`${type.id} has no neutral scaffold`);
        return variantFromType(type, design).create(options);
      }
      const { variantById } = await __noacgImport('/src/templates/catalog.ts');
      return variantById(id)!.create(options);
    };
  });
}

/** Build a design, load it into a frame, and drive it with operator events. The GSAP
 *  ticker is ticked by hand after each wait, so the arc is the same on a throttled runner. */
async function drive(
  page: Page,
  id: string,
  options: Record<string, unknown>,
  events: [string, Record<string, string>?][],
) {
  return page.evaluate(
    async ({ id, options, events }) => {
      const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
      const { validateTemplate } = await __noacgImport('/src/validation/validateTemplate.ts');
      const template = await window.__buildDesign(id, options);
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:absolute;left:-9999px;width:1920px;height:1080px';
      document.body.appendChild(frame);
      await new Promise((resolve) => { frame.onload = resolve; frame.srcdoc = composeDocument(template); });
      const doc = frame.contentDocument!;
      const win = frame.contentWindow as unknown as {
        play(): void;
        noacgDispatch(event: string, payload?: Record<string, string>): void;
        noacgMachineState(): { groups: Record<string, string> };
        gsap: { ticker: { tick(): void } };
        onerror: unknown;
      };
      const errors: string[] = [];
      win.onerror = (message: unknown) => { errors.push(String(message)); };
      const settle = async () => {
        for (let i = 0; i < 4; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 200));
          win.gsap.ticker.tick();
        }
      };
      const snapshot = () => ({
        rows: [...doc.querySelectorAll('.quiz-option')].map((row) =>
          [...row.classList].filter((name) => /^quiz-(sel|correct|wrong|dim|option-off)$/.test(name)).sort().join(' ')),
        answers: doc.querySelector('.quiz')?.getAttribute('data-answers') ?? null,
        root: doc.querySelector('.scoreboard')?.className ?? null,
        scores: [doc.getElementById('f1')?.textContent ?? '', doc.getElementById('f3')?.textContent ?? ''],
        groups: win.noacgMachineState().groups,
      });
      win.play();
      await settle();
      const steps = [snapshot()];
      for (const [event, payload] of events) {
        win.noacgDispatch(event, payload);
        await settle();
        steps.push(snapshot());
      }
      frame.remove();
      return {
        valid: validateTemplate(template).ok,
        errors,
        js: template.js,
        fields: template.fields.map((field) => `${field.title}=${field.value}`),
        steps,
      };
    },
    { id, options, events },
  );
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await installBuilder(page);
});

for (const id of QUIZ_DESIGNS) {
  test(`${id}: the pick lights up and can move, the reveal marks right and wrong, and a late pick is dropped`, async ({ page }) => {
    const run = await drive(page, id, {}, [
      ['pickC', { f6: 'C' }],
      ['pickA', { f6: 'A' }],
      ['clearPick', { f6: '' }],
      ['pickA', { f6: 'A' }],
      ['judge'],
      ['pickD', { f6: 'D' }],
    ]);
    expect(run.valid).toBe(true);
    expect(run.errors).toEqual([]);
    const [question, pickedC, pickedA, cleared, again, verdict, late] = run.steps;
    expect(question.rows).toEqual(['', '', '', '']);
    expect(pickedC.rows).toEqual(['', '', 'quiz-sel', '']);
    // Moving the pick is a self-transition on ONE state, never a state per answer.
    expect(pickedA.rows).toEqual(['quiz-sel', '', '', '']);
    expect(pickedA.groups.main).toBe('selected');
    expect(cleared.rows).toEqual(['', '', '', '']);
    expect(again.rows).toEqual(['quiz-sel', '', '', '']);
    // The board's default correct answer is B: A was the pick, so it is marked WRONG, not dimmed.
    expect(verdict.rows).toEqual(['quiz-wrong', 'quiz-correct', 'quiz-dim', 'quiz-dim']);
    expect(verdict.groups.main).toBe('reveal');
    // Nothing leaves the reveal on a pick event, so the verdict cannot be repainted by one.
    expect(late.rows).toEqual(verdict.rows);
  });

  test(`${id}: "Answers shown" hides the rows a question does not use, and they cannot be picked`, async ({ page }) => {
    const run = await drive(page, id, { content: { answerCount: '3', correctAnswer: 'C' } }, [
      ['pickD', { f6: 'D' }],
      ['pickB', { f6: 'B' }],
      ['judge'],
    ]);
    expect(run.fields).toContain('Answers shown=3');
    const [question, pickedHidden, pickedB, verdict] = run.steps;
    // Hidden at LOAD, before the entrance - which is what the wizard's preview shows.
    expect(question.answers).toBe('3');
    expect(question.rows).toEqual(['', '', '', 'quiz-option-off']);
    expect(pickedHidden.rows).toEqual(['', '', '', 'quiz-option-off']);
    expect(pickedB.rows).toEqual(['', 'quiz-sel', '', 'quiz-option-off']);
    expect(verdict.rows).toEqual(['quiz-dim', 'quiz-wrong', 'quiz-correct', 'quiz-dim quiz-option-off']);
  });

  test(`${id}: a count changed ON AIR resizes the board both ways and never shrinks an answer`, async ({ page }) => {
    // The operator duplicates the graphic per question, so the count arrives by update() on a
    // board whose stage fit has already measured it. Two things went wrong here and both were
    // silent: the panel's reserved height is a floor, so four answers -> two kept a four-answer
    // panel; and a row hidden with display:none has no box to measure, so two answers -> four
    // fitted the returning answers into nothing and shipped them small.
    const sizes = await page.evaluate(async (id) => {
      const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:absolute;left:-9999px;width:1920px;height:1080px';
      document.body.appendChild(frame);
      const template = await window.__buildDesign(id, { content: { answerCount: '2' } });
      await new Promise((resolve) => { frame.onload = resolve; frame.srcdoc = composeDocument(template); });
      const doc = frame.contentDocument!;
      const win = frame.contentWindow as unknown as { update(data: string): void; play(): void };
      await doc.fonts.ready;
      await new Promise((resolve) => setTimeout(resolve, 400));
      win.update('{}');
      win.play();
      const measure = () => ({
        box: Math.round(doc.querySelector('.quiz-box')!.getBoundingClientRect().height),
        fonts: [1, 2, 3, 4].map((n) => parseFloat(getComputedStyle(doc.getElementById(`f${n}`)!).fontSize)),
      });
      const two = measure();
      win.update(JSON.stringify({ f7: '4' }));
      await new Promise((resolve) => setTimeout(resolve, 200));
      const four = measure();
      win.update(JSON.stringify({ f7: '2' }));
      await new Promise((resolve) => setTimeout(resolve, 200));
      const twoAgain = measure();
      frame.remove();
      return { two, four, twoAgain };
    }, id);
    expect(sizes.four.box).toBeGreaterThan(sizes.two.box);
    expect(sizes.twoAgain.box).toBe(sizes.two.box);
    // Every answer keeps the size the design drew it at, including the two that came back.
    expect(new Set(sizes.four.fonts).size).toBe(1);
    expect(sizes.four.fonts).toEqual(sizes.two.fonts);
  });

  test(`${id}: the emitted runtime carries no lock and no audience result`, async ({ page }) => {
    const run = await drive(page, id, {}, []);
    // A function no arrow can ever call reads as though it works, and the generated file is
    // the user's to read.
    expect(run.js).not.toMatch(/function applyLock\b/);
    expect(run.js).not.toMatch(/function applyAudienceResult\b/);
    expect(run.js).toMatch(/function applyAnswerCount\b/);
  });
}

for (const id of SCORE_DESIGNS) {
  test(`${id}: a point moves the score and the leader, the final call marks the winner, a new game clears both`, async ({ page }) => {
    const run = await drive(page, id, {}, [
      ['pointA', { f1: '1' }],
      ['pointB', { f3: '1' }],
      ['pointB', { f3: '2' }],
      ['final'],
      ['newGame', { f1: '0', f3: '0' }],
    ]);
    expect(run.valid).toBe(true);
    expect(run.errors).toEqual([]);
    const [start, aLeads, tied, bLeads, final, fresh] = run.steps;
    expect(start.root).toBe('scoreboard');
    // The payload never passes through update(), so the leader mark proves scorePoint ran.
    expect(aLeads.root).toContain('scoreboard-lead-a');
    expect(tied.root).not.toMatch(/scoreboard-lead-/);
    expect(bLeads.scores).toEqual(['1', '2']);
    expect(bLeads.root).toContain('scoreboard-lead-b');
    // Scoring never moves the main group: the strip does not re-enter on every point.
    expect(bLeads.groups.main).toBe(start.groups.main);
    expect(final.root).toContain('scoreboard-final');
    expect(final.groups.result).toBe('final');
    // A show has rounds: the same press that zeroes the scores takes the result back to live.
    expect(fresh.scores).toEqual(['0', '0']);
    expect(fresh.groups.result).toBe('live');
    expect(fresh.root).toBe('scoreboard');
  });
}

// AN ANSWER WITH NO TEXT (#4606). It draws nothing and keeps its place, on every built-in board: a
// show can put up the question alone and fill the answers in one by one without the board moving.
const EVERY_QUIZ = [...Array.from({ length: 15 }, (_, i) => `qz${String(i + 1).padStart(2, '0')}`), 'neutral:quiz-show'];

/** Load a board and run update / dispatch steps on it, reading rows, marks and positions after each.
 *  `blank` empties the design's own starting answers, as a graphic saved with none has them. */
async function driveAnswers(page: Page, id: string, steps: ['update' | 'snap' | 'stopPlay' | string, Record<string, string>?][], blank: number[] = []) {
  return page.evaluate(async ({ id, steps, blank }) => {
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const template = await window.__buildDesign(id, {});
    let html = composeDocument(template);
    for (const n of blank) html = html.replace(new RegExp(`(id="f${n}">)[^<]*`), '$1');
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:absolute;left:-9999px;width:1920px;height:1080px';
    document.body.appendChild(frame);
    await new Promise((resolve) => { frame.onload = resolve; frame.srcdoc = html; });
    const doc = frame.contentDocument!;
    const win = frame.contentWindow as unknown as {
      update(data: string): void; play(): void; stop(): void;
      noacgDispatch(event: string, payload?: Record<string, string>): void;
      noacgMachineState(): { groups: Record<string, string> };
      noacgSnap(groups: Record<string, string>): void;
      gsap: { ticker: { tick(): void; lagSmoothing(threshold: number): void }; globalTimeline: { timeScale(n: number): void }; fromTo(...args: unknown[]): unknown };
    };
    await doc.fonts.ready;
    win.gsap.globalTimeline.timeScale(20);
    // A late tick moves the animations by all the time that passed, however busy the machine is.
    win.gsap.ticker.lagSmoothing(0);
    // Which rows were given a motion of their own (the pick's spring, the winner's pop).
    let popped: number[] = [];
    const rows = [...doc.querySelectorAll<HTMLElement>('.quiz-option')];
    const fromTo = win.gsap.fromTo;
    win.gsap.fromTo = (...args: unknown[]) => { popped.push(rows.indexOf(args[0] as HTMLElement)); return fromTo.apply(win.gsap, args); };
    const settle = async (ticks = 3) => {
      for (let i = 0; i < ticks; i += 1) { await new Promise((resolve) => setTimeout(resolve, 60)); win.gsap.ticker.tick(); }
    };
    const read = () => {
      const at = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(','); };
      const seen = {
        shown: rows.map((row, i) => (getComputedStyle(row.querySelector('.quiz-letter')!).visibility === 'visible' ? 'ABCD'[i] : '-')).join(''),
        marks: rows.map((row) => [...row.classList].filter((c) => /^quiz-(sel|correct|wrong|dim)$/.test(c)).join(' ')),
        chips: rows.map((row) => row.querySelector('.quiz-aud')?.textContent ?? ''),
        layout: [doc.querySelector('.quiz-box')!, doc.getElementById('f0')!, ...rows].map(at),
        sizes: rows.map((_, i) => getComputedStyle(doc.getElementById(`f${i + 1}`)!).fontSize),
        popped,
      };
      popped = [];
      return seen;
    };
    win.play();
    await settle();
    const out = [read()];
    for (const [verb, data] of steps) {
      if (verb === 'update') win.update(JSON.stringify(data));
      else if (verb === 'snap') { win.noacgSnap(win.noacgMachineState().groups); win.update(JSON.stringify(data ?? {})); }
      else if (verb === 'stopPlay') { win.stop(); await settle(); win.play(); }
      else win.noacgDispatch(verb, data);
      await settle(verb === 'stopPlay' ? 3 : 1);
      out.push(read());
    }
    frame.remove();
    return out;
  }, { id, steps, blank });
}

/** The letters a board of n shows with these answers empty. */
const shownFor = (n: number, empty: number[]) => 'ABCD'.slice(0, n).split('').map((l, i) => (empty.includes(i + 1) ? '-' : l)).join('');

test('an answer with no text draws nothing and keeps its place, on every built-in quiz', async ({ page }) => {
  // The boards run side by side: each is mostly waiting for its own clock.
  await Promise.all(EVERY_QUIZ.map(async (id) => {
    const n = /qz0[5-8]/.test(id) ? 2 : /qz(09|1[0-2])/.test(id) ? 3 : 4;
    const all = Array.from({ length: n }, (_, i) => i + 1);
    const patterns = [...all.map((i) => [i]), all];
    const words = (empty: number[]) => Object.fromEntries(all.map((i) => [`f${i}`, empty.includes(i) ? (i % 2 ? '' : '  ') : `Answer ${i}`]));
    const [, full, ...rest] = await driveAnswers(page, id, [['update', words([])], ...patterns.flatMap((empty) => [['update', words(empty)], ['update', words([])]] as ['update', Record<string, string>][])]);
    expect(full.shown, id).toBe(shownFor(n, []));
    patterns.forEach((empty, i) => {
      const [emptied, refilled] = [rest[2 * i], rest[2 * i + 1]];
      expect(emptied.shown, `${id} without ${empty}`).toBe(shownFor(n, empty));
      expect(emptied.layout, `${id} without ${empty}: nothing moves`).toEqual(full.layout);
      expect(refilled, `${id} with ${empty} back`).toEqual(full);
    });
    // Saved with its last answer empty, played with no Update, then filled on air.
    const [saved, , filled] = await driveAnswers(page, id, [['stopPlay'], ['update', words([])]], [n]);
    expect(saved.shown, `${id} saved without its last answer`).toBe(shownFor(n, [n]));
    // Within a pixel: the panel's reserve is rounded up from what it held at load.
    const off = (a: string[], b: string[]) => Math.max(...a.flatMap((box, i) => box.split(',').map((v, k) => Math.abs(Number(v) - Number(b[i].split(',')[k])))));
    expect(off(saved.layout, full.layout), `${id} saved without its last answer: same places`).toBeLessThanOrEqual(1);
    expect(off(filled.layout, saved.layout), `${id} filled on air: nothing moves`).toBeLessThanOrEqual(1);
    expect(filled.shown, id).toBe(full.shown);
    expect(filled.sizes, id).toEqual(full.sizes);
  }));
});

test('a spreadsheet question with two answers fits every built-in quiz', async ({ page }) => {
  await page.goto('/app');
  const refused = await page.evaluate(async () => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { readGraphicSheet } = await __noacgImport('/src/control/sheetCues.ts');
    const rows = [['Question', 'A', 'B', 'Correct'], ['True or false?', 'True', 'False', 'B']];
    const quizzes = Object.values(CATALOG).flat().filter((v) => v?.id.startsWith('qz')) as { id: string; create: (o: object) => Parameters<typeof readGraphicSheet>[1] }[];
    return { count: quizzes.length, errors: quizzes.flatMap((v) => { const read = readGraphicSheet(rows, v.create({})); return read.ok ? [] : [`${v.id}: ${read.error}`]; }) };
  });
  expect(refused).toEqual({ count: 15, errors: [] });
});

test('marks follow the answers in use, and a lit answer pops once', async ({ page }) => {
  // qz02: f1..f4 answers, f5 the key, f6 the pick, f7 the audience's percentages.
  const run = await driveAnswers(page, 'qz02', [
    ['update', { f3: '', f5: 'B' }],
    ['select', { f6: 'C' }],                 // 2: a pick of an answer that is not there
    ['update', { f3: 'Pluto' }],             // 3: it arrives, and the pick with it
    ['update', { f3: '' }],                  // 4
    ['lock'],
    ['judge'],                               // 6
    ['update', { f3: 'Pluto' }],             // 7: the wrong pick is told apart, B does not pop again
    ['update', { f4: '' }],                  // 8: an answer that carries no letter
    ['snap'],                                // 9: a recovery paints the same board
    ['update', { f2: '' }],                  // 10: the lit answer goes, and the verdict with it
    ['update', { f2: 'Mars' }],              // 11: and comes back
    ['update', { f5: 'D' }],                 // 12: a key corrected to an answer that is not there
    ['update', { f5: 'B' }],                 // 13
    ['audience', { f7: '1 | 2 | 3 | 4' }],   // 14
    ['update', { f2: '' }],                  // 15
    ['update', { f2: 'Mars' }],              // 16
  ]);
  const marks = run.map((s) => s.marks.map((m) => m.replace(/quiz-/g, '')));
  const verdict = ['dim', 'correct', 'wrong', 'dim'];
  const none = ['', '', '', ''];
  expect(marks[2]).toEqual(none);
  expect(marks[3]).toEqual(['', '', 'sel', '']);
  expect(marks[4]).toEqual(none);
  expect(marks[6]).toEqual(['dim', 'correct', 'dim', 'dim']);
  expect(run[6].popped).toEqual([1]);
  expect(marks[7]).toEqual(verdict);
  expect(run[7].popped).toEqual([2]);
  expect(marks[8]).toEqual(verdict);
  expect(run[8].popped).toEqual([]);
  expect(run[8].shown).toBe('ABC-');
  expect(marks[9]).toEqual(verdict);
  expect(marks[10]).toEqual(none);
  expect(marks[11]).toEqual(verdict);
  expect(marks[12]).toEqual(none);
  expect(marks[13]).toEqual(verdict);
  expect(run[14].chips).toEqual(['1%', '2%', '3%', '4%']);
  expect(marks[15]).toEqual(none);
  expect(run[15].chips).toEqual(['1%', '2%', '3%', '4%']);
  expect(marks[16]).toEqual(verdict);
  for (const step of run) expect(step.layout).toEqual(run[0].layout);
});

test('nothing follows the key before the verdict, and one Update can change an answer and the percentages', async ({ page }) => {
  for (const locked of [false, true]) {
    const run = await driveAnswers(page, 'qz02', [
      ['update', { f5: 'C' }],
      ['select', { f6: 'B' }],
      ...(locked ? [['lock'] as [string]] : []),
      ['update', { f1: 'x' }],
      ['update', { f3: '' }],
      ['update', { f3: 'M' }],
    ]);
    for (const step of run.slice(-2)) {
      expect(step.popped, 'the key\'s answer went or came: no other row moves').toEqual([]);
      expect(step.marks).toEqual(['', 'quiz-sel', '', '']);
    }
  }
  const run = await driveAnswers(page, 'qz02', [
    ['update', { f5: 'B', f3: '' }],
    ['select', { f6: 'C' }],
    ['lock'],
    ['judge'],
    ['audience', { f7: '1 | 2 | 3 | 4' }],
    ['update', { f3: 'Pluto', f7: '10 | 20 | 30 | 40' }],
    ['snap'],
    ['update', { f6: 'A' }],
    ['update', { f7: '11 | 20 | 30 | 39' }],
  ]);
  for (const step of run.slice(6, 8)) {
    expect(step.marks).toEqual(['quiz-dim', 'quiz-correct', 'quiz-wrong', 'quiz-dim']);
    expect(step.chips).toEqual(['10%', '20%', '30%', '40%']);
  }
  expect(run[6].popped).toEqual([2]);
  // A pick corrected under the percentages moves its own mark alone, and a percentage moves none.
  expect(run[8].marks).toEqual(['quiz-wrong', 'quiz-correct', 'quiz-dim', 'quiz-dim']);
  expect(run[8].popped).toEqual([0]);
  expect(run[9].marks).toEqual(run[8].marks);
  expect(run[9].popped).toEqual([]);
});

test('"Answers shown" and an empty answer work together', async ({ page }) => {
  for (const id of QUIZ_DESIGNS) {
    const run = await driveAnswers(page, id, [
      ['update', { f1: '', f7: '3' }],
      ['update', { f5: 'A' }],
      ['judge'],
      ['update', { f1: 'Paris' }],
    ]);
    expect(run[1].shown, id).toBe('-BC-');
    expect(run[3].marks, id).toEqual(['', '', '', '']);
    expect(run[4].marks[0], id).toBe('quiz-correct');
  }
});

test('the wizard offers the answer count and the correct answer, and not the contestant\'s pick', async ({ page }) => {
  await page.goto('/app');
  await expect(page.locator('.wz-modal')).toBeVisible();
  await page.locator('[data-entry="template"]').click();
  await chooseType(page, 'Quiz');
  await pickDesign(page, 'Sticker Quiz');
  await page.getByRole('button', { name: 'Next →' }).click(); // Fields

  const setup = page.getByTestId('wz-setup');
  await expect(setup.getByTestId('wz-setup-correctAnswer')).toBeVisible();
  // The pick is written by the Pick buttons (`set`), which makes it live state exactly as a
  // carried payload is - it is not something to decide while building the graphic.
  await expect(setup.getByTestId('wz-setup-selectedAnswer')).toHaveCount(0);
  await setup.getByTestId('wz-setup-answerCount-opt-2').click();

  await finishIntoNewEditor(page);
  await expect(page.locator('.wz-modal')).toBeHidden();
  const fields = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    return Object.fromEntries(useTemplateStore.getState().template.fields.map((f) => [f.title, f.value]));
  });
  expect(fields['Answers shown']).toBe('2');
});

test('each game-show look is its own quiz kit, a whole show in that one Style', async ({ page }) => {
  const kits = await page.evaluate(async () => {
    const { packById, resolvePack } = await __noacgImport('/src/templates/packs.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { validateTemplate } = await __noacgImport('/src/validation/validateTemplate.ts');
    const out: Record<string, { family: string; designs: string[]; starter: number; problems: string[] }> = {};
    for (const id of ['sticker-quiz', 'showtime-quiz', 'arcade-quiz']) {
      const pack = packById(id)!;
      const cells = resolvePack(pack);
      const problems: string[] = [];
      for (const cell of cells) {
        const variant = variantById(cell.designId)!;
        if (variant.styleTag !== pack.family) problems.push(`${cell.designId} is ${variant.styleTag}, not ${pack.family}`);
        if (!validateTemplate(variant.create()).ok) problems.push(`${cell.designId} does not validate`);
      }
      out[id] = { family: pack.family, designs: cells.map((cell) => cell.designId), starter: pack.starter.length, problems };
    }
    return out;
  });
  expect(Object.fromEntries(Object.entries(kits).map(([id, kit]) => [id, kit.family]))).toEqual({
    'sticker-quiz': 'sticker',
    'showtime-quiz': 'showtime',
    'arcade-quiz': 'arcade',
  });
  for (const kit of Object.values(kits)) {
    expect(kit.problems).toEqual([]);
    // A whole show: eight graphics, eight different designs, all ticked by default, and the
    // quiz board leads because it is the kit's cover.
    expect(new Set(kit.designs).size).toBe(8);
    expect(kit.starter).toBe(8);
    expect(kit.designs[0]).toMatch(/^qz/);
  }
});

test('each game-show family holds the eight graphics of the kit', async ({ page }) => {
  const families = await page.evaluate(async () => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const all = Object.values(CATALOG).flat();
    return Object.fromEntries(
      ['sticker', 'showtime', 'arcade'].map((family) => [
        family,
        all.filter((variant) => variant.styleTag === family).map((variant) => variant.category).sort(),
      ]),
    );
  });
  for (const family of ['sticker', 'showtime', 'arcade']) {
    expect(families[family]).toEqual(['corner-bug', 'game-timer', 'info-card', 'infographic', 'lower-third', 'quiz', 'scoreboard', 'starting-soon']);
  }
});
