// THE LIVE DOCK AT 300 PX (docs/work-specs/obs-scene-operations/spec.md AC-4, with AC-3's blocks).
// The app's page, its own UI hidden, mounts the real LiveDock (src/components/home/liveDockHarness.tsx) over 12 scenes
// whose names and cue labels are 40 characters, and moves each scene's reported OBS position as a
// cut does, which only a backend's Presence can do on the real page. Every control is read by its
// real bounds, visibility and focus, not by the absence of a scrollbar: fully inside the column,
// visible, at least 24 px high, and focusable when enabled, before and after blocks reorder. Then
// AC-3's real dock (#3365): Program open, the rest folded; a cut under a resting pointer, through a
// held press and under keyboard focus moves and folds nothing, and the latest positions show once
// the pointer and the focus have left; a control focused by a click and then used from the keyboard
// holds them too (#3369). The owner judges the look.
//
// docs/work-specs/obs-overlay-default/spec.md AC-8, its own test: without scenes the dock is one
// Overlay block of the rundown's graphic cues, folder or not, each with its own Take and Out.
//
// AC-9's switch row: refused with its reason and nothing asked; the list, one question
// naming both productions and what stays on, and a confirm that reads the conditions again; every
// control of it inside the column. The rules are scripts/dock-pick.test.mjs; the real switch over a
// backend is e2e/configured/panel-lease.spec.ts.
// covers: src/components/home/LiveDock.tsx, src/components/home/LiveDock.css, src/control/liveDock.ts, src/model/obsScenes.ts, src/control/dockPress.ts, src/components/home/useOperatorHere.ts

import { test, expect, type Page } from '@playwright/test';
const WIDTH = 300;
const name40 = (head: string) => `${head} `.padEnd(40, 'W');

async function mount(page: Page) {
  await page.setViewportSize({ width: WIDTH, height: 800 });
  // The app's own page, for its stylesheet and its module door (a page of our own cannot load JSX on
  // the dev server); the app is hidden and the dock mounted alone in the column.
  await page.goto('/app#/home');
  await page.waitForFunction(() => !!document.querySelector('#root')?.children.length);
  await page.evaluate(
    async ({ count, names }) => {
      const { mountLiveDock } = await __noacgImport('/src/components/home/liveDockHarness.tsx');
      const scenes = Array.from({ length: count }, (_, i) => ({ id: `s${i}`, name: names[i] }));
      const graphics = scenes.flatMap((s) => [0, 1].map((k) => ({ id: `g-${s.id}-${k}`, name: `${s.name} ${k}`, template: { js: '' } })));
      const show = {
        id: 'p1',
        name: names[count],
        obsScenes: true,
        folders: scenes.map((s) => ({ id: s.id, name: s.name, obsScene: true })),
        cues: scenes.flatMap((s) => [0, 1].map((k) => ({ id: `c-${s.id}-${k}`, sourceId: `g-${s.id}-${k}`, label: names[count + 1], values: {}, folderId: s.id }))),
        graphics,
        bindings: {},
        sources: [],
      };
      document.getElementById('root')!.style.display = 'none';
      const el = document.body.appendChild(document.createElement('div'));
      const dock = mountLiveDock(el, show as never, scenes);
      (window as unknown as { __dock: typeof dock }).__dock = dock;
      await new Promise((resolve) => setTimeout(resolve));
    },
    { count: 12, names: [...Array.from({ length: 12 }, (_, i) => name40(`Scene ${i + 1}`)), name40('Evening News production'), name40('Lower third for the guest')] },
  );
  await expect(page.getByTestId('live-dock')).toBeVisible();
  await leave(page);
}

/** The pointer out of the dock. It starts at 0,0, which Chromium can report as over the dock, and a
 *  pointer over it holds the blocks as they are (AC-3). */
const leave = (page: Page) => page.mouse.move(WIDTH + 40, 10);

const cut = (page: Page, positions: Record<string, string | null>) =>
  page.evaluate((p) => (window as unknown as { __dock: { cut: (p: Record<string, string | null>) => void } }).__dock.cut(p), positions);

/** Every control of the dock, read where it is drawn: those that break AC-4, in words. */
async function misplaced(page: Page): Promise<string[]> {
  return page.evaluate((width) => {
    const bad: string[] = [];
    const dock = document.querySelector('[data-testid="live-dock"]')!;
    const controls = [...dock.querySelectorAll<HTMLElement>('button, select, input, [tabindex]')];
    if (controls.length === 0) bad.push('no controls');
    for (const el of controls) {
      const r = el.getBoundingClientRect();
      const what = `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 30)}" (${el.dataset.testid ?? ''})`;
      if (r.left < 0 || r.right > width + 0.5) bad.push(`${what} spans ${r.left.toFixed(1)}..${r.right.toFixed(1)}`);
      if (r.height < 24) bad.push(`${what} is ${r.height.toFixed(1)} px high`);
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) bad.push(`${what} is not visible`);
      // A control cut off by an ancestor that clips it is not visible either.
      for (let p = el.parentElement; p && p !== dock.parentElement; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
        const c = p.getBoundingClientRect();
        if (r.left < c.left - 0.5 || r.right > c.right + 0.5) bad.push(`${what} is clipped by ${p.className}`);
      }
      if (!(el as HTMLButtonElement).disabled) {
        el.focus();
        if (document.activeElement !== el) bad.push(`${what} does not take focus`);
      }
    }
    if (document.documentElement.scrollWidth > width) bad.push(`the page is ${document.documentElement.scrollWidth} px wide`);
    return bad;
  }, WIDTH);
}

test('AC-4: at 300 px, 12 scenes with 40-character names keep every control inside, visible, focusable and 24 px high, also as blocks reorder on a cut', async ({ page }) => {
  await mount(page);
  const dock = page.getByTestId('live-dock');
  // The header names what it controls, shortened, with the whole name in its tooltip (AC-1).
  await expect(dock.getByTestId('dock-title')).toHaveAttribute('title', name40('Evening News production'));
  expect(await dock.getByTestId('dock-title').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  // OBS's browser dock shows no native tooltip (#3367): the dock draws the whole name itself, on
  // hover and on keyboard focus, inside the column and over what is below, so nothing moves.
  const full = dock.getByTestId('dock-title-full');
  await expect(full).toBeHidden();
  const selectedAt = (await dock.getByTestId('dock-selected').boundingBox())!.y;
  await dock.getByTestId('dock-title').hover();
  await expect(full).toBeVisible();
  await expect(full).toHaveText(name40('Evening News production'));
  const fullBox = (await full.boundingBox())!;
  expect(fullBox.x).toBeGreaterThanOrEqual(0);
  expect(fullBox.x + fullBox.width).toBeLessThanOrEqual(WIDTH);
  expect(await full.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect((await dock.getByTestId('dock-selected').boundingBox())!.y).toBe(selectedAt);
  await page.mouse.move(WIDTH + 40, 10);
  await expect(full).toBeHidden();
  await page.keyboard.press('Shift');
  await dock.getByTestId('dock-title').focus();
  await expect(full).toBeVisible();
  await dock.getByTestId('dock-title').blur();
  await expect(full).toBeHidden();

  // No countdown in this production: no deadline line takes the dock's height.
  await expect(dock.getByTestId('dock-deadline-none')).toHaveCount(0);
  await expect(dock.getByTestId('dock-deadline')).toHaveCount(0);

  // No report yet: one line says so, every scene is listed unmarked and folded (AC-3).
  await expect(dock.getByTestId('dock-obs-unknown')).toBeVisible();
  await expect(dock.getByTestId('dock-scene')).toHaveCount(12);
  await expect(dock.getByTestId('dock-cue')).toHaveCount(0);
  expect(await misplaced(page)).toEqual([]);
  // Opened, every scene's cues are drawn, inside the column.
  for (const head of await dock.getByTestId('dock-scene-head').all()) await head.click();
  await expect(dock.getByTestId('dock-cue')).toHaveCount(24);
  expect(await misplaced(page)).toEqual([]);

  // A cut, with the pointer off the dock (over it, the blocks hold still: the next test): Scene 8 on
  // Program, Scene 3 on Preview, the rest hidden. Program first, then Preview.
  await page.mouse.move(WIDTH + 40, 10);
  await cut(page, Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`s${i}`, i === 7 ? 'program' : i === 2 ? 'preview' : 'hidden'])));
  await expect(dock.getByTestId('dock-obs-unknown')).toHaveCount(0);
  await expect(dock.locator('[data-scene="s7"]')).toHaveAttribute('data-mark', 'program');
  await expect(dock.locator('[data-scene="s2"]')).toHaveAttribute('data-mark', 'preview');
  const drawnOrder = () =>
    dock.getByTestId('dock-scene').evaluateAll((els) => els.map((el) => ({ id: el.getAttribute('data-scene'), y: el.getBoundingClientRect().top })).sort((a, b) => a.y - b.y).map((x) => x.id));
  expect((await drawnOrder()).slice(0, 2)).toEqual(['s7', 's2']);
  expect(await misplaced(page)).toEqual([]);

  // A cue on air keeps its row inside the column.
  const first = dock.locator('[data-cue="c-s7-0"]');
  await first.getByTestId('dock-take').click();
  await expect(first).toHaveAttribute('data-on', 'true');
  expect(await misplaced(page)).toEqual([]);

  // Its Take, disabled on air, reads exactly as a disabled Out of a cue off air (#3366): no orange
  // primary face on a button that cannot be pressed.
  const face = (button: ReturnType<typeof first.getByTestId>) =>
    button.evaluate((el) => {
      const s = getComputedStyle(el);
      return { disabled: (el as HTMLButtonElement).disabled, bg: s.backgroundColor, color: s.color, border: s.borderColor, shadow: s.boxShadow, opacity: s.opacity };
    });
  const deadOut = await face(dock.locator('[data-cue="c-s7-1"]').getByTestId('dock-out'));
  expect(deadOut.disabled).toBe(true);
  // Polled: the base button eases its background over 0.12 s.
  await expect.poll(() => face(first.getByTestId('dock-take'))).toEqual(deadOut);
});

test('AC-3 (#3365): a cut under a resting pointer, a held press or keyboard focus moves and folds nothing; the blocks follow OBS once both have left', async ({ page }) => {
  await mount(page);
  const dock = page.getByTestId('live-dock');
  const hiddenBut = (on: Record<string, string>) => Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`s${i}`, on[`s${i}`] ?? 'hidden']));
  const cueAt = (x: number, y: number) => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-cue]')?.getAttribute('data-cue') ?? null, { x, y });
  const top = () => dock.getByTestId('dock-scene').evaluateAll((els) => els.map((el) => ({ id: el.getAttribute('data-scene'), y: el.getBoundingClientRect().top })).sort((a, b) => a.y - b.y)[0].id);
  // The real dock: Program open and first, every other scene folded.
  await cut(page, hiddenBut({ s0: 'program' }));
  await expect(dock.getByTestId('dock-cue')).toHaveCount(2);
  expect(await top()).toBe('s0');

  // The pointer rests on a cue's Take while OBS cuts away from its scene, twice.
  const take = dock.locator('[data-cue="c-s0-1"]').getByTestId('dock-take');
  const box = (await take.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await cut(page, hiddenBut({ s5: 'program' }));
  // The marks follow OBS at once…
  await expect(dock.locator('[data-scene="s5"]')).toHaveAttribute('data-mark', 'program');
  await expect(dock.locator('[data-scene="s0"]')).toHaveAttribute('data-mark', 'none');
  // …and nothing moved or folded: the same cue's Take is under the pointer.
  expect(await cueAt(x, y)).toBe('c-s0-1');
  expect((await take.boundingBox())!.y).toBe(box.y);

  // A press held through two cuts lands on the cue it started on.
  await page.mouse.down();
  await cut(page, hiddenBut({ s0: 'program' }));
  await cut(page, hiddenBut({ s9: 'program' }));
  expect(await cueAt(x, y)).toBe('c-s0-1');
  await page.mouse.up();
  await expect(dock.locator('[data-cue="c-s0-1"]')).toHaveAttribute('data-on', 'true');
  await expect(dock.locator('[data-cue][data-on="true"]')).toHaveCount(1);

  // The pointer leaves the dock: the latest positions show, Program first and the rest folded.
  await page.mouse.move(WIDTH + 40, 10);
  await expect(dock.locator('[data-scene="s9"]')).toHaveAttribute('data-mark', 'program');
  await expect.poll(top).toBe('s9');
  await expect(dock.locator('[data-scene="s0"] [data-testid="dock-cue"]')).toHaveCount(0);

  // Keyboard focus on a cue's Take while OBS cuts away from its scene: the block neither folds nor
  // moves, and the focus stays on that Take.
  await page.keyboard.press('Shift');
  const keyed = dock.locator('[data-cue="c-s9-0"]').getByTestId('dock-take');
  await keyed.focus();
  const at = (await keyed.boundingBox())!.y;
  await cut(page, hiddenBut({ s2: 'program' }));
  await expect(dock.locator('[data-scene="s2"]')).toHaveAttribute('data-mark', 'program');
  expect(await keyed.evaluate((el) => el.isConnected && document.activeElement === el)).toBe(true);
  expect((await keyed.boundingBox())!.y).toBe(at);
  // Focus leaves the dock: the latest positions show.
  await keyed.evaluate((el) => (el as HTMLElement).blur());
  await expect.poll(top).toBe('s2');
  await expect(dock.locator('[data-scene="s9"] [data-testid="dock-cue"]')).toHaveCount(0);

  // #3369: a control focused by a click, the pointer gone, then used from the keyboard. The click
  // alone holds nothing once the pointer leaves; the key makes it keyboard focus, so a cut away
  // from its scene moves and folds nothing and the focus stays on it. The head of the scene on
  // Program does not fold (aria-disabled), so the click only focuses it: `force` past that check.
  const head = dock.locator('[data-scene="s2"]').getByTestId('dock-scene-head');
  await expect(head).toHaveAttribute('aria-disabled', 'true');
  await head.click({ force: true });
  await page.mouse.move(WIDTH + 40, 10);
  expect(await head.evaluate((el) => document.activeElement === el && !el.matches(':focus-visible'))).toBe(true);
  // Space, which a header answers itself: an arrow key would also smooth-scroll the page, and the
  // header would be measured while it still moves.
  await page.keyboard.press('Space');
  expect(await head.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
  // The dock judges the key once its keydown is over: wait for it to say the operator is here, or the
  // cut below can land first and be drawn as if nobody were.
  await expect(dock).toHaveAttribute('data-here', 'true');
  const headAt = (await head.boundingBox())!.y;
  await cut(page, hiddenBut({ s7: 'program' }));
  await expect(dock.locator('[data-scene="s7"]')).toHaveAttribute('data-mark', 'program');
  await expect(dock.locator('[data-scene="s2"]')).toHaveAttribute('data-mark', 'none');
  expect(await head.evaluate((el) => el.isConnected && document.activeElement === el)).toBe(true);
  expect((await head.boundingBox())!.y, 'the focused block did not move').toBe(headAt);
  await expect(dock.locator('[data-scene="s2"] [data-testid="dock-cue"]')).toHaveCount(2);
  await head.evaluate((el) => (el as HTMLElement).blur());
  await expect.poll(top).toBe('s7');
});

/** A small production: a shared collection (Clock), Desk (Score base, Promo on demand) and Game (Bug). */
async function mountReady(page: Page) {
  await page.setViewportSize({ width: WIDTH, height: 800 });
  await page.goto('/app#/home');
  await page.waitForFunction(() => !!document.querySelector('#root')?.children.length);
  await page.evaluate(async () => {
    const { mountLiveDock } = await __noacgImport('/src/components/home/liveDockHarness.tsx');
    const scenes = [
      { id: 'desk', name: 'Desk' },
      { id: 'sh', name: 'Scores everywhere', shared: true as const },
      { id: 'game', name: 'Game' },
    ];
    const g = (id: string, name: string, extra = {}) => ({ id, name, template: { js: '' }, ...extra });
    const show = {
      id: 'p2',
      name: 'Ready show',
      obsScenes: true,
      folders: [
        { id: 'desk', name: 'Desk', mode: 'manual', obsScene: true },
        { id: 'sh', name: 'Scores everywhere', mode: 'manual', obsScene: true, obsShared: true },
        { id: 'game', name: 'Game', mode: 'manual', obsScene: true },
      ],
      graphics: [g('g-score', 'Score'), g('g-promo', 'Promo', { sceneRole: 'on-demand' }), g('g-clock', 'Clock'), g('g-bug', 'Bug')],
      cues: [
        { id: 'c-score', sourceId: 'g-score', label: 'Score', values: {}, folderId: 'desk' },
        { id: 'c-promo', sourceId: 'g-promo', label: 'Promo', values: {}, folderId: 'desk' },
        { id: 'c-clock', sourceId: 'g-clock', label: 'Clock', values: {}, folderId: 'sh' },
        { id: 'c-bug', sourceId: 'g-bug', label: 'Bug', values: {}, folderId: 'game' },
      ],
      bindings: {},
      sources: [],
    };
    document.getElementById('root')!.style.display = 'none';
    const el = document.body.appendChild(document.createElement('div'));
    (window as unknown as { __dock: unknown }).__dock = mountLiveDock(el, show as never, scenes);
    await new Promise((resolve) => setTimeout(resolve));
  });
  await expect(page.getByTestId('live-dock')).toBeVisible();
}

type ReadyDock = { sent: () => string[]; air: (cue: string, on: boolean) => void; failNext: () => void; report: (r: Record<string, { loaded: number; seen: string[] }>) => void };
const dockCall = <T,>(page: Page, run: (dock: ReadyDock) => T) => page.evaluate(`(${run.toString()})(window.__dock)`) as Promise<T>;

test('AC-7, AC-8: a shared collection is its own block, first and always shown, with its history; Ready states its list, confirms on Program and an unknown position, is voided by any change, and sends each command once', async ({ page }) => {
  await mountReady(page);
  const dock = page.getByTestId('live-dock');
  const block = (id: string) => dock.locator(`[data-testid="dock-scene"][data-scene="${id}"]`);
  const ready = (id: string) => block(id).getByTestId('dock-ready');
  const press = (id: string) => block(id).getByTestId('dock-ready-press');
  const sent = () => dockCall(page, (d) => d.sent());
  const top = () => dock.getByTestId('dock-scene').evaluateAll((els) => els.map((el) => ({ id: el.getAttribute('data-scene'), y: el.getBoundingClientRect().top })).sort((a, b) => a.y - b.y).map((b) => b.id));
  const away = () => page.mouse.move(WIDTH + 40, 10);
  // #3378: the header counts a scene ready only as its block reads it, at every step below.
  const header = dock.getByTestId('dock-health');
  const agrees = async (words: string) => {
    await expect(header).toHaveText(new RegExp(`${words}$`));
    const n = await dock.locator('[data-testid="dock-ready"][data-ready="true"]').count();
    expect(words.startsWith(n === 3 ? 'All 3 scenes ready' : `${n} of 3 ready`), `the header counts the ${n} blocks that read Ready`).toBe(true);
  };

  // Every scene hidden: the shared collection first and open, the others folded; each says what its
  // Ready would do. Promo is on demand and off, so Desk's list is the Take of Score alone.
  await cut(page, { desk: 'hidden', sh: 'hidden', game: 'hidden' });
  expect(await top()).toEqual(['sh', 'desk', 'game']);
  await expect(block('sh').getByTestId('dock-cue')).toHaveCount(1);
  await expect(block('desk').getByTestId('dock-cue')).toHaveCount(0);
  await expect(block('sh').getByTestId('dock-shared')).toHaveText('Shared collection');
  await expect(ready('desk')).toHaveAttribute('data-ready', 'false');
  await expect(block('desk').getByTestId('dock-not-ready')).toHaveText('Not ready');
  await expect(press('desk')).toHaveText('Ready: Take 1');
  await agrees('0 of 3 ready · Desk: Not ready');

  // Not known yet whether the show is published: Ready takes no press (#4989).
  const know = (checking: string | null) => page.evaluate((c) => (window as unknown as { __dock: { publication: (n: unknown) => void } }).__dock.publication({ published: true, checking: c }), checking);
  await know('Checking show');
  await expect(press('desk')).toBeDisabled();
  await know(null);
  await expect(press('desk')).toBeEnabled();

  // Two instances of the shared link report, with their history: said, and labelled as history.
  await dockCall(page, (d) => d.report({ sh: { loaded: 2, seen: ['Desk', 'Gameplay'] } }));
  await expect(block('sh').getByTestId('dock-shared')).toContainText('Shared collection · 2 instances reporting');
  await expect(block('sh').getByTestId('dock-shared-seen')).toHaveText('Seen on Program in: Desk, Gameplay (history)');

  // Another screen takes Promo: Desk's list grows by its Out.
  await dockCall(page, (d) => d.air('c-promo', true));
  await expect(press('desk')).toHaveText('Ready: Take 1, Out 1');
  // ALREADY READY: the shared collection's Clock is taken by hand; it reads Ready, offers no button,
  // and nothing is sent. The cue rows under the line stay where they were (K5, #3377): a dock whose
  // picture lags its page must not find another control under a press aimed at Take or Out.
  const cueAt = async () => (await block('sh').getByTestId('dock-cue').boundingBox())!.y;
  await expect(ready('sh')).toHaveAttribute('data-ready', 'false');
  await expect(press('sh')).toBeVisible();
  const notReadyAt = await cueAt();
  await dockCall(page, (d) => d.air('c-clock', true));
  await expect(ready('sh')).toHaveAttribute('data-ready', 'true');
  await expect(press('sh')).toHaveCount(0);
  await agrees('1 of 3 ready · Desk: Not ready');
  expect(await cueAt(), 'the cue row did not move when the Ready line changed').toBe(notReadyAt);

  // A HIDDEN SCENE: one press sends exactly its list, each command once.
  await press('desk').click();
  await expect(ready('desk')).toHaveAttribute('data-ready', 'true');
  expect(await sent()).toEqual(['take Score', 'out Promo']);
  await agrees('2 of 3 ready · Game: Not ready');

  // PROGRAM: the first press asks for the confirm of exactly that list; the second sends it.
  await away();
  await cut(page, { desk: 'hidden', sh: 'program', game: 'program' });
  await expect(press('game')).toHaveText('Ready: Take 1');
  await press('game').click();
  await expect(press('game')).toHaveText('Confirm Take 1');
  await expect(ready('game')).toHaveAttribute('data-armed', 'true');
  expect(await sent()).toHaveLength(2);
  await press('game').click();
  await expect(ready('game')).toHaveAttribute('data-ready', 'true');
  expect(await sent()).toEqual(['take Score', 'out Promo', 'take Bug']);
  await agrees('All 3 scenes ready');

  // A CUT DURING THE CONFIRM: Desk is armed on Program, then OBS cuts it away. The confirm is void
  // and nothing is sent; the new list shows, and on Preview one press sends it.
  await dockCall(page, (d) => d.air('c-score', false));
  await away();
  await cut(page, { desk: 'program', sh: 'program', game: 'hidden' });
  await press('desk').click();
  await expect(press('desk')).toHaveText('Confirm Take 1');
  await cut(page, { desk: 'preview', sh: 'program', game: 'hidden' });
  await expect(ready('desk')).toHaveAttribute('data-armed', 'false');
  await expect(press('desk')).toHaveText('Ready: Take 1');
  expect(await sent()).toHaveLength(3);
  // Back on Program with the same list: the voided confirm stays void, so one press only asks.
  // AN AIR CHANGE voids it too: armed on Program, another screen takes Promo.
  await cut(page, { desk: 'program', sh: 'program', game: 'hidden' });
  await expect(ready('desk')).toHaveAttribute('data-confirm', 'true');
  await expect(ready('desk')).toHaveAttribute('data-armed', 'false');
  await expect(press('desk')).toHaveText('Ready: Take 1');
  await press('desk').click();
  await expect(press('desk')).toHaveText('Confirm Take 1');
  await dockCall(page, (d) => d.air('c-promo', true));
  await expect(press('desk')).toHaveText('Ready: Take 1, Out 1');
  await expect(ready('desk')).toHaveAttribute('data-armed', 'false');
  expect(await sent()).toHaveLength(3);

  // AN UNKNOWN POSITION asks for the confirm as Program does.
  await away();
  await cut(page, { desk: null, sh: 'program', game: 'hidden' });
  await press('desk').click();
  await expect(press('desk')).toHaveText('Confirm Take 1, Out 1');
  expect(await sent()).toHaveLength(3);

  // A FAILED COMMAND: the Take is refused, the Out still goes, nothing is retried, and the scene
  // reads Not ready with what remains.
  await dockCall(page, (d) => d.failNext());
  await press('desk').click();
  await expect(press('desk')).toHaveText('Ready: Take 1');
  expect(await sent()).toEqual(['take Score', 'out Promo', 'take Bug', 'take Score', 'out Promo']);
  await page.waitForTimeout(500);
  expect(await sent(), 'nothing is sent again by itself').toHaveLength(5);

  // AC-4 with the new lines: every control inside the column, visible, focusable and 24 px high.
  expect(await misplaced(page)).toEqual([]);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // #3365's rule holds for the new blocks: the pointer rests on Desk's Ready while OBS cuts away from
  // Desk; nothing moves or folds under it, and the shared collection stays first.
  await away();
  await cut(page, { desk: 'program', sh: 'program', game: 'hidden' });
  await expect.poll(top).toEqual(['sh', 'desk', 'game']);
  const box = (await press('desk').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await cut(page, { desk: 'hidden', sh: 'program', game: 'program' });
  await expect(block('game')).toHaveAttribute('data-mark', 'program');
  expect((await press('desk').boundingBox())!.y, 'the Ready under the pointer did not move').toBe(box.y);
  await expect(block('desk').getByTestId('dock-cue')).toHaveCount(2);
  await away();
  await expect.poll(top).toEqual(['sh', 'game', 'desk']);
});

test('AC-9: Switch production is refused with its reason, or lists, asks once naming both, and reads the conditions again at the confirm; no links reporting says only that', async ({ page }) => {
  await mount(page);
  const dock = page.getByTestId('live-dock');
  const call = (method: string, arg?: unknown) =>
    page.evaluate(([m, a]) => (window as unknown as { __dock: Record<string, (x?: unknown) => unknown> }).__dock[m as string](a), [method, arg] as const);
  const row = dock.getByTestId('dock-switch');
  await expect(row).toHaveAttribute('data-step', 'closed');

  // Refused (R2): the reason, no list, no question, and nothing switched.
  await call('refuseSwitch', 'Desk is on Program in OBS.');
  await row.getByTestId('dock-switch-open').click();
  await expect(row).toHaveAttribute('data-step', 'refused');
  await expect(row.getByTestId('dock-switch-refused')).toHaveText('Cannot switch now. Desk is on Program in OBS.');
  await expect(row.getByTestId('dock-switch-choice')).toHaveCount(0);
  expect(await misplaced(page)).toEqual([]);
  await row.getByTestId('dock-switch-open').click();
  await expect(row).toHaveAttribute('data-step', 'closed');

  // Allowed: the other published production, never this one, then the one question.
  await call('refuseSwitch', null);
  await row.getByTestId('dock-switch-open').click();
  await expect(row.getByTestId('dock-switch-choice')).toHaveCount(1);
  await expect(row.getByTestId('dock-switch-choice')).toContainText('Morning Show');
  await expect(row.getByTestId('dock-switch-choice')).toContainText('Studio team');
  expect(await misplaced(page)).toEqual([]);
  // One graphic on air in the production being left.
  await dock.getByTestId('dock-scene-head').first().click();
  await dock.getByTestId('dock-take').first().click();
  await row.getByTestId('dock-switch-choice').click();
  await expect(row.getByTestId('dock-switch-question')).toHaveText(
    `Leave ${name40('Evening News production')} and open Morning Show? 1 graphic stays on in it. Nothing is sent to either.`,
  );
  expect(await misplaced(page)).toEqual([]);

  // The conditions change before the confirm: it is refused with the new reason, and nothing switches.
  await call('refuseSwitch', 'A command is still being sent or is not confirmed.');
  await row.getByTestId('dock-switch-confirm').click();
  await expect(row.getByTestId('dock-switch-refused')).toContainText('still being sent');
  expect(await call('switchedTo')).toEqual([]);

  // The reason goes, another comes, then none is left: the words never outlast their reason, and no
  // row under them moves (K5).
  const why = row.getByTestId('dock-switch-refused');
  const under = async () => (await dock.getByTestId('dock-scene').first().boundingBox())!.y;
  const y = await under();
  await call('refuseSwitch', 'Desk is on Program in OBS.');
  await expect(why).toHaveText('Cannot switch now.');
  expect(await under()).toBe(y);
  await call('refuseSwitch', null);
  await expect(why).toHaveText('You can switch now.');
  expect(await under()).toBe(y);

  // Refused again as it is pressed: the new reason, and nothing switches.
  await call('refuseSwitch', 'Desk is on Program in OBS.');
  await row.getByTestId('dock-switch-open').click();
  await row.getByTestId('dock-switch-open').click();
  await expect(why).toHaveText('Cannot switch now. Desk is on Program in OBS.');
  expect(await call('switchedTo')).toEqual([]);

  // Allowed again: one press opens the list, and the confirm switches to the production it named.
  await call('refuseSwitch', null);
  await expect(row.getByTestId('dock-switch-open')).toHaveText('Switch production');
  await row.getByTestId('dock-switch-open').click();
  await row.getByTestId('dock-switch-choice').click();
  await row.getByTestId('dock-switch-confirm').click();
  expect(await call('switchedTo')).toEqual(['p2']);

  // No link reporting: that line, in place of the health line, and no word about OBS's position.
  await expect(dock.getByTestId('dock-obs-unknown')).toBeVisible();
  await call('noLinks', true);
  await expect(dock.getByTestId('dock-no-links')).toHaveText('No links reporting for this production');
  await expect(dock.getByTestId('dock-obs-unknown')).toHaveCount(0);
  await expect(dock.getByTestId('dock-health')).toHaveCount(0);
});

test('a dock as narrow as OBS first makes it keeps every cue name, Take and Out inside the column, and no press moves a row (AC-4, K5)', async ({ page }) => {
  await mount(page);
  const dock = page.getByTestId('live-dock');
  const cues = dock.getByTestId('dock-cue');
  await cut(page, { s0: 'program', s1: 'preview' });
  await expect(cues).toHaveCount(4);
  /** Where every cue row and button is, and what is cut off or missing. */
  const read = () =>
    page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const bad: string[] = [];
      const places: number[] = [];
      for (const cue of document.querySelectorAll('[data-testid="dock-cue"]')) {
        const name = cue.querySelector<HTMLElement>('.live-dock-cue-name')!;
        if (name.clientWidth < 40 || name.scrollWidth > name.clientWidth + 1) bad.push(`name ${name.clientWidth} of ${name.scrollWidth}`);
        const state = cue.querySelector<HTMLElement>('.live-dock-cue-state')!;
        if (state.scrollWidth > state.clientWidth + 1 || state.scrollHeight > state.clientHeight + 1) bad.push(`state "${state.textContent}" is cut`);
        for (const b of cue.querySelectorAll('button')) {
          const r = b.getBoundingClientRect();
          if (r.left < 0 || r.right > width || r.height < 24 || b.scrollWidth > b.clientWidth + 1) bad.push(`${b.textContent} ${r.left}..${r.right} x ${r.height}`);
          places.push(r.left, r.top + scrollY);
        }
      }
      return { bad, places };
    });
  for (const width of [80, 120, 150, 200, 239]) {
    await page.setViewportSize({ width, height: 800 });
    const before = await read();
    expect(before.bad, `${width} px`).toEqual([]);
    // Every word a row's state can say, in its own place.
    const words = await cues.first().getByTestId('dock-cue-state').evaluate((el) => {
      const was = el.textContent;
      const cut = ['Sending', 'Refused', 'Not confirmed', 'On'].filter((w) => ((el.textContent = w), el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1));
      el.textContent = was;
      return cut;
    });
    expect(words, `state words cut at ${width} px`).toEqual([]);
    // An Out and a Take, which also turn the scene's Ready to Not ready and back.
    await cues.first().getByTestId('dock-take').click();
    await expect(cues.first()).toHaveAttribute('data-on', 'true');
    expect((await read()).places, `Take at ${width} px`).toEqual(before.places);
    await cues.first().getByTestId('dock-out').click();
    await expect(cues.first()).toHaveAttribute('data-on', 'false');
    expect((await read()).places, `Out at ${width} px`).toEqual(before.places);
  }
  // What comes and goes with no press moves no row either: a refusal that is over and one that is
  // back, and the panel's line as other pages take the panel.
  const call = (method: string, arg?: unknown) =>
    page.evaluate(([m, a]) => (window as unknown as { __dock: Record<string, (x?: unknown) => unknown> }).__dock[m as string](a), [method, arg] as const);
  for (const width of [80, 120, 150, 200, 239]) {
    await page.setViewportSize({ width, height: 800 });
    await call('refuseSwitch', 'Desk is on Program in OBS.');
    await dock.getByTestId('dock-switch-open').click();
    const { places } = await read();
    for (const [method, arg] of [['refuseSwitch', null], ['refuseSwitch', 'Another reason.'], ['panel', 'held'], ['panel', 'here'], ['panel', 'off']] as const) {
      await call(method, arg);
      expect((await read()).places, `${method} ${arg} at ${width} px`).toEqual(places);
    }
    await dock.getByTestId('dock-switch-open').click();
    await expect(dock.getByTestId('dock-switch')).toHaveAttribute('data-step', 'closed');
  }

  // From 240 px the row is the one line it was.
  await page.setViewportSize({ width: 240, height: 800 });
  const line = await cues.first().evaluate((el) => [...el.children].map((c) => Math.round(c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2)));
  expect(Math.max(...line) - Math.min(...line)).toBeLessThanOrEqual(2);
});

test('Update stands in one place, names its cue, and nothing it says moves a row, at any width (AC-12)', async ({ page }) => {
  await mount(page);
  await cut(page, { s0: 'program', s1: 'preview' });
  const place = page.getByTestId('dock-update');
  const press = page.getByTestId('dock-update-press');
  const offer = (next: unknown) => page.evaluate((n) => (window as unknown as { __dock: { offerUpdate: (n: unknown) => void } }).__dock.offerUpdate(n), next);
  const tops = () => page.getByTestId('dock-cue').evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect().top + scrollY));
  const one = { graphic: 'g', cueId: 'c-s0-0', label: name40('Lower third for the guest'), says: `Name: ${'Long name '.repeat(6).trim()}`, can: true, more: 2 };
  for (const width of [80, 120, 150, 200, 239, 240, 300]) {
    await page.setViewportSize({ width, height: 800 });
    await offer({ offer: null, line: null });
    await expect(place).toContainText('No changed text to send');
    await expect(press).toBeDisabled();
    const before = await tops();
    for (const next of [
      { offer: null, none: 'A changed text waits', line: null },
      { offer: null, none: 'Cannot see what is on air', line: null },
      { offer: one, line: null },
      { offer: { ...one, can: false, says: 'Place or size differs. Use the production page.' }, line: 'Not confirmed: Update, Score and clock. Look at the output.' },
    ]) {
      await offer(next);
      if ('none' in next) await expect(place).toContainText(next.none!);
      expect(await tops(), `rows at ${width} px`).toEqual(before);
      const r = (await press.boundingBox())!;
      expect(r.x >= 0 && r.x + r.width <= width && r.height >= 24, `Update at ${width} px`).toBe(true);
    }
    // The line of the last press is whole: it says where to look.
    expect(await page.getByTestId('dock-card-line').evaluate((el) => el.scrollHeight <= el.clientHeight + 1), `the line at ${width} px`).toBe(true);
    await expect(press).toBeDisabled();
  }
  await offer({ offer: one, line: null });
  await press.click();
  expect(await page.evaluate(() => (window as unknown as { __dock: { updated: () => string[] } }).__dock.updated())).toEqual(['c-s0-0']);
});

test('with live controls and none pinned, the dock says where they come from, and the line moves nothing under a pointer (#5467)', async ({ page }) => {
  await mount(page);
  const hint = page.getByTestId('dock-cards-none');
  const pinnable = (on: boolean) => page.evaluate((v) => (window as unknown as { __dock: { pinnable: (on: boolean) => void } }).__dock.pinnable(v), on);
  await expect(hint).toHaveCount(0);
  await page.getByTestId('dock-update').hover();
  await pinnable(true);
  await expect(hint).toHaveCount(0);
  await leave(page);
  await expect(hint).toHaveText('Pin a graphic’s buttons on the production page to have them here.');
  for (const width of [80, 300]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await hint.evaluate((el) => el.scrollWidth <= el.clientWidth), `the line at ${width} px`).toBe(true);
  }
});

test('the line about the outputs says that presses are slow unless a scene has something worse to say, and moves no button as it comes and goes, at any width (AC-13)', async ({ page }) => {
  await mount(page);
  await cut(page, { s0: 'program', s1: 'preview' });
  const dock = page.getByTestId('live-dock');
  const say = (next: unknown) => page.evaluate((n) => (window as unknown as { __dock: { outputs: (n: unknown) => void } }).__dock.outputs(n), next);
  const tops = () => dock.locator('button').evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().top * 10) / 10));
  const READY = { tone: 'ok', state: 'Ready' };
  const line = dock.locator('.live-dock-line');
  for (const width of [80, 120, 150, 200, 240, 300]) {
    await page.setViewportSize({ width, height: 800 });
    await say({ late: false, noLinks: false, health: READY });
    const rows = await tops();
    for (const [next, shows, words] of [
      [{ late: true, noLinks: false, health: READY }, 'dock-late', 'Commands slow'],
      [{ late: true, noLinks: true, health: READY }, 'dock-late', 'Commands slow'],
      [{ late: false, noLinks: true, health: READY }, 'dock-no-links', 'No links reporting for this production'],
      [{ late: true, noLinks: false, health: { tone: 'warn', state: 'Not ready: Scorebug' } }, 'dock-health', 'Not ready: Scorebug'],
      [{ late: true, noLinks: false, health: { tone: 'bad', state: 'Not answering' } }, 'dock-health', 'Not answering'],
    ] as const) {
      await say(next);
      await expect(line.locator('[data-testid]')).toHaveCount(1);
      await expect(line.getByTestId(shows)).toContainText(words);
      expect(await tops(), `${words} at ${width} px`).toEqual(rows);
      if (shows !== 'dock-late') continue;
      // Whole, inside its place and the column, at the width OBS first makes a dock too.
      const cutOff = await line.getByTestId(shows).evaluate((el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.parentElement!.clientHeight || el.getBoundingClientRect().right > innerWidth);
      expect(cutOff, `${width} px`).toBe(false);
    }
  }
  // Without scene rows there is no line, and its place is kept.
  await say({ late: false, noLinks: false, health: null });
  await expect(line).toBeEmpty();
  const bare = await tops();
  await say({ late: true, noLinks: false, health: null });
  await expect(line).toContainText('Commands slow');
  expect(await tops()).toEqual(bare);
});

test('while it is not known whether the show is published, the dock says so in the line, takes nothing, can still be switched, and moves no button (#4989)', async ({ page }) => {
  await mount(page);
  await cut(page, { s0: 'program', s1: 'preview' });
  const dock = page.getByTestId('live-dock');
  const line = dock.locator('.live-dock-line');
  const know = (next: { published: boolean; checking: string | null }) => page.evaluate((n) => (window as unknown as { __dock: { publication: (n: unknown) => void } }).__dock.publication(n), next);
  const tops = () => dock.locator('button').evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().top * 10) / 10));
  for (const width of [80, 120, 150, 200, 240, 300]) {
    await page.setViewportSize({ width, height: 800 });
    await know({ published: false, checking: null });
    const at = await tops();
    await expect(dock.getByTestId('dock-unpublished')).toHaveText('Not published');
    for (const words of ['Checking show', 'Opening show']) {
      await know({ published: false, checking: words });
      await expect(line.getByTestId('dock-checking')).toHaveText(words);
      await expect(dock.getByTestId('dock-unpublished')).toHaveCount(0);
      await expect(dock.getByTestId('dock-take').first()).toBeDisabled();
      await expect(dock.getByTestId('dock-switch-open')).toBeEnabled();
      expect(await tops(), `${words} at ${width} px`).toEqual(at);
      const cutOff = await line.getByTestId('dock-checking').evaluate((el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.parentElement!.clientHeight);
      expect(cutOff, `${words} at ${width} px`).toBe(false);
    }
  }
});

test('obs-overlay-default AC-8: without scenes the dock shows the rundown as one Overlay block, each graphic cue with its own Take and Out, inside 300 px', async ({ page }) => {
  await page.setViewportSize({ width: WIDTH, height: 800 });
  await page.goto('/app#/home');
  await page.waitForFunction(() => !!document.querySelector('#root')?.children.length);
  await page.evaluate(async (label) => {
    const { mountLiveDock } = await __noacgImport('/src/components/home/liveDockHarness.tsx');
    const graphics = Array.from({ length: 14 }, (_, i) => ({ id: `g${i}`, name: `Graphic ${i}`, template: { js: '' } }));
    const show = {
      id: 'p1',
      name: 'Evening News',
      // Scenes off, and a plain folder: its cue is in the overlay as any other.
      folders: [{ id: 'f1', name: 'Interview' }],
      cues: [
        ...graphics.map((g, i) => ({ id: `c${i}`, sourceId: g.id, label: `${label} ${i}`, values: {}, ...(i === 3 ? { folderId: 'f1' } : {}) })),
        // A server cue is not drawn by the overlay link, so it has no row here.
        { id: 'srv', source: 'playout', sourceId: 'clip', label: 'Server clip', values: {} },
      ],
      graphics,
      bindings: {},
      sources: [],
    };
    document.getElementById('root')!.style.display = 'none';
    const el = document.body.appendChild(document.createElement('div'));
    (window as unknown as { __dock: unknown }).__dock = mountLiveDock(el, show as never, []);
    await new Promise((resolve) => setTimeout(resolve));
  }, name40('Lower third for the guest'));
  const dock = page.getByTestId('live-dock');
  const overlay = dock.getByTestId('dock-overlay');
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText('Overlay');
  await expect(dock.getByTestId('dock-scenes')).toHaveCount(0);
  await expect(overlay.getByTestId('dock-cue')).toHaveCount(14);
  await expect(overlay.locator('[data-cue="srv"]')).toHaveCount(0);
  expect(await overlay.getByTestId('dock-cue').evaluateAll((els) => els.map((el) => el.getAttribute('data-cue')))).toEqual(Array.from({ length: 14 }, (_, i) => `c${i}`));
  expect(await misplaced(page)).toEqual([]);

  // Take and Out are separate buttons: off air only Take is live, on air only Out.
  const cue = overlay.locator('[data-cue="c3"]');
  await expect(cue.getByTestId('dock-out')).toBeDisabled();
  await cue.getByTestId('dock-take').click();
  await expect(cue).toHaveAttribute('data-on', 'true');
  await expect(cue.getByTestId('dock-take')).toBeDisabled();
  await expect(overlay).toContainText('1 on');
  expect(await misplaced(page)).toEqual([]);
  await cue.getByTestId('dock-out').click();
  await expect(cue).toHaveAttribute('data-on', 'false');
  await expect(cue.getByTestId('dock-take')).toBeEnabled();
  await expect(overlay).not.toContainText('1 on');
});

test('obs-overlay-default AC-6: a cue in two scenes is in both blocks, marked with where it lives; one Take shows it on in both, and Ready names the other scene and confirms while it is on Program', async ({ page }) => {
  await page.setViewportSize({ width: WIDTH, height: 800 });
  await page.goto('/app#/home');
  await page.waitForFunction(() => !!document.querySelector('#root')?.children.length);
  await page.evaluate(async () => {
    const { mountLiveDock } = await __noacgImport('/src/components/home/liveDockHarness.tsx');
    const scenes = [
      { id: 'desk', name: 'Desk' },
      { id: 'game', name: 'Game' },
    ];
    const g = (id: string, name: string) => ({ id, name, template: { js: '' } });
    const show = {
      id: 'p3',
      name: 'Shared cue',
      obsScenes: true,
      folders: scenes.map((s) => ({ ...s, mode: 'manual', obsScene: true })),
      graphics: [g('g-score', 'Score'), g('g-bug', 'Bug')],
      cues: [
        { id: 'c-score', sourceId: 'g-score', label: 'Score', values: {}, folderId: 'desk', alsoIn: ['game'] },
        { id: 'c-bug', sourceId: 'g-bug', label: 'Bug', values: {}, folderId: 'game' },
      ],
      bindings: {},
      sources: [],
    };
    document.getElementById('root')!.style.display = 'none';
    const el = document.body.appendChild(document.createElement('div'));
    (window as unknown as { __dock: unknown }).__dock = mountLiveDock(el, show as never, scenes);
    await new Promise((resolve) => setTimeout(resolve));
  });
  const dock = page.getByTestId('live-dock');
  const block = (id: string) => dock.locator(`[data-testid="dock-scene"][data-scene="${id}"]`);
  await leave(page);
  await cut(page, { desk: 'program', game: 'preview' });
  await expect(block('desk').locator('[data-cue="c-score"]')).toHaveCount(1);
  await expect(block('game').locator('[data-cue="c-score"]')).toHaveCount(1);
  await expect(block('game').locator('[data-cue="c-score"]').getByTestId('dock-cue-home')).toHaveText('▤ Desk');
  await expect(block('desk').getByTestId('dock-cue-home')).toHaveCount(0);
  // Game's Ready would take Score, which Desk shows too: it says so, and Desk on Program asks for the confirm.
  await expect(block('game').getByTestId('dock-ready-others')).toHaveText('also Desk');
  await expect(block('game').getByTestId('dock-ready')).toHaveAttribute('data-confirm', 'true');
  // One Take from either block puts the one cue on in both.
  await block('game').locator('[data-cue="c-score"]').getByTestId('dock-take').click();
  await expect(block('desk').locator('[data-cue="c-score"]')).toHaveAttribute('data-on', 'true');
  await expect(block('game').locator('[data-cue="c-score"]')).toHaveAttribute('data-on', 'true');
  await block('desk').locator('[data-cue="c-score"]').getByTestId('dock-out').click();
  await expect(block('game').locator('[data-cue="c-score"]')).toHaveAttribute('data-on', 'false');
});
