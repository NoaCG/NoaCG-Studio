// A DEBATE BOARD'S TWO CLOCKS THROUGH A RESEND, ON A REAL OUTPUT (#2161). The real /output shell with
// its real boot, stage and machine, and the real dc01 document; only the backend is stood in for, as
// in output-typed-recovery.spec.ts, and it serves the rows a production page writes. Every Take and
// ✎ Update resends the cue's whole value set, and the cue keeps its plain allowance for both clocks.
// Each row's time is set back from now, so a minute of debate takes no minute of test.
// covers: src/output/main.ts, src/model/countRecovery.ts, src/preview/composeDocument.ts, src/components/home/PlayoutMonitors.tsx, src/control/matchClockWire.ts, src/assets/settlePress.ts, src/control/machineFollow.ts, src/templates/scoreboards/debateFloor.ts, src/templates/scoreboards/debateEngineUpgrade.ts

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { quietRpcBody } from './_quietLog';
import { test, expect, type Page, type Route } from '@playwright/test';
import { standInBackendConfig } from './_backend';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { installDoor } from './_door';
import { SHOT_FIELD, withShotClock } from './_shotClock';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

const BACKEND = 'https://debate.supabase.test';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
};
const EPOCH = '00000000-0000-4000-8000-0000000000d1';
const GRAPHIC = 'Debate';

type Spec = { html: string; css: string; js: string; resolution: { width: number; height: number; label: string }; fps: number };
type Row = { id: number; seq: number; graphic: string; msg: Record<string, unknown>; created_at: string };
type Report = { data: Record<string, string>; state: unknown; seq: number };

interface Debate {
  /** The cue's whole value set: what every Take and ✎ Update sends. */
  cue: Record<string, string>;
  /** Write a row to the log, `ago` milliseconds in the past. */
  write: (msg: Record<string, unknown>, ago?: number) => void;
  /** The output's last report of the board, handed back to an output that boots. */
  report: () => Report | null;
  /** The board is on air with this report, before any output has booted. */
  onAirWith: (report: Report) => void;
  /** Another output page of the same production, beside the first. */
  alsoOn: (other: Page) => Promise<void>;
}

/** A released older engine, as a board saved on it carries it (scripts/fixtures/debate-engine/). */
const olderEngine = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../scripts/fixtures/debate-engine/${name}.js`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

/** The real dc01 and its field defaults, and the stand-in backend following one growing log. `design`
 *  is another catalog design in the board's place. With
 *  `savedOn`, the board is one saved on that older engine, as its library record still holds it. */
async function openDebate(page: Page, savedOn?: string, design = 'dc01', change: (spec: Spec) => Spec = (spec) => spec): Promise<Debate> {
  await page.goto('/app#/home');
  const { spec: made, cue } = await page.evaluate(async (id) => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { seedValues } = await __noacgImport('/src/model/shows.ts');
    const template = variantById(id)!.create({});
    const { html, css, js, resolution, fps } = template;
    return { spec: { html, css, js, resolution, fps }, cue: seedValues(template.fields) as Record<string, string> };
  }, design) as { spec: Spec; cue: Record<string, string> };
  const spec = change(made);
  if (savedOn) {
    const start = spec.js.indexOf("// ---- The debate floor's two clocks");
    const tail = '} else {\n  paintIdleDebateClocks();\n}\n';
    const end = spec.js.indexOf(tail, start) + tail.length;
    expect(start, 'dc01 carries the engine header').toBeGreaterThanOrEqual(0);
    expect(end, 'and its closing lines after it').toBeGreaterThan(start + tail.length);
    spec.js = spec.js.slice(0, start) + olderEngine(savedOn) + spec.js.slice(end);
  }

  const rows: Row[] = [];
  let reported: Report | null = null;
  let on = false;
  const serve = async (to: Page): Promise<void> => {
    // There is no socket to join here, so rows arrive on the follow's poll floor (CONTROL_POLL_MS, 30 s).
    // The same poll, run more often in the shell's own document: never in a graphic's.
    await to.addInitScript(() => {
      if (window !== window.top) return;
      const every = window.setInterval.bind(window);
      window.setInterval = ((run: TimerHandler, ms?: number) => every(run, ms === 30_000 ? 200 : ms)) as typeof window.setInterval;
    });
    await standInBackendConfig(to, BACKEND);
    await to.route(`${BACKEND}/**`, async (route: Route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      const path = new URL(req.url()).pathname;
      const json = (body: unknown) => route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (path.endsWith('/rpc/control_output_resolve')) {
        return json({
          id: '00000000-0000-4000-8000-0000000000d2',
          title: 'Debate Probe',
          output: {
            v: 1,
            resolution: spec.resolution,
            graphics: [{ key: GRAPHIC, ...spec, assets: [], layer: 20 }],
            cues: [],
            ver: { n: 1, at: new Date().toISOString(), h: 'abcdef0123456789', g: {} },
          },
          live: reported ? { [GRAPHIC]: { ...reported, event: 1000 + reported.seq } } : {},
          last_event_id: 0,
          epoch: EPOCH,
          legacy: false,
        });
      }
      if (path.endsWith('/rpc/control_output_tail_seq')) {
        const after = Number((req.postDataJSON() as { p_after?: number }).p_after ?? 0);
        const head = { seq: rows.length, graphics: on ? { [GRAPHIC]: { on: true } } : {} };
        return json({ epoch: EPOCH, rows: rows.filter((r) => r.seq > after).slice(0, 500), head });
      }
      if (path.endsWith('/rpc/control_output_report_seq')) {
        const b = req.postDataJSON() as { p_data: Record<string, string>; p_state: unknown; p_seq: number };
        reported = { data: b.p_data, state: b.p_state, seq: b.p_seq };
        return json(null);
      }
      return json([]);
    });
  };
  await serve(page);
  return {
    cue,
    write: (msg, ago = 0) => {
      const seq = rows.length + 1;
      rows.push({ id: 1000 + seq, seq, graphic: GRAPHIC, msg, created_at: new Date(Date.now() - ago).toISOString() });
      if (msg.t === 'play') on = true;
      if (msg.t === 'stop') on = false;
    },
    report: () => reported,
    onAirWith: (report) => {
      reported = report;
      on = true;
    },
    alsoOn: serve,
  };
}

const board = (page: Page) => page.frameLocator(`iframe[title="${GRAPHIC}"]`);
const clockA = (page: Page) => board(page).locator('#f5');
const clockB = (page: Page) => board(page).locator('#f6');
const round = (page: Page) => board(page).locator('#f0');

/** "04:20" -> 260. What is not a clock's time reads as NaN, so no bound passes on it. */
const seconds = (text: string | null): number => {
  const hit = /^(\d\d):(\d\d)$/.exec((text ?? '').trim());
  return hit ? Number(hit[1]) * 60 + Number(hit[2]) : Number.NaN;
};
const read = async (clock: ReturnType<typeof clockA>): Promise<number> => seconds(await clock.textContent());

/** On air at full time, and heard: the Take is the cue's whole set, then the entrance. */
async function takeTheBoard(page: Page, debate: Debate): Promise<void> {
  await page.goto('/output?production=debate-probe');
  await expect(page.locator(`iframe[title="${GRAPHIC}"]`)).toBeAttached({ timeout: 30_000 });
  debate.write({ t: 'update', data: debate.cue });
  debate.write({ t: 'play' });
  await expect(page.locator('body')).toHaveAttribute('data-plays', '1', { timeout: 30_000 });
  await expect(clockA(page)).toHaveText('05:00');
  await expect(clockB(page)).toHaveText('05:00');
}

/** A has spoken for a minute and banked 04:00; B took the floor 40 s ago and reads about 04:20.
 *  The two Switches reach the board in one poll. On a busy runner a frame can fall between the
 *  second one's stamp and its event, so the first one's runSpeakerA runs after B has the floor
 *  (#2731: B read 06:01, then counted from 05:21). The engine ignores that overtaken call
 *  (debateFloor.ts); verified by delaying every dispatch a frame, with the race in
 *  scripts/speaking-timer.test.mjs. */
async function aThenB(page: Page, debate: Debate): Promise<void> {
  debate.write({ t: 'event', event: 'switch' }, 100_000);
  debate.write({ t: 'event', event: 'switch' }, 40_000);
  await expect(clockA(page)).toHaveText('04:00', { timeout: 20_000 });
  await expect.poll(() => read(clockB(page)), { timeout: 20_000 }).toBeLessThanOrEqual(260);
}

/** ✎ Update with a new round title: the title moves, and the cue's two plain times ride with it. */
async function updateTheRound(page: Page, debate: Debate, title: string, values: Record<string, string> = {}): Promise<void> {
  debate.write({ t: 'update', data: { ...debate.cue, ...values, f0: title } });
  await expect(round(page)).toHaveText(title, { timeout: 20_000 });
}

/** A Take on air: the cue's whole set, then the entrance, heard as the board's `plays`th. */
async function takeOnAir(page: Page, debate: Debate, plays: string): Promise<void> {
  debate.write({ t: 'update', data: debate.cue });
  debate.write({ t: 'play' });
  await expect(page.locator('body')).toHaveAttribute('data-plays', plays, { timeout: 20_000 });
}

/** The floor has passed from `from` to `to`, on the screen: `to` counts and `from` holds still. */
async function floorPassed(page: Page, from: ReturnType<typeof clockA>, to: ReturnType<typeof clockA>, startedAt: number): Promise<void> {
  await expect.poll(() => read(to), { timeout: 10_000, message: 'the speaker given the floor counts' }).toBeLessThan(startedAt);
  const held = await read(from);
  await page.waitForTimeout(1_200);
  expect(await read(from), 'the speaker who gave it up holds still').toBe(held);
}

/** Whose rail the floor's marker has grown: each is a stub until its speaker has the floor. */
const railsFavour = (page: Page): Promise<'a' | 'b' | 'neither'> =>
  board(page).locator('.scoreboard').evaluate((root) => {
    const width = (rail: string) => root.querySelector(`.scoreboard-rail-${rail}`)!.getBoundingClientRect().width;
    const [a, b] = [width('a'), width('b')];
    return a > b * 2 ? 'a' : b > a * 2 ? 'b' : 'neither';
  });

/** The floor has passed, on the wire and in the report: one stamp, on `to`, and the machine beside it. */
async function reportNames(debate: Debate, running: 'f5' | 'f6', floor: string): Promise<void> {
  const held = running === 'f5' ? 'f6' : 'f5';
  await expect.poll(() => {
    const report = debate.report();
    const groups = (report?.state as { groups?: Record<string, string> } | null)?.groups;
    return report ? [/@[1-9]/.test(report.data[running]), /@[1-9]/.test(report.data[held]), groups?.floor] : null;
  }, { timeout: 20_000 }).toEqual([true, false, floor]);
}

test('a Take on air in A\'s first turn: the next Switch hands over to B on the wire and on the screen', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  debate.write({ t: 'event', event: 'switch' }, 60_000);
  await expect.poll(() => read(clockA(page)), { timeout: 20_000 }).toBeLessThanOrEqual(240);

  await takeOnAir(page, debate, '2');
  debate.write({ t: 'event', event: 'switch' });
  await floorPassed(page, clockA(page), clockB(page), 300);
  await reportNames(debate, 'f6', 'speakerB');
});

test('a Take on air in A\'s second turn: the next Switch hands over to B on the wire and on the screen', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  await aThenB(page, debate);
  debate.write({ t: 'event', event: 'switch' }, 10_000);
  await expect.poll(() => read(clockA(page)), { timeout: 20_000 }).toBeLessThanOrEqual(230);

  await takeOnAir(page, debate, '2');
  debate.write({ t: 'event', event: 'switch' });
  await floorPassed(page, clockA(page), clockB(page), 270);
  await reportNames(debate, 'f6', 'speakerB');
});

test('a Take on air with B speaking: the floor stays with B until the next Switch hands it to A', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  await aThenB(page, debate);
  await expect.poll(() => railsFavour(page), { timeout: 5_000 }).toBe('b');

  await takeOnAir(page, debate, '2');
  await reportNames(debate, 'f6', 'speakerB');
  // The floor's marker says it too, once the entrance has settled.
  await expect.poll(() => railsFavour(page), { timeout: 10_000 }).toBe('b');
  debate.write({ t: 'event', event: 'switch' });
  await floorPassed(page, clockB(page), clockA(page), 240);
  await reportNames(debate, 'f5', 'speakerA');
});

test('an output booting with no pose plays the board again: the running clock keeps counting, and the floor passes as the wire says', async ({ page }) => {
  // src/output/main.ts `onWithoutPose`: data from the report, then play(), and no data after it.
  const debate = await openDebate(page);
  debate.onAirWith({
    data: { ...debate.cue, f5: `04:00@${Date.now() - 20_000}/05:00/05:00`, f6: '04:30@/05:00/05:00' },
    state: null,
    seq: 0,
  });
  await page.goto('/output?production=debate-probe');
  await expect.poll(() => read(clockA(page)), { timeout: 30_000 }).toBeLessThanOrEqual(220);
  await expect(clockB(page)).toHaveText('04:30');
  const a = await read(clockA(page));
  await expect.poll(() => read(clockA(page)), { timeout: 5_000, message: 'play() has not stopped it' }).toBeLessThan(a);

  debate.write({ t: 'event', event: 'switch' });
  await floorPassed(page, clockA(page), clockB(page), 270);
  await reportNames(debate, 'f6', 'speakerB');
});

/** What the production page sends for a Snap: the pose, then the cue's values (graphicVerbs.ts). */
async function snapTheBoard(page: Page, debate: Debate, snap: Record<string, string> | null, title: string): Promise<void> {
  debate.write({ t: 'snap', snap });
  debate.write({ t: 'update', data: { ...debate.cue, f0: title } });
  await expect(round(page)).toHaveText(title, { timeout: 20_000 });
}

/** The report says nobody is speaking, each clock at its time, and the machine at rest. */
async function reportRests(debate: Debate, a: string): Promise<void> {
  await expect.poll(() => {
    const report = debate.report();
    const groups = (report?.state as { groups?: Record<string, string> } | null)?.groups;
    return report ? [report.data.f5.split('@')[0], /@[1-9]/.test(report.data.f5), /@[1-9]/.test(report.data.f6), groups?.floor] : null;
  }, { timeout: 20_000 }).toEqual([a, false, false, 'armed']);
}

for (const [how, snap] of [['every group to its start', null], ['the floor to Armed', { floor: 'armed' }]] as const) {
  test(`a Snap of ${how} with A speaking lands at rest: nobody speaks, the clocks hold, and the next Switch opens with A`, async ({ page }) => {
    const debate = await openDebate(page);
    await takeTheBoard(page, debate);
    debate.write({ t: 'event', event: 'switch' }, 60_000);
    await expect.poll(() => read(clockA(page)), { timeout: 20_000 }).toBeLessThanOrEqual(240);

    await snapTheBoard(page, debate, snap, 'SNAPPED');
    await expect.poll(() => railsFavour(page), { timeout: 10_000 }).toBe('neither');
    const held = await clockA(page).textContent();
    await page.waitForTimeout(1_200);
    await expect(clockA(page), 'nobody is counting').toHaveText(held!);
    await expect(clockB(page)).toHaveText('05:00');
    await reportRests(debate, held!);

    debate.write({ t: 'event', event: 'switch' });
    await floorPassed(page, clockB(page), clockA(page), seconds(held));
    await reportNames(debate, 'f5', 'speakerA');
  });
}

test('a Snap of the floor to the other speaker moves the wire with it', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  debate.write({ t: 'event', event: 'switch' }, 60_000);
  await expect.poll(() => read(clockA(page)), { timeout: 20_000 }).toBeLessThanOrEqual(240);

  await snapTheBoard(page, debate, { floor: 'speakerB' }, 'TO B');
  await floorPassed(page, clockA(page), clockB(page), 300);
  await reportNames(debate, 'f6', 'speakerB');
  debate.write({ t: 'event', event: 'switch' });
  await floorPassed(page, clockB(page), clockA(page), 240);
  await reportNames(debate, 'f5', 'speakerA');
});

test('a Snap that reaches a board already down brings it back: the next Switch names one speaker on the wire and on the screen', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  await aThenB(page, debate);
  debate.write({ t: 'stop' });
  await expect.poll(() => debate.report()?.data.f5 ?? '', { timeout: 20_000 }).toContain('@out/');

  await snapTheBoard(page, debate, { floor: 'speakerB' }, 'BACK TO B');
  await expect.poll(() => read(clockB(page)), { timeout: 10_000 }).toBeLessThan(260);
  debate.write({ t: 'event', event: 'switch' });
  await floorPassed(page, clockB(page), clockA(page), 240);
  await reportNames(debate, 'f5', 'speakerA');
});

test('a Snap to rest that reaches a board already down ends its off-air mark too: the next Switch opens with A on both', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  await aThenB(page, debate);
  debate.write({ t: 'stop' });
  await expect.poll(() => debate.report()?.data.f5 ?? '', { timeout: 20_000 }).toContain('@out/');

  await snapTheBoard(page, debate, null, 'BACK AT REST');
  debate.write({ t: 'event', event: 'switch' });
  await expect.poll(() => read(clockA(page)), { timeout: 10_000 }).toBeLessThan(240);
  await reportNames(debate, 'f5', 'speakerA');
});

test('every floor state stays enterable by an instant Snap in the board itself, whichever speaker came before', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  const landed = await page.frameLocator(`iframe[title="${GRAPHIC}"]`).locator('.scoreboard').evaluate((root) => {
    const w = root.ownerDocument.defaultView as unknown as { noacgSnap: (a: Record<string, string> | null) => { groups: Record<string, string> } };
    return [
      w.noacgSnap({ floor: 'speakerA' }).groups.floor,
      w.noacgSnap({ floor: 'armed' }).groups.floor,
      w.noacgSnap({ floor: 'speakerB' }).groups.floor,
      w.noacgSnap(null).groups.floor,
      w.noacgSnap({ floor: 'speakerB' }).groups.floor,
      w.noacgSnap({ floor: 'speakerA' }).groups.floor,
    ];
  });
  expect(landed).toEqual(['speakerA', 'armed', 'speakerB', 'armed', 'speakerB', 'speakerA']);
});

test('a debate board whose animation region is hand-written, with no machine runtime, still loads and counts after an Out and a Take', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/app#/home');
  const after = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const { ANIMATION_MARK_CLOSE, ANIMATION_MARK_OPEN } = await __noacgImport('/src/templates/lowerThirds/animPresets.ts');
    const template = variantById('dc01')!.create({});
    const start = template.js.indexOf(ANIMATION_MARK_OPEN);
    const end = template.js.indexOf(ANIMATION_MARK_CLOSE) + ANIMATION_MARK_CLOSE.length;
    const handWritten = 'function buildInTimeline() { return gsap.timeline(); }\nfunction buildOutTimeline() { return gsap.timeline(); }';
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:-4000px;top:0;width:1920px;height:1080px;border:0;';
    document.body.appendChild(frame);
    await new Promise((loaded) => {
      frame.onload = loaded;
      frame.srcdoc = composeDocument({ ...template, js: template.js.slice(0, start) + handWritten + template.js.slice(end) });
    });
    const w = frame.contentWindow as unknown as Record<string, (arg?: string) => void>;
    const read = () => frame.contentDocument!.querySelector('#f5')!.textContent;
    w.update(JSON.stringify({ f5: '04:00' }));
    w.play();
    w.runSpeakerA();
    w.stop();
    w.play();
    w.runSpeakerA();
    await new Promise((r) => setTimeout(r, 1_300));
    return { machine: typeof w.noacgMachinePlay, shown: read() };
  });
  expect(after.machine, 'this board has no machine runtime').toBe('undefined');
  expect(errors, 'nothing threw while the board loaded').toEqual([]);
  expect(seconds(after.shown), 'the speaker counts again after the Take').toBeLessThan(240);
});

test('the runtime bench presses every arrow of the floor, each from the state it starts in', async ({ page }) => {
  await page.goto('/app');
  const skipped = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const bench = await __noacgImport('/src/validation/runtimeBench.ts');
    const result = await bench.benchTemplateRuntime(variantById('dc01')!.create({}), { fieldPaints: true });
    return [...result.errors, ...result.warnings].filter((f) => f.rule === 'bench-events-skipped').map((f) => f.message);
  });
  expect(skipped).toEqual([]);
});

test('a Switch that reaches a board already down starts nothing, and the Take after it starts over', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  await aThenB(page, debate);

  debate.write({ t: 'stop' });
  debate.write({ t: 'event', event: 'switch' });
  await page.waitForTimeout(1_500);
  await takeOnAir(page, debate, '2');
  await expect(clockA(page)).toHaveText('05:00');
  await expect(clockB(page)).toHaveText('05:00');
  await page.waitForTimeout(1_500);
  await expect(clockA(page), 'nothing is counting').toHaveText('05:00');
  await expect(clockB(page)).toHaveText('05:00');

  debate.write({ t: 'event', event: 'switch' });
  await floorPassed(page, clockB(page), clockA(page), 300);
  await reportNames(debate, 'f5', 'speakerA');
});

test('the production page\'s own Re-take: the next Switch hands over on PROGRAM too', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'Debate Floor' });
  await openProductionWithCurrent(page, 'Debate Retake');
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  const a = program.locator('#f5');
  const b = program.locator('#f6');
  await page.getByTestId('verb-take').click();
  await expect(a).toHaveText('05:00');
  const pass = page.getByTestId('cue-action-switch');

  await pass.click();
  await expect.poll(() => read(a), { timeout: 10_000 }).toBeLessThan(300);
  await page.getByTestId('verb-retake').click();
  await expect(page.getByTestId('machine-state-chip')).toContainText('Speaker A speaking');
  await pass.click();
  await expect.poll(() => read(b), { timeout: 10_000, message: 'B counts' }).toBeLessThan(300);
  const held = await read(a);
  await page.waitForTimeout(1_200);
  expect(await read(a), 'A holds still').toBe(held);
  await expect(page.getByTestId('machine-state-chip')).toContainText('Speaker B speaking');
});

test('an Update mid-debate leaves a waiting speaker\'s banked time where it stands, and the first speech running', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  await aThenB(page, debate);

  await updateTheRound(page, debate, 'REBUTTAL');
  await expect(clockA(page), 'the waiting speaker keeps the time they banked').toHaveText('04:00');
  const b = await read(clockB(page));
  expect(b, 'the speaker on the floor keeps counting from their own time').toBeLessThanOrEqual(260);
  await expect.poll(() => read(clockB(page)), { timeout: 5_000, message: 'and the clock still runs' }).toBeLessThan(b);
});

test('an Update in a speaker\'s second turn leaves the running clock where it stands, still running', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  await aThenB(page, debate);

  // A's clock no longer starts from what the cue sends, and no Update has touched it yet.
  debate.write({ t: 'event', event: 'switch' });
  await expect.poll(() => read(clockA(page)), { timeout: 20_000 }).toBeLessThan(240);
  const banked = await read(clockB(page));
  expect(banked).toBeLessThanOrEqual(260);

  await updateTheRound(page, debate, 'CLOSING');
  const a = await read(clockA(page));
  expect(a, 'a running clock is not put back to the cue\'s time').toBeLessThan(240);
  await expect.poll(() => read(clockA(page)), { timeout: 5_000, message: 'and it does not stop' }).toBeLessThan(a);
  expect(await read(clockB(page))).toBe(banked);
});

test('a time retyped mid-debate still applies, on the running clock and the waiting one, and the floor passes as before', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  await aThenB(page, debate);

  // The chair corrects the waiting speaker: held at the new time.
  await updateTheRound(page, debate, 'CORRECTED', { f5: '02:30' });
  await expect(clockA(page)).toHaveText('02:30');
  // …and the speaker on the floor: on from the new time, still running.
  await updateTheRound(page, debate, 'CORRECTED TWICE', { f5: '02:30', f6: '03:00' });
  await expect.poll(() => read(clockB(page)), { timeout: 5_000 }).toBeLessThanOrEqual(180);
  const b = await read(clockB(page));
  expect(b).toBeGreaterThan(170);
  await expect.poll(() => read(clockB(page)), { timeout: 5_000 }).toBeLessThan(b);

  // The next resend carries the corrected times: nothing moves, and A has not gone back to 05:00.
  await updateTheRound(page, debate, 'RESENT', { f5: '02:30', f6: '03:00' });
  await expect(clockA(page)).toHaveText('02:30');
  expect(await read(clockB(page))).toBeLessThanOrEqual(180);

  // The floor passes to A: the corrected clock was still the running one, and it banks.
  debate.write({ t: 'event', event: 'switch' });
  await expect.poll(() => read(clockA(page)), { timeout: 20_000 }).toBeLessThan(150);
  const banked = await read(clockB(page));
  expect(banked).toBeLessThanOrEqual(180);
  await page.waitForTimeout(1_500);
  expect(await read(clockB(page)), 'B is held once the floor has passed').toBe(banked);
});

test('an output that reboots mid-debate keeps both clocks through the next Update', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  await aThenB(page, debate);
  await updateTheRound(page, debate, 'BEFORE THE REBOOT');
  // The report that banks it has reached the backend, holding this Update.
  await expect.poll(() => debate.report()?.data.f0 ?? null, { timeout: 20_000 }).toBe('BEFORE THE REBOOT');

  await page.reload();
  await expect(round(page)).toHaveText('BEFORE THE REBOOT', { timeout: 30_000 });
  await expect(clockA(page)).toHaveText('04:00');
  await expect.poll(() => read(clockB(page)), { timeout: 20_000 }).toBeLessThanOrEqual(260);

  await updateTheRound(page, debate, 'AFTER THE REBOOT');
  await expect(clockA(page)).toHaveText('04:00');
  const b = await read(clockB(page));
  expect(b).toBeLessThanOrEqual(260);
  await expect.poll(() => read(clockB(page)), { timeout: 5_000 }).toBeLessThan(b);
});

test('a Take after an Out starts the board over from the cue\'s time, nobody speaking', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  await aThenB(page, debate);

  // The Out holds B: two reads apart, the same time.
  debate.write({ t: 'stop' });
  let last = Number.NaN;
  await expect.poll(async () => {
    const was = last;
    last = await read(clockB(page));
    return last === was;
  }, { timeout: 20_000, intervals: [1_200] }).toBe(true);

  debate.write({ t: 'update', data: debate.cue });
  debate.write({ t: 'play' });
  await expect(page.locator('body')).toHaveAttribute('data-plays', '2', { timeout: 20_000 });
  await expect(clockA(page)).toHaveText('05:00');
  await expect(clockB(page)).toHaveText('05:00');

  // Nobody has the floor, so the next Switch opens with A, and B waits at its full time.
  debate.write({ t: 'event', event: 'switch' });
  await expect.poll(() => read(clockA(page)), { timeout: 20_000 }).toBeLessThan(300);
  await expect(clockB(page)).toHaveText('05:00');
});

test('a Take on air is a resend: neither clock moves, and the report says what is on screen', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  await aThenB(page, debate);
  const before = await read(clockB(page));

  debate.write({ t: 'update', data: { ...debate.cue, f0: 'TAKEN AGAIN' } });
  debate.write({ t: 'play' });
  await expect(page.locator('body')).toHaveAttribute('data-plays', '2', { timeout: 20_000 });
  await expect(clockA(page)).toHaveText('04:00');
  const b = await read(clockB(page));
  expect(b).toBeLessThanOrEqual(before);
  await expect.poll(() => read(clockB(page)), { timeout: 5_000 }).toBeLessThan(b);

  // A's value is held where it banked, B's still says when it started: a reboot paints this.
  await expect.poll(() => debate.report()?.data.f0 ?? null, { timeout: 20_000 }).toBe('TAKEN AGAIN');
  expect(debate.report()!.data.f5).toMatch(/^04:00@\//);
  expect(debate.report()!.data.f6).toMatch(/^05:00@[1-9]/);
});

test('a page opened on air reads a debate clock\'s report as the cue holds it', async ({ page }) => {
  const debate = await openDebate(page);
  const asCue = await page.evaluate(async () => {
    const { reportAsCueHolds } = await __noacgImport('/src/control/matchClockWire.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    return reportAsCueHolds(variantById('dc01')!.create({}).html, { f0: 'ROUND', f5: '05:00@/05:00/05:00', f6: '05:00@1755600000000/05:00/05:00' });
  });
  expect(asCue).toEqual({ f0: 'ROUND', f5: '05:00', f6: '05:00' });
  expect(debate.cue.f5).toBe('05:00');
});

test('a penalty docks the running clock and keeps it running, and the next Update does not give the time back', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  await aThenB(page, debate);
  const before = await read(clockB(page));
  const wroteAt = Date.now();

  debate.write({ t: 'event', event: 'penalty' });
  await expect.poll(() => read(clockB(page)), { timeout: 20_000 }).toBeLessThanOrEqual(before - 10);
  // ONE dock of 10 s, not two: the wire's stamp lands before the engine's call, which must not
  // take the penalty again (#2914). The slack is the time that really passed, plus a second.
  const docked = await read(clockB(page));
  const elapsed = Math.ceil((Date.now() - wroteAt) / 1000);
  expect(docked, `before ${before}, after ${docked}, ${elapsed} s later`).toBeGreaterThanOrEqual(before - 10 - elapsed - 1);
  await updateTheRound(page, debate, 'DOCKED');
  const b = await read(clockB(page));
  expect(b).toBeLessThanOrEqual(before - 10);
  await expect.poll(() => read(clockB(page)), { timeout: 5_000 }).toBeLessThan(b);
  await expect(clockA(page)).toHaveText('04:00');
});

// An exported board gets no server time with its events, so nothing on the wire tells a repeat apart.
test('a penalty is taken once however many instant updates follow, and one made with a skipped animation is taken too (#4354)', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  const seen = await board(page).locator('.scoreboard').evaluate(async (root) => {
    const doc = root.ownerDocument;
    const w = doc.defaultView as unknown as {
      noacgEventAt: number | null;
      noacgDispatch: (event: string) => unknown;
      noacgSnap: (groups: Record<string, string>) => void;
      noacgMachineState: () => { groups: Record<string, string> };
      update: (data: string) => void;
      NOACG_ANIM: { machine: { groups: { id: string; states: { id: string; timeline?: { calls: { time: number }[] } }[] }[] } };
    };
    w.noacgEventAt = null;
    const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
    const left = () => {
      const [m, s] = doc.getElementById('f5')!.textContent!.split(':').map(Number);
      return m * 60 + s;
    };
    const badge = () => doc.querySelector('.scoreboard-penalty')!.textContent;
    const colour = () => doc.getElementById('f5')!.style.color;
    const instant = (data = {}) => {
      w.update(JSON.stringify(data));
      w.noacgSnap(w.noacgMachineState().groups);
    };
    w.noacgDispatch('switch');
    await wait(300);
    const start = left();
    const from = performance.now();
    w.noacgDispatch('penalty');
    await wait(300);
    instant();
    instant();
    instant({ [doc.querySelector('[data-speaking="penalty"]')!.id]: '20' });
    const looks = [badge(), colour(), w.noacgMachineState().groups.penalty];
    const pressed = Math.round((start - left()) - (performance.now() - from) / 1000);
    // The same press with its animation skipped: the event and the snap in one moment.
    w.noacgDispatch('penalty');
    w.noacgSnap(w.noacgMachineState().groups);
    await wait(300);
    instant();
    const skipped = Math.round((start - left()) - (performance.now() - from) / 1000);
    // An author's penalty with its call later in the flash, and an instant update before that moment.
    const states = w.NOACG_ANIM.machine.groups.find((g) => g.id === 'penalty')!.states;
    const call = states.find((s) => s.id === 'docked')!.timeline!.calls[0];
    call.time = 0.25;
    w.noacgDispatch('penalty');
    await wait(100);
    instant();
    instant();
    await wait(400);
    const later = Math.round((start - left()) - (performance.now() - from) / 1000);
    return { looks, pressed, skipped, later };
  });
  expect(seen.looks).toEqual(['-20', 'var(--penalty-color)', 'docked']);
  expect(Math.abs(seen.pressed - 10), `${seen.pressed} s taken by one penalty of 10`).toBeLessThanOrEqual(1);
  expect(Math.abs(seen.skipped - 30), `${seen.skipped} s taken once a penalty of 20 is added`).toBeLessThanOrEqual(1);
  expect(Math.abs(seen.later - 50), `${seen.later} s taken once another of 20 is added`).toBeLessThanOrEqual(1);
});

// A BOARD SAVED ON AN OLDER ENGINE runs the current one on air (#2182): its library record still
// holds the engine it was made with, and /output composes it through prepareOutRuntime.
test('a board saved before #2175: a Take on air in A\'s turn, and the next Switch hands over to B on the wire and on the screen', async ({ page }) => {
  const debate = await openDebate(page, 'before-2175');
  await takeTheBoard(page, debate);
  debate.write({ t: 'event', event: 'switch' }, 60_000);
  await expect.poll(() => read(clockA(page)), { timeout: 20_000 }).toBeLessThanOrEqual(240);

  await takeOnAir(page, debate, '2');
  debate.write({ t: 'event', event: 'switch' });
  await floorPassed(page, clockA(page), clockB(page), 300);
  await reportNames(debate, 'f6', 'speakerB');
});

test('a board saved before #2914: a penalty docks the running clock once', async ({ page }) => {
  const debate = await openDebate(page, 'before-2914');
  await takeTheBoard(page, debate);
  await aThenB(page, debate);
  const before = await read(clockB(page));
  const wroteAt = Date.now();

  debate.write({ t: 'event', event: 'penalty' });
  await expect.poll(() => read(clockB(page)), { timeout: 20_000 }).toBeLessThanOrEqual(before - 10);
  const docked = await read(clockB(page));
  const elapsed = Math.ceil((Date.now() - wroteAt) / 1000);
  expect(docked, `before ${before}, after ${docked}, ${elapsed} s later`).toBeGreaterThanOrEqual(before - 10 - elapsed - 1);
});

test('Reset returns both clocks to the allowance on screen, and the cue\'s older time does not undo it', async ({ page }) => {
  const debate = await openDebate(page);
  await takeTheBoard(page, debate);
  await aThenB(page, debate);

  await updateTheRound(page, debate, 'SIX EACH', { f7: '06:00' });
  debate.write({ t: 'event', event: 'reset' });
  await expect(clockA(page)).toHaveText('06:00', { timeout: 20_000 });
  await expect(clockB(page)).toHaveText('06:00');

  await updateTheRound(page, debate, 'A NEW ROUND', { f7: '06:00' });
  await expect(clockA(page)).toHaveText('06:00');
  await expect(clockB(page)).toHaveText('06:00');
});

test('the production page\'s own ✎ Update resends the clocks, and PROGRAM keeps them where they stand', async ({ page }) => {
  // The sender, not a row written here: the operator's real Take, Switch and ✎ Update.
  await bootstrapGraphic(page, { name: 'Debate Floor' });
  await openProductionWithCurrent(page, 'Debate Night');
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  const a = program.locator('#f5');
  const b = program.locator('#f6');
  await page.getByTestId('verb-take').click();
  await expect(a).toHaveText('05:00');
  const pass = page.getByTestId('cue-action-switch');

  await pass.click();
  await expect.poll(() => read(a), { timeout: 10_000 }).toBeLessThan(300);
  await pass.click();
  await expect.poll(() => read(b), { timeout: 10_000 }).toBeLessThan(300);
  const banked = await a.textContent();
  expect(seconds(banked)).toBeLessThan(300);

  await page.getByTestId('cue-field-f0').fill('REBUTTAL');
  await page.getByTestId('verb-update').click();
  await expect(program.locator('#f0')).toHaveText('REBUTTAL');
  await expect(a, 'the waiting speaker keeps the time they banked').toHaveText(banked!);
  const running = await read(b);
  await expect.poll(() => read(b), { timeout: 5_000, message: 'and the other clock still runs' }).toBeLessThan(running);

  // A retype still applies.
  await page.getByTestId('cue-field-f5').fill('02:30');
  await page.getByTestId('verb-update').click();
  await expect(a).toHaveText('02:30');
});

// A COUNTDOWN goes on through a reload of the output (#4174): the pose says only that it is up, and
// its own entrance starts it at the full length again.
test('a countdown on air goes on through a reload of the output, and a held one stays held', async ({ page }) => {
  const show = await openDebate(page, undefined, 'gt01');
  const digits = board(page).locator('.game-timer-clock');
  const left = async () => {
    const [m, s] = ((await digits.textContent()) ?? '').trim().split(':').map(Number);
    return m * 60 + s;
  };
  type Count = { s: string; d: number; l: number };
  const count = () => (show.report()?.state as { count?: Count } | null)?.count;

  await page.goto('/output?production=debate-probe');
  await expect(page.locator(`iframe[title="${GRAPHIC}"]`)).toBeAttached({ timeout: 30_000 });
  show.write({ t: 'update', data: { ...show.cue, f1: '10' } });
  show.write({ t: 'play' });
  await expect.poll(() => count()?.s, { timeout: 30_000 }).toBe('run');
  // Four minutes in, without waiting for them: the report is what a reboot reads.
  const banked = show.report()!;
  const state = banked.state as { count: Count };
  show.onAirWith({ ...banked, state: { ...state, count: { ...state.count, d: state.count.d - 240_000 } } });
  await page.reload();
  await expect.poll(left, { timeout: 30_000 }).toBeLessThanOrEqual(360);
  const seen = await left();
  expect(seen, 'and it lost only the time that passed').toBeGreaterThan(300);
  await expect.poll(left, { timeout: 5_000 }).toBeLessThan(seen);

  show.write({ t: 'event', event: 'pause' });
  await expect.poll(() => count()?.s, { timeout: 20_000 }).toBe('held');
  const held = count()!.l;
  await page.reload();
  await expect.poll(left, { timeout: 30_000 }).toBe(held);
  await page.waitForTimeout(1_200);
  expect(await left(), 'still held').toBe(held);
});

// SEVERAL CLOCKS IN ONE GRAPHIC (#769): each declared clock is stamped and recovered as the board's own is.
test('a match clock and a shot clock both go on through a reload of the output, and each stops on its own events', async ({ page }) => {
  const show = await openDebate(page, undefined, 'sb09', withShotClock);
  const seconds = async (id: string) => {
    const [m, s] = ((await board(page).locator(id).textContent()) ?? '').trim().split(':').map(Number);
    return m * 60 + s;
  };
  const match = () => seconds('#f5');
  const shot = () => seconds(`#${SHOT_FIELD}`);
  const cue = { ...show.cue, [SHOT_FIELD]: '0:24' };
  await page.goto('/output?production=debate-probe');
  await expect(page.locator(`iframe[title="${GRAPHIC}"]`)).toBeAttached({ timeout: 30_000 });
  show.write({ t: 'update', data: cue });
  show.write({ t: 'play' });
  show.write({ t: 'event', event: 'clockStart' }, 60_000);
  show.write({ t: 'event', event: 'shotStart' }, 4_000);
  // A goal resends the whole cue, both plain times with it.
  show.write({ t: 'update', data: { ...cue, f1: '90' } });
  await expect.poll(shot, { timeout: 30_000 }).toBeLessThanOrEqual(20);
  await expect.poll(() => show.report()?.data.f1, { timeout: 20_000 }).toBe('90');

  await page.reload();
  await expect.poll(match, { timeout: 30_000 }).toBeLessThanOrEqual(540);
  expect(await match(), 'the match clock lost only the time that passed').toBeGreaterThan(480);
  const back = await shot();
  expect(back, 'and the shot clock is not back at its start').toBeLessThanOrEqual(20);
  await expect.poll(shot, { timeout: 5_000, message: 'it still runs' }).toBeLessThan(back);

  // Its own Stop holds it alone.
  show.write({ t: 'event', event: 'shotStop' });
  await expect.poll(() => /@(p\d+)?\//.test(show.report()?.data[SHOT_FIELD] ?? ''), { timeout: 20_000 }).toBe(true);
  const held = await shot();
  const running = await match();
  await expect.poll(match, { timeout: 5_000 }).toBeLessThan(running);
  await page.reload();
  await expect.poll(shot, { timeout: 30_000 }).toBe(held);
  expect(await match(), 'the match clock runs on').toBeLessThan(running);

  // One press takes it back to its start and runs it, and Stop clock holds both.
  show.write({ t: 'event', event: 'shotNew' }, 2_000);
  await expect.poll(() => /^0:24@1\d{12}\//.test(show.report()?.data[SHOT_FIELD] ?? ''), { timeout: 20_000 }).toBe(true);
  expect(await shot(), 'counted from the press, not from when it arrived').toBeLessThanOrEqual(22);
  await page.reload();
  await expect.poll(shot, { timeout: 30_000 }).toBeLessThanOrEqual(21);
  expect(await shot(), 'started over once').toBeGreaterThan(5);
  // Started over while the output is closed, with another press after it: the boot replays both.
  await page.goto('about:blank');
  show.write({ t: 'event', event: 'shotNew' }, 9_000);
  show.write({ t: 'event', event: 'homeScore' }, 1_000);
  await page.goto('/output?production=debate-probe');
  await expect.poll(shot, { timeout: 30_000 }).toBeLessThanOrEqual(15);
  await page.waitForTimeout(300);
  expect(await shot(), 'no replayed press put it back to its start').toBeLessThanOrEqual(15);
  show.write({ t: 'event', event: 'clockStop' });
  await expect.poll(() => ['f5', SHOT_FIELD].map((id) => /@(p\d+)?\//.test(show.report()?.data[id] ?? '')), { timeout: 20_000 }).toEqual([true, true]);
  const both = [await match(), await shot()];
  await page.reload();
  await expect.poll(async () => [await match(), await shot()], { timeout: 30_000 }).toEqual(both);

  // THE MATCH CLOCK ENDS BY ITSELF (#4535): it reached 0:00 twenty seconds ago with ten on the shot
  // clock gone, and nobody pressed Stop. The shot clock keeps what it had then, through a goal, the
  // match clock's Reset and a reload. scripts/clock-at-zero.test.mjs has the rest of the cases.
  show.write({ t: 'update', data: { f5: '0:20' } }, 41_000);
  show.write({ t: 'event', event: 'clockStart' }, 40_000);
  // Half a second into its second: at exactly ten gone, a millisecond between these rows reads 15.
  show.write({ t: 'event', event: 'shotNew' }, 30_500);
  show.write({ t: 'update', data: { ...cue, f5: '0:20', f1: '91' } });
  await expect.poll(shot, { timeout: 20_000 }).toBe(14);
  show.write({ t: 'event', event: 'clockReset' });
  await expect.poll(match, { timeout: 20_000 }).toBe(600);
  expect(await shot()).toBe(14);
  await expect.poll(() => show.report()?.data[SHOT_FIELD], { timeout: 20_000 }).toMatch(/^0:14@(p\d+)?\/0:24\/0:24$/);
  await page.reload();
  await expect.poll(shot, { timeout: 30_000 }).toBe(14);
});

// THE OPERATOR'S OWN PAGE rebuilds PROGRAM from the outputs' report when it reloads, on a road of its
// own (control/airState.ts `restoreItems`): PROGRAM must read what the outputs show.
test('a reloaded operator page shows a countdown in PROGRAM as the outputs report it: running, held and run out', async ({ page }) => {
  let row: Record<string, unknown> = {};
  await standInBackendConfig(page, BACKEND);
  await page.route(`${BACKEND}/**`, (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const path = new URL(route.request().url()).pathname;
    const body = path.endsWith('/rpc/control_show_resolve') ? JSON.stringify(row)
      : path.endsWith('/rpc/control_send_seq') ? JSON.stringify({ ok: true, epoch: null, head: { graphics: {} }, skipped: [] })
      : quietRpcBody(path);
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body });
  });
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible({ timeout: 30_000 });
  await awaitDurableReady(page);
  const show = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { createShowNamed, addGraphicToShow, setShowHostedSlug, setShowOutputSlug, loadShows } = await __noacgImport('/src/model/shows.ts');
    const { buildOutputPayload } = await __noacgImport('/src/control/hostedControl.ts');
    const { stampPayload } = await __noacgImport('/src/control/payloadVersion.ts');
    const { doc } = createGraphic(variantById('gt01')!.create({}), { name: 'Kick-off' });
    const { id } = createShowNamed('Match Night');
    addGraphicToShow(id, doc!.template, { graphicId: doc!.id });
    setShowHostedSlug(id, 'count-slug');
    setShowOutputSlug(id, 'count-output');
    const current = loadShows().find((s) => s.id === id)!;
    const output = await buildOutputPayload(current);
    output.ver = await stampPayload(output, null);
    return { id, title: current.name, output, cue: current.cues[0].id, key: output.graphics[0].key, data: current.cues[0].values as Record<string, string> };
  });
  await settleDurableWrites(page);
  row = { id: show.id, title: show.title, output: show.output, live: {}, staged: {}, last_event_id: 0 };

  await page.goto(`/app#/production/${show.id}`);
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  const digits = program.locator('.game-timer-clock');
  const left = async () => {
    const [m, s] = ((await digits.textContent({ timeout: 1_000 }).catch(() => '')) ?? '').trim().split(':').map(Number);
    return m * 60 + s;
  };
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  await expect.poll(left, { timeout: 20_000 }).toBeGreaterThan(60);
  const full = await left();
  const groups = await digits.evaluate(() => (window as unknown as { noacgMachineState: () => { groups: Record<string, string> } }).noacgMachineState().groups);

  /** The page opened again, with `count` as the outputs last reported it. */
  const reopened = async (count: Record<string, unknown> | null) => {
    row = { ...row, live: { [show.key]: { data: show.data, state: { groups, ...(count ? { count } : {}) }, event: 0 } }, live_cue: { v: 2, layers: { [show.key]: { cue: show.cue } } } };
    await page.reload();
    await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
    await expect(digits).toBeVisible({ timeout: 20_000 });
  };
  const count = { d: 0, l: 0, a: 0, h: false, f: null };

  await reopened({ ...count, s: 'run', d: Date.now() + 100_000 });
  await expect.poll(left, { timeout: 20_000 }).toBeLessThanOrEqual(100);
  const seen = await left();
  expect(seen, 'and it lost only the time that passed').toBeGreaterThan(40);
  await expect.poll(left, { timeout: 5_000, message: 'it runs on' }).toBeLessThan(seen);

  await reopened({ ...count, s: 'held', l: 77 });
  await expect.poll(left, { timeout: 20_000 }).toBe(77);
  await page.waitForTimeout(1_200);
  expect(await left(), 'still held').toBe(77);

  await reopened({ ...count, s: 'out' });
  await expect.poll(left, { timeout: 20_000 }).toBe(0);
  await page.waitForTimeout(1_200);
  expect(await left(), 'a count that ran out does not start again').toBe(0);

  await reopened(null);
  await expect.poll(left, { timeout: 20_000 }).toBeGreaterThan(full - 60);
});

// PREVIEW counts as PROGRAM does (#4414): every button that moves a running countdown moves it there
// too, on its own cue and drawn behind another one.
test('a countdown on air shows the same time in PREVIEW as in PROGRAM after each clock button', async ({ page }) => {
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible({ timeout: 30_000 });
  await awaitDurableReady(page);
  const id = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { createShowNamed, addGraphicToShow, setGraphicAdjust, updateShowCueChecked, loadShows } = await __noacgImport('/src/model/shows.ts');
    const { id } = createShowNamed('Break');
    for (const [variant, name] of [['gt01', 'Kick-off'], ['lt01', 'Strap']]) {
      const { doc } = createGraphic(variantById(variant)!.create({}), { name });
      addGraphicToShow(id, doc!.template, { graphicId: doc!.id });
    }
    // Placed by its measured box, which the running clock must not move: that place is sent to air.
    const cue = loadShows().find((s) => s.id === id)!.cues[0];
    setGraphicAdjust(id, cue.sourceId, { place: 'br', scale: 0.9 });
    updateShowCueChecked(id, cue.id, { values: { ...cue.values, f1: '10' } });
    return id;
  });
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${id}`);
  const clockIn = (frame: string) => page.frameLocator(frame).locator('.game-timer-clock');
  const own = 'iframe[title="Cue preview"]';
  const behind = '[data-testid="preview-companion"][data-graphic="Kick-off"]';
  const left = async (frame = '[data-testid="program-stage"] iframe[title="Kick-off"]') => {
    const [m, s] = ((await clockIn(frame).textContent({ timeout: 1_000 }).catch(() => '')) ?? '').trim().split(':').map(Number);
    return m * 60 + s;
  };
  const apart = async (frame = own) => Math.abs((await left(frame)) - (await left()));
  const cues = page.getByTestId('cue-list').locator('.pd-cue .pd-cue-label');

  await cues.first().click();
  await expect.poll(() => left(own), { timeout: 20_000 }).toBe(600);
  const place = () => page.locator(own).evaluate((el) => (el as HTMLElement).style.transform);
  await expect.poll(place, { timeout: 20_000 }).toContain('translate');
  await page.waitForTimeout(1_000);
  const placed = await place();
  await page.getByTestId('verb-take').click();
  await expect.poll(() => left(), { timeout: 20_000 }).toBeLessThan(598);
  await expect.poll(() => apart(), { timeout: 20_000 }).toBeLessThanOrEqual(1);
  await page.waitForTimeout(1_500);
  expect(await place(), 'a digit less leaves its place').toBe(placed);
  await page.getByTestId('cue-action-addMinute').click();
  await expect.poll(() => left(), { timeout: 20_000 }).toBeGreaterThan(600);
  await expect.poll(() => apart(), { timeout: 20_000, message: 'after +1 min' }).toBeLessThanOrEqual(1);
  await cues.nth(1).click();
  await expect.poll(() => apart(behind), { timeout: 20_000, message: 'behind another cue' }).toBeLessThanOrEqual(1);

  await cues.first().click();
  await page.getByTestId('cue-action-pause').click();
  await expect.poll(() => apart(), { timeout: 20_000, message: 'held' }).toBe(0);
  const held = await left();
  await page.waitForTimeout(2_500);
  expect([await left(), await left(own)], 'still held').toEqual([held, held]);
  await page.getByTestId('cue-action-resume').click();
  await expect.poll(() => left(), { timeout: 20_000 }).toBeLessThan(held - 2);
  await expect.poll(() => apart(), { timeout: 20_000, message: 'after Resume' }).toBeLessThanOrEqual(1);

  // Off air, PREVIEW waits at the length its next Take starts from: ten minutes and the one added.
  await page.getByTestId('verb-out').click();
  await expect.poll(() => left(own), { timeout: 20_000 }).toBe(660);
  await page.waitForTimeout(1_200);
  expect(await left(own), 'PREVIEW after its Out').toBe(660);
});

// A graphic drawn in PREVIEW behind another cue shows what PROGRAM shows of it: its match clock through
// an Out, a Take and every clock button (#4828), and a score digit made since at its own size (#4825).
test('a score bug and a debate board on air show the same time and the same digits in PREVIEW as in PROGRAM', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible({ timeout: 30_000 });
  await awaitDurableReady(page);
  const id = await page.evaluate(async (raw) => {
    const packs = await __noacgImport('/src/packs/graphicsPack.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { addGraphicToShow, loadShows, upsertShow } = await __noacgImport('/src/model/shows.ts');
    const { id } = await packs.installPack(packs.parsePack(raw).pack!);
    const { doc } = createGraphic(variantById('dc01')!.create({}), { name: 'Debate' });
    addGraphicToShow(id, doc!.template, { graphicId: doc!.id });
    const show = loadShows().find((s) => s.id === id)!;
    upsertShow({ ...show, profile: { ...show.profile!, pinnedGraphics: [...(show.profile!.pinnedGraphics ?? []), 'Debate'] } });
    return id;
  }, readFileSync(fileURLToPath(new URL('../public/packs/home-ground.noacgpack.json', import.meta.url)), 'utf8'));
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${id}`);
  const BUG = 'Score and clock';
  const air = page.frameLocator(`[data-testid="program-stage"] iframe[title="${BUG}"]`);
  const behind = page.frameLocator(`[data-testid="preview-companion"][data-graphic="${BUG}"]`);
  type Frame = typeof air;
  const left = async (frame: Frame) => {
    const [m, s] = ((await frame.locator('#digits').textContent({ timeout: 1_000 }).catch(() => '')) ?? '').trim().split(':').map(Number);
    return m * 60 + s;
  };
  const cue = (name: string) => page.getByTestId('cue-list').locator('.pd-cue .pd-cue-label', { hasText: name }).first();
  // The bug's own buttons, from its pin: the other cue stays selected, so PREVIEW draws the bug again
  // and again in one document.
  const pin = page.locator(`[data-testid="live-block"][data-graphic="${BUG}"]`);
  const press = (event: string) => pin.getByTestId(`cue-action-${event}`).click();
  const same = async (message: string) => {
    await expect.poll(async () => Math.abs((await left(behind)) - (await left(air))), { timeout: 20_000, message }).toBeLessThanOrEqual(1);
    await page.waitForTimeout(2_500);
    expect(Math.abs((await left(behind)) - (await left(air))), `${message}, a while after`).toBeLessThanOrEqual(1);
  };
  /** A team's score as it is drawn: the digits, and how large each stands. */
  const drawn = (frame: Frame, side: 1 | 2) =>
    frame.locator(`#much${side}`).evaluate((el) => [el.textContent, ...[el, ...el.querySelectorAll('*')].map((e) => getComputedStyle(e).fontSize)].join(' '));

  await cue(BUG).click();
  await page.getByTestId('verb-take').click();
  await cue('Line-ups').click();
  await press('clockStart');
  await expect.poll(() => left(air), { timeout: 20_000 }).toBeGreaterThanOrEqual(6);
  await same('running');

  await cue(BUG).click();
  await page.getByTestId('verb-out').click();
  await page.waitForTimeout(1_000);
  await page.getByTestId('verb-take').click();
  await cue('Line-ups').click();
  await expect.poll(() => left(air), { timeout: 20_000 }).toBeGreaterThanOrEqual(10);
  await same('after an Out and a Take');

  for (const [event, side] of [['goal1', 1], ['goal1', 1], ['goal2', 2]] as const) {
    await press(event);
    await page.waitForTimeout(1_500);
    await expect.poll(async () => (await drawn(behind, side)) === (await drawn(air, side)), { timeout: 20_000, message: `after ${event}` }).toBe(true);
  }
  await same('after three goals');

  await press('clockStop');
  await same('held');
  expect(await left(behind), 'held at the very second').toBe(await left(air));
  await press('clockStart');
  await same('running again');
  await press('clockReset');
  await expect.poll(() => left(air), { timeout: 20_000 }).toBe(0);
  await same('after a Reset of a running clock');
  expect(await left(behind), 'a clock at its start stands').toBe(0);

  // A debate board's pair, whose Reset brings back the very time last sent.
  const debate = page.locator('[data-testid="live-block"][data-graphic="Debate"]');
  const times = (selector: string) => page.frameLocator(selector).locator('body').evaluate((body) =>
    [...body.querySelectorAll('*')].filter((e) => !e.children.length && /^\d\d:\d\d$/.test(e.textContent!.trim())).map((e) => e.textContent!.trim()));
  const [onAir, drawnAgain] = ['[data-testid="program-stage"] iframe[title="Debate"]', '[data-testid="preview-companion"][data-graphic="Debate"]'];
  await cue('Debate').click();
  await page.getByTestId('verb-take').click();
  await cue('Line-ups').click();
  const full = await times(onAir);
  await debate.getByTestId('cue-action-switch').click();
  await expect.poll(() => times(onAir), { timeout: 20_000 }).not.toEqual(full);
  await page.waitForTimeout(3_000);
  expect(await times(drawnAgain), 'the speaker counts').not.toEqual(full);
  await debate.getByTestId('cue-action-reset').click();
  await expect.poll(() => times(onAir), { timeout: 20_000 }).toEqual(full);
  await expect.poll(() => times(drawnAgain), { timeout: 20_000, message: 'after a Reset of the pair' }).toEqual(full);
});

// ── A BUTTON THAT CARRIES A CLOCK TIME (#4546): the soccer set's score bug, as its set publishes it. ──

/** Home Ground's score bug in the board's place, on air at `0:00`. */
async function takeTheScorebug(page: Page, edit = (js: string) => js, mark = (html: string) => html): Promise<Debate> {
  const pack = JSON.parse(readFileSync(fileURLToPath(new URL('../public/packs/home-ground.noacgpack.json', import.meta.url)), 'utf8')) as {
    graphics: Spec[];
  };
  const { html, css, js, resolution, fps } = pack.graphics.find((g) => g.js.includes('"secondHalf"'))!;
  const bug = await openDebate(page, undefined, 'dc01', () => ({ html: mark(html), css, js: edit(js), resolution, fps }));
  bug.cue = { f0: 'QUA', f1: '0', f2: 'LIN', f3: '0', f4: '1', f5: '0:00', f6: '0', f7: '0', f8: '0' };
  await page.goto('/output?production=debate-probe');
  await expect(page.locator(`iframe[title="${GRAPHIC}"]`)).toBeAttached({ timeout: 30_000 });
  bug.write({ t: 'update', data: bug.cue });
  bug.write({ t: 'play' });
  await expect(page.locator('body')).toHaveAttribute('data-plays', '1', { timeout: 30_000 });
  return bug;
}
const SECOND_HALF = { t: 'event', event: 'secondHalf', payload: { f4: '2', f5: '45:00', f8: '0' } };
/** The bug's clock on the screen, and what the output holds of it and of the half. */
const digits = (page: Page) => board(page).locator('#digits');
const holds = (bug: Debate, ...fields: string[]) => expect.poll(() => fields.map((f) => bug.report()?.data[f]?.split('@')[0]), { timeout: 20_000 });

test('a Second half or a Half-time that the graphic refuses while its clock runs changes nothing, on the screen and in the report', async ({ page }) => {
  const bug = await takeTheScorebug(page);
  bug.write({ t: 'event', event: 'clockStart' }, 600_000);
  await expect(digits(page)).toHaveText(/^10:0\d$/, { timeout: 20_000 });
  bug.write(SECOND_HALF);
  bug.write({ t: 'event', event: 'halfTime', payload: { f4: 'HT', f8: '0' } });
  await page.waitForTimeout(1_500);
  await expect(digits(page), 'it runs on').toHaveText(/^10:(0[1-9]|[1-3]\d)$/);
  bug.write({ t: 'event', event: 'clockStop' });
  await expect.poll(async () => bug.report()?.data.f5 ?? '', { timeout: 20_000 }).toMatch(/^10:\d\d@(p\d+)?\//);
  await expect(digits(page)).toHaveText(/^10:\d\d$/);
  await holds(bug, 'f4').toEqual(['1']);

  // Stopped, the graphic takes it: the screen and the output hold the half's time.
  bug.write(SECOND_HALF);
  await expect(digits(page)).toHaveText('45:00', { timeout: 20_000 });
  await holds(bug, 'f4', 'f5').toEqual(['2', '45:00']);
});

test('a Second half refused before kick-off does not start the match at 45:00, in an output that restarts too', async ({ page }) => {
  const bug = await takeTheScorebug(page);
  bug.write(SECOND_HALF);
  await page.waitForTimeout(1_500);
  await page.reload();
  await expect(digits(page)).toHaveText('0:00', { timeout: 30_000 });
  bug.write({ t: 'event', event: 'clockStart' }, 60_000);
  await expect(digits(page)).toHaveText(/^1:0\d$/, { timeout: 20_000 });
  await holds(bug, 'f4', 'f5').toEqual(['1', '0:00']);
});

test('a press that the graphic takes after a Take counts, though a Reset it refused counted before', async ({ page }) => {
  // The board leaves by its own timer, which no command says: its clock runs on, and it refuses Reset.
  const bug = await takeTheScorebug(page, (js) => js.replace('"transitions": []', '"transitions": [ { "from": "onair", "to": "out", "trigger": "timer", "after": 6 } ]'));
  const main = () => board(page).locator('body').evaluate(() => (window as unknown as { noacgMachineState: () => { groups: { main: string } } }).noacgMachineState().groups.main);
  bug.write({ t: 'event', event: 'clockStart' });
  await expect.poll(main, { timeout: 20_000 }).toBe('off');
  bug.write({ t: 'event', event: 'clockReset', payload: { f4: '1', f5: '0:00', f8: '0' } });
  await page.waitForTimeout(300);
  bug.write({ t: 'update', data: bug.cue });
  bug.write({ t: 'play' });
  await page.waitForTimeout(1_000);
  bug.write({ t: 'event', event: 'clockStop' });
  await page.waitForTimeout(300);
  bug.write(SECOND_HALF);
  await expect(digits(page)).toHaveText('45:00', { timeout: 20_000 });
  bug.write({ t: 'event', event: 'clockStart' });
  await expect(digits(page)).toHaveText(/^45:0[1-9]$/, { timeout: 20_000 });
  await holds(bug, 'f5').toEqual(['45:00']);
});

// A clock that counts up and stops by itself (#4737): the wire once counted on, and a Stop put 20:14 on air.
test('a clock that stops at 20:00 stands there on the screen, through a Stop and a restart of the output', async ({ page }) => {
  const bug = await takeTheScorebug(page, undefined, (html) => html.replace('data-count="up"', 'data-count="up" data-stop-at="20:00"'));
  bug.write({ t: 'event', event: 'clockStart' }, 1_195_000);
  await expect(digits(page)).toHaveText(/^19:5\d$/, { timeout: 20_000 });
  await expect(digits(page)).toHaveText('20:00', { timeout: 20_000 });
  await page.waitForTimeout(3_000);
  await page.reload();
  await expect(digits(page)).toHaveText('20:00', { timeout: 30_000 });
  bug.write({ t: 'event', event: 'clockStop' });
  await page.waitForTimeout(1_500);
  await expect(digits(page), 'after a Stop').toHaveText('20:00');
  // The time typed for the next period waits for its Start.
  bug.write({ t: 'update', data: { ...bug.cue, f5: '5:00' } });
  await expect.poll(() => bug.report()?.data.f5, { timeout: 20_000 }).toBe('5:00@/0:00/5:00');
  await page.waitForTimeout(1_500);
  await expect(digits(page)).toHaveText('5:00');
});

// A clock for one competitor after another (#4861): the next cue once aired with the last one's time.
test('a run clock keeps a competitor\'s time through a restart, and the next one starts from their own cue', async ({ page }) => {
  const bug = await takeTheScorebug(page, undefined, (html) => html.replace('data-count="up"', 'data-count="up" data-new-run'));
  const take = (run: string) => {
    bug.write({ t: 'update', data: { ...bug.cue, f0: run }, run });
    bug.write({ t: 'play' });
  };
  take('nalle');
  bug.write({ t: 'event', event: 'clockStart' }, 60_000);
  bug.write({ t: 'event', event: 'clockStop' });
  await expect.poll(() => bug.report()?.data.f5 ?? '', { timeout: 20_000 }).toMatch(/^1:0\d@(p\d+)?\/0:00\/0:00~nalle$/);
  const time = (await digits(page).textContent())!;
  await page.reload();
  await expect(digits(page)).toHaveText(time, { timeout: 30_000 });
  bug.write({ t: 'stop' });
  take('nalle');
  await expect.poll(() => bug.report()?.data.f0, { timeout: 20_000 }).toBe('nalle');
  await expect(digits(page), 'the same cue again').toHaveText(time);
  bug.write({ t: 'stop' });
  take('bella');
  await expect(digits(page)).toHaveText('0:00', { timeout: 20_000 });
  await expect.poll(() => bug.report()?.data.f5, { timeout: 20_000 }).toBe('0:00@/0:00/0:00~bella');
  bug.write({ t: 'event', event: 'clockStart' }, 5_000);
  await expect(digits(page)).toHaveText(/^0:(0[5-9]|1\d)$/, { timeout: 20_000 });
});

// The same clock when it ends by itself (#4872): no row says so, and the next cue once aired its end.
test('a run clock that ended by itself starts over with the next cue, on air, off air and in an output that comes back', async ({ page }) => {
  const bug = await takeTheScorebug(page, undefined, (html) => html.replace('data-count="up"', 'data-count="up" data-stop-at="0:10" data-new-run'));
  const take = (run: string) => {
    bug.write({ t: 'update', data: { ...bug.cue, f0: run }, run });
    bug.write({ t: 'play' });
  };
  const waits = async (run: string) => {
    await expect.poll(() => bug.report()?.data.f5, { timeout: 30_000 }).toBe(`0:00@/0:00/0:00~${run}`);
    await expect(digits(page)).toHaveText('0:00');
    await page.waitForTimeout(2_200);
    await expect(digits(page), 'it waits for Start').toHaveText('0:00');
  };
  take('nalle');
  bug.write({ t: 'event', event: 'clockStart' }, 60_000);
  await expect(digits(page)).toHaveText('0:10', { timeout: 20_000 });
  take('nalle');
  await page.waitForTimeout(1_000);
  await expect(digits(page), 'the same cue again').toHaveText('0:10');
  take('bella');
  await waits('bella');

  // Every row while the output is away, so it hears the run, its end and the next cue in one go.
  await page.goto('about:blank');
  bug.write({ t: 'event', event: 'clockStart' }, 60_000);
  bug.write({ t: 'stop' });
  take('cleo');
  await page.goto('/output?production=debate-probe');
  await waits('cleo');
  bug.write({ t: 'event', event: 'clockStart' });
  await expect(digits(page)).toHaveText(/^0:0[1-9]$/, { timeout: 20_000 });
});

// ── A CLOCK THAT FOLLOWS THE MATCH CLOCK (#5375): a penalty given in play once stood at 2:00. ──
// Both graphics put their own clock back at the press and wait, as Home Ice did when it was released and
// as a maker may write it: the output has to start it all the same.

const packed = (pack: string, has: string): Spec => {
  const file = fileURLToPath(new URL(`../public/packs/${pack}.noacgpack.json`, import.meta.url));
  return (JSON.parse(readFileSync(file, 'utf8')) as { graphics: Spec[] }).graphics.find((g) => g.js.includes(has))!;
};
const PENALTIES = [
  {
    name: 'Home Ice with its penalty button rewritten',
    field: 'f6',
    press: 'pen1',
    shown: '#tab1',
    cue: { f0: 'NPI', f1: '0', f2: 'TIM', f3: '0', f4: '1', f5: '20:00', f6: '0:00', f7: '0:00', f8: '0:00', f9: '0:00' },
    make: (): Spec => {
      const spec = packed('home-ice', 'function penPress');
      const js = spec.js.replace(/function penPress\(i\) \{[\s\S]*?\n\}/, 'function penPress(i) {\n  pens[i].left = penSeconds(trim(el(PENALTY[i]).textContent));\n  pens[i].at = null;\n  paintBug();\n}');
      expect(js, 'the button is rewritten').not.toBe(spec.js);
      return { ...spec, js };
    },
  },
  {
    name: 'a board made by the guide',
    field: SHOT_FIELD,
    press: 'shotNew',
    shown: `#${SHOT_FIELD}`,
    cue: null,
    make: (board: Spec): Spec => {
      const made = withShotClock(board);
      const html = made.html.replace(/data-start-on="[^"]*" data-stop-on="[^"]*" data-reset-on="[^"]*"/, 'data-start-on="clockStart" data-stop-on="clockStop"');
      const js = made.js.replaceAll('"shotStart"', '"clockStart"').replace(/function newShot\(\) \{.*\}/, 'function newShot() { shotBase = 120; shotSince = null; paintShot(); }');
      expect([html !== made.html, js.includes('shotBase = 120')]).toEqual([true, true]);
      return { ...made, html, js };
    },
  },
];
for (const { name, field, press, shown, cue, make } of PENALTIES) {
  test(`a penalty given in play counts at once on every output, through a restart and a Stop: ${name}`, async ({ page, context }) => {
    test.setTimeout(120_000);
    const show = await openDebate(page, undefined, 'sb09', make);
    const values = cue ?? { ...show.cue, [field]: '0:00' };
    const second = await context.newPage();
    await show.alsoOn(second);
    for (const output of [page, second]) {
      await output.goto('/output?production=debate-probe');
      await expect(output.locator(`iframe[title="${GRAPHIC}"]`)).toBeAttached({ timeout: 30_000 });
    }
    const left = async (output: Page): Promise<number> => {
      const hit = /(\d+):(\d\d)/.exec((await board(output).locator(shown).textContent()) ?? '');
      return hit ? Number(hit[1]) * 60 + Number(hit[2]) : Number.NaN;
    };
    const both = () => Promise.all([left(page), left(second)]);
    const agree = async (from: number, to: number, why: string) => {
      await expect.poll(async () => (await both()).every((s) => s >= from && s <= to), { timeout: 20_000, message: why }).toBe(true);
      const [a, b] = await both();
      expect(Math.abs(a - b), `${why}: one time on both outputs`).toBeLessThanOrEqual(1);
    };
    show.write({ t: 'update', data: values });
    show.write({ t: 'play' });
    show.write({ t: 'event', event: 'clockStart' }, 60_000);
    await page.waitForTimeout(1_000);

    show.write({ t: 'event', event: press, payload: { [field]: '2:00' } }, 20_000);
    await agree(80, 100, 'it counts from the press');
    await page.reload();
    await agree(70, 100, 'after one output restarts');
    show.write({ t: 'event', event: 'clockStop' });
    await page.waitForTimeout(1_500);
    const stopped = await both();
    expect(stopped[0], 'a Stop keeps what is left').toBeLessThanOrEqual(100);
    expect(stopped[1], 'the same on both').toBe(stopped[0]);
    await page.waitForTimeout(1_500);
    expect(await both(), 'and it stands').toEqual(stopped);

    // Given while the clock stands it waits for Start, and a time typed in play counts too.
    show.write({ t: 'event', event: press, payload: { [field]: '4:00' } });
    await agree(240, 240, 'it waits');
    show.write({ t: 'event', event: 'clockStart' }, 10_000);
    await agree(200, 230, 'and runs from Start');
    show.write({ t: 'update', data: { ...values, [field]: '5:00' } }, 20_000);
    await agree(250, 280, 'a typed time');
  });
}
