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
// covers: src/components/home/LiveDock.tsx, src/components/home/LiveDock.css, src/control/liveDock.ts, src/control/dockPress.ts, src/components/home/useOperatorHere.ts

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
}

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
  // from its scene moves and folds nothing and the focus stays on it.
  const head = dock.locator('[data-scene="s2"]').getByTestId('dock-scene-head');
  await head.click();
  await page.mouse.move(WIDTH + 40, 10);
  expect(await head.evaluate((el) => document.activeElement === el && !el.matches(':focus-visible'))).toBe(true);
  await page.keyboard.press('ArrowDown');
  expect(await head.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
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
