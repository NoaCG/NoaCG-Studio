// THE LIVE DOCK AT 300 PX (docs/work-specs/obs-scene-operations/spec.md AC-4, with AC-3's blocks).
// The app's page, its own UI hidden, mounts the real LiveDock (src/components/home/liveDockHarness.tsx) over 12 scenes
// whose names and cue labels are 40 characters, and moves each scene's reported OBS position as a
// cut does, which only a backend's Presence can do on the real page. Every control is read by its
// real bounds, visibility and focus, not by the absence of a scrollbar: fully inside the column,
// visible, at least 24 px high, and focusable when enabled, before and after blocks reorder. Then
// the two things a reorder must never do: move the focus off the control that held it, or turn a
// press started on one cue's button into a press of another's. The owner judges the look.
// covers: src/components/home/LiveDock.tsx, src/components/home/LiveDock.css, src/control/liveDock.ts, src/control/dockPress.ts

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

  // No report yet: one line says so, every scene is listed unmarked and folded (AC-3).
  await expect(dock.getByTestId('dock-obs-unknown')).toBeVisible();
  await expect(dock.getByTestId('dock-scene')).toHaveCount(12);
  await expect(dock.getByTestId('dock-cue')).toHaveCount(0);
  expect(await misplaced(page)).toEqual([]);
  // Opened, every scene's cues are drawn, inside the column.
  for (const head of await dock.getByTestId('dock-scene-head').all()) await head.click();
  await expect(dock.getByTestId('dock-cue')).toHaveCount(24);
  expect(await misplaced(page)).toEqual([]);

  // A cut: Scene 8 on Program, Scene 3 on Preview, the rest hidden. Program first, then Preview.
  await cut(page, Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`s${i}`, i === 7 ? 'program' : i === 2 ? 'preview' : 'hidden'])));
  await expect(dock.getByTestId('dock-obs-unknown')).toHaveCount(0);
  await expect(dock.locator('[data-scene="s7"]')).toHaveAttribute('data-mark', 'program');
  await expect(dock.locator('[data-scene="s2"]')).toHaveAttribute('data-mark', 'preview');
  const drawnOrder = () =>
    dock.getByTestId('dock-scene').evaluateAll((els) => els.map((el) => ({ id: el.getAttribute('data-scene'), y: el.getBoundingClientRect().top })).sort((a, b) => a.y - b.y).map((x) => x.id));
  expect((await drawnOrder()).slice(0, 2)).toEqual(['s7', 's2']);
  expect(await misplaced(page)).toEqual([]);

  // The focus stays on the control that held it while OBS cuts its scene from Preview to Program
  // and its block moves to the top. (A block drawn anew in another part of the dock, as a Program
  // section and a Preview section of their own would draw it, loses the focus.)
  await cut(page, { s9: 'preview', s7: 'program' });
  const held = dock.locator('[data-cue="c-s9-0"]').getByTestId('dock-take');
  await held.focus();
  const before = (await held.boundingBox())!.y;
  await cut(page, { s9: 'program', s7: 'preview' });
  await expect(dock.locator('[data-scene="s9"]')).toHaveAttribute('data-mark', 'program');
  expect((await held.boundingBox())!.y, 'the block moved up').toBeLessThan(before);
  expect(await held.evaluate((el) => document.activeElement === el)).toBe(true);
  expect(await misplaced(page)).toEqual([]);

  // A press started on one cue's Take and ended after a cut moved the blocks never presses another
  // cue: the button under the pointer at the end is another cue's, and neither is pressed.
  await cut(page, { s0: 'program' });
  const first = dock.locator('[data-cue="c-s0-0"]');
  const box = (await first.getByTestId('dock-take').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await cut(page, { s5: 'program' });
  const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-cue]')?.getAttribute('data-cue') ?? null, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  expect(under, 'another cue is under the pointer now').not.toBe('c-s0-0');
  await page.mouse.up();
  await expect(dock.locator('[data-cue][data-on="true"]')).toHaveCount(0);
  await expect(dock.locator('[data-cue][data-state="sending"], [data-cue][data-state="refused"]')).toHaveCount(0);

  // A press made where it started lands on that cue, and the row stays inside the column on air.
  await first.getByTestId('dock-take').click();
  await expect(first).toHaveAttribute('data-on', 'true');
  expect(await misplaced(page)).toEqual([]);
});
