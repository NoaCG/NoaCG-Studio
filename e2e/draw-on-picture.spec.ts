// covers: src/components/draw/**, src/app/drawHash.ts, src/store/settleWork.ts
// DRAW ON A PICTURE (docs/work-specs/draw-on-picture/spec.md AC-1, AC-2, AC-3, AC-5, AC-6): the picture
// window, which a video mixer shows to viewers, changes on Take and Marks off and on nothing else.
// The strokes and the line between the two pages have their own Node test, scripts/draw-on-picture.test.mjs.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { parkFocusOffControls } from './_keys';

const GREEN = [0, 128, 0];
const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 40);

/** A camera and a shared window made of a canvas in one flat color, 1280x720 unless told otherwise. */
async function simulateSources(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const world = window as unknown as { source: { paint: (color: string, w?: number, h?: number) => void; refuse: boolean; end: () => void } };
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    let color = 'green';
    let track: MediaStreamTrack | undefined;
    const draw = () => {
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    };
    const open = async () => {
      if (world.source.refuse) throw new DOMException('refused', 'NotAllowedError');
      draw();
      const stream = canvas.captureStream(25);
      track = stream.getVideoTracks()[0];
      return stream;
    };
    setInterval(draw, 40);
    world.source = {
      refuse: false,
      paint: (next, w = canvas.width, h = canvas.height) => {
        color = next;
        if (w !== canvas.width) canvas.width = w;
        if (h !== canvas.height) canvas.height = h;
        draw();
      },
      end: () => { track?.stop(); track?.dispatchEvent(new Event('ended')); },
    };
    navigator.mediaDevices.getUserMedia = open;
    navigator.mediaDevices.getDisplayMedia = open;
  });
}

/** Colors of the picture window at points of a 1920 wide picture. */
const pixels = (picture: Page, points: [number, number][]) =>
  picture.getByTestId('draw-picture').evaluate((el, at) => {
    const canvas = el as HTMLCanvasElement;
    const k = canvas.width / 1920;
    return at.map(([x, y]) => [...canvas.getContext('2d')!.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data.slice(0, 3)]);
  }, points);
const whole = (picture: Page) => picture.getByTestId('draw-picture').evaluate((el) => (el as HTMLCanvasElement).toDataURL());

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function openPicture(page: Page): Promise<Page> {
  const opened = page.context().waitForEvent('page');
  await button(page, 'Open the picture window').click();
  const picture = await opened;
  await expect(picture.getByTestId('draw-picture')).toBeVisible();
  await expect(button(page, 'Open the picture window')).toBeHidden();
  return picture;
}

async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const b = (await page.getByTestId('draw-stage').boundingBox())!;
  const k = b.width / 1920;
  await page.mouse.move(b.x + from[0] * k, b.y + from[1] * k);
  await page.mouse.down();
  await page.mouse.move(b.x + to[0] * k, b.y + to[1] * k, { steps: 6 });
  await page.mouse.up();
}

const freezeCamera = async (page: Page) => {
  await button(page, 'Camera').click();
  await expect(button(page, 'Freeze')).toBeEnabled();
  await button(page, 'Freeze').click();
};

test.beforeEach(async ({ context, page }) => {
  await simulateSources(context);
  await page.goto('/app#/draw');
  await expect(button(page, 'Camera')).toBeVisible();
});

test('Take waits for a pasted picture, and the newest one wins', async ({ page }) => {
  const picture = await openPicture(page);
  // A busy browser puts `toBlob` off for seconds, so no Take may need it (R10).
  await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = () => undefined; });
  await freezeCamera(page);
  await expect(button(page, 'Take')).toBeEnabled();
  // Pictures open only when the test lets them, and it waits until the page has handled them.
  await page.evaluate(() => {
    const open = window.createImageBitmap.bind(window);
    const waiting: (() => Promise<void>)[] = [];
    Object.assign(window, { letOpen: (i: number) => waiting[i](), createImageBitmap: (file: Blob) => new Promise((done) => {
      waiting.push(async () => {
        done(await open(file));
        await new Promise((handled) => { setTimeout(handled, 50); });
      });
    }) });
  });
  const paste = (color: string) => page.evaluate(async (c) => {
    const canvas = new OffscreenCanvas(320, 180);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = c;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const data = new DataTransfer();
    data.items.add(new File([await canvas.convertToBlob()], 'a.png', { type: 'image/png' }));
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data }));
  }, color);
  const letOpen = (i: number) => page.evaluate((n) => (window as unknown as { letOpen: (i: number) => Promise<void> }).letOpen(n), i);

  await paste('red');
  await expect(button(page, 'Take')).toBeDisabled();
  await paste('blue');
  await letOpen(1);
  await expect(button(page, 'Take')).toBeEnabled();
  await letOpen(0);
  await button(page, 'Take').click();
  await expect(page.getByTestId('draw-held').locator('svg')).toBeVisible();
  const [shown] = await pixels(picture, [[960, 540]]);
  expect(near(shown, [0, 0, 255]), `the newest picture: ${shown}`).toBe(true);

  // A camera opened after a slow picture stays: the picture comes too late.
  await paste('red');
  await button(page, 'Camera').click();
  await expect(button(page, 'Freeze')).toBeEnabled();
  await letOpen(2);
  await expect(button(page, 'Freeze')).toBeEnabled();

  // And a picture opened while a camera waits for permission stays: the camera comes too late.
  await page.evaluate(() => {
    const open = navigator.mediaDevices.getUserMedia;
    navigator.mediaDevices.getUserMedia = async () => {
      await new Promise((allow) => { Object.assign(window, { allow }); });
      const stream = await open.call(navigator.mediaDevices, { video: true });
      Object.assign(window, { late: stream.getVideoTracks()[0] });
      return stream;
    };
  });
  await button(page, 'Camera').click();
  await paste('blue');
  await page.evaluate(() => (window as unknown as { allow: () => void }).allow());
  await expect.poll(() => page.evaluate(() => (window as unknown as { late?: MediaStreamTrack }).late?.readyState)).toBe('ended');
  await letOpen(3);
  await expect(button(page, 'Take')).toBeEnabled();
});

test('the picture window changes on Take and Marks off alone', async ({ page }) => {
  const picture = await openPicture(page);
  await expect(page.getByTestId('draw-held')).toHaveText('Empty');
  // From here on both pages only load their own files: nothing is posted, no address carries more than a
  // file's name, and no socket is written to (a dev server's own sends a short sign of life).
  const sent: string[] = [];
  page.context().on('request', (r) => {
    if (r.method() !== 'GET' || (/^(https?|wss?):/.test(r.url()) && r.url().length > 300)) sent.push(`${r.method()} ${r.url().slice(0, 300)}`);
  });
  for (const p of [page, picture]) p.on('websocket', (s) => s.on('framesent', (f) => { if (f.payload.length > 200) sent.push(s.url()); }));

  await freezeCamera(page);
  await button(page, 'Circle').click();
  await drag(page, [960, 540], [1160, 540]);
  expect(await pixels(picture, [[100, 100]])).toEqual([[0, 0, 0]]);

  await button(page, 'Take').click();
  await expect(page.getByTestId('draw-held').locator('svg')).toBeVisible();
  const [mark, middle] = await pixels(picture, [[1160, 540], [960, 540]]);
  expect(near(mark, [255, 226, 61]), `the circle's line: ${mark}`).toBe(true);
  expect(near(middle, GREEN), `the picture inside it: ${middle}`).toBe(true);
  const taken = await whole(picture);

  // Everything else the page can do, one after the other.
  await page.evaluate(() => (window as unknown as { source: { paint: (c: string) => void } }).source.paint('blue'));
  await drag(page, [300, 300], [600, 500]);
  await button(page, 'Undo').click();
  await button(page, 'Clear').click();
  await button(page, 'Back to live').click();
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect(button(page, 'Back to live')).toBeVisible();
  await button(page, 'Share a window').click();
  await expect(button(page, 'Trim')).toBeVisible();
  await page.evaluate(() => (window as unknown as { source: { end: () => void } }).source.end());
  await expect(page.getByText('The window is no longer shared.')).toBeVisible();
  for (const name of ['Take', 'Marks off']) {
    await button(page, name).focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('Enter');
  }
  await page.reload();
  await expect(page.getByTestId('draw-held').locator('svg')).toBeVisible();
  expect(await whole(picture)).toBe(taken);

  await expect(button(page, 'Take')).toBeDisabled();
  await button(page, 'Marks off').click();
  await expect(button(page, 'Marks off')).toBeDisabled();
  const [bare] = await pixels(picture, [[1160, 540]]);
  expect(near(bare, GREEN), `no circle left: ${bare}`).toBe(true);
  expect(sent).toEqual([]);
});

test('a Take never shows an empty or a half picture', async ({ page }) => {
  const picture = await openPicture(page);
  await freezeCamera(page);
  await button(page, 'Take').click();
  await expect.poll(async () => near((await pixels(picture, [[10, 10]]))[0], GREEN)).toBe(true);
  // Reads the canvas on every frame and message while Takes of two colors follow each other.
  await picture.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="draw-picture"]')!;
    const seen = ((window as unknown as { seen: string[] }).seen = [] as string[]);
    setInterval(() => {
      const ctx = canvas.getContext('2d')!;
      const at = (x: number, y: number) => {
        const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
        return r < 60 && b < 60 && g > 90 ? 'green' : b > 200 && r < 60 ? 'blue' : `other ${r} ${g} ${b}`;
      };
      const [first, last] = [at(5, 5), at(canvas.width - 5, canvas.height - 5)];
      const now = first === last ? first : `half ${first} ${last}`;
      if (seen[seen.length - 1] !== now) seen.push(now);
    }, 4);
  });
  for (const color of ['blue', 'green']) {
    await page.evaluate((c) => (window as unknown as { source: { paint: (c: string) => void } }).source.paint(c), color);
    await button(page, 'Back to live').click();
    await expect.poll(() => page.locator('video').evaluate((el) => {
      const probe = document.createElement('canvas').getContext('2d')!;
      probe.drawImage(el as HTMLVideoElement, 0, 0, 1, 1);
      const [, g, b] = probe.getImageData(0, 0, 1, 1).data;
      return b > g ? 'blue' : 'green';
    })).toBe(color);
    await button(page, 'Freeze').click();
    await button(page, 'Take').click();
    await expect.poll(() => picture.evaluate(() => (window as unknown as { seen: string[] }).seen.at(-1))).toBe(color);
  }
  expect(await picture.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual(['green', 'blue', 'green']);
});

test('a reloaded picture window gets back what it held, a new one stays black', async ({ page, context }) => {
  const picture = await openPicture(page);
  // Nothing of the app itself, in a browser that has never answered its notices.
  expect(await picture.evaluate(() => document.body.innerText.trim())).toBe('');
  await freezeCamera(page);
  await button(page, 'Arrow').click();
  await drag(page, [300, 300], [900, 300]);
  await button(page, 'Take').click();
  await expect(page.getByTestId('draw-held').locator('svg')).toBeVisible();
  const taken = await whole(picture);
  await picture.reload();
  await expect.poll(() => whole(picture)).toBe(taken);

  await picture.close();
  await expect(page.getByText('The picture window is closed.')).toBeVisible();
  await expect(button(page, 'Take')).toBeDisabled();
  const next = await openPicture(page);
  expect(await pixels(next, [[600, 300]])).toEqual([[0, 0, 0]]);
  await button(page, 'Take').click();
  await expect.poll(() => whole(next)).toBe(taken);

  // The drawing page crashes: the window keeps the picture, and a new page takes it from there.
  const crashed = page.waitForEvent('crash');
  const devtools = await context.newCDPSession(page);
  void devtools.send('Page.crash').catch(() => undefined); // never answers: the page is gone
  await crashed;
  const again = await context.newPage();
  await again.goto('/app#/draw');
  await expect(again.getByTestId('draw-held').locator('svg')).toBeVisible();
  expect(await whole(next)).toBe(taken);
  await button(again, 'Marks off').click();
  await expect.poll(async () => near((await pixels(next, [[600, 300]]))[0], GREEN)).toBe(true);
});

test('one drawing page sends, and a second one takes over only by its button', async ({ page, context }) => {
  const picture = await openPicture(page);
  const second = await context.newPage();
  await second.goto('/app#/draw');
  await expect(second.getByText('Another page is drawing.')).toBeVisible();
  await expect(button(second, 'Take')).toBeHidden();
  await button(second, 'Take over here').click();
  await expect(button(second, 'Take')).toBeVisible();
  await expect(page.getByText('Another page is drawing.')).toBeVisible();
  await freezeCamera(second);
  await button(second, 'Take').click();
  await expect.poll(async () => near((await pixels(picture, [[10, 10]]))[0], GREEN)).toBe(true);

  // A second picture window that is covered shuts Take, though the first one is in view.
  const other = await context.newPage();
  await other.goto('/app#/draw/picture');
  await expect(second.getByText('2 picture windows are open.')).toBeVisible();
  const cover = (state: string) => other.evaluate((s) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
  await cover('hidden');
  await expect(second.getByText('A picture window is covered. Leave a part of it showing, or close it.')).toBeVisible();
  await expect(button(second, 'Take')).toBeDisabled();
  await cover('visible');
  await button(second, 'Take').click();
  await expect.poll(async () => near((await pixels(other, [[10, 10]]))[0], GREEN)).toBe(true);

  // A window that gets no frames is covered too, though its page is still called visible.
  await other.evaluate(() => { window.requestAnimationFrame = () => 0; });
  await expect(button(second, 'Take')).toBeDisabled();
  await other.close();
  await expect(button(second, 'Take')).toBeEnabled();

  // The studio is another page load than this one, both ways (src/components/draw/OtherPageLoad.tsx).
  await second.evaluate(() => { (window as unknown as { same: boolean }).same = true; window.location.hash = '#/home'; });
  await expect.poll(() => second.evaluate(() => (window as unknown as { same?: boolean }).same ?? false).catch(() => true)).toBe(false);
});

test('an open studio page changes to drawing only after its question and its save', async ({ context }) => {
  // Any spelling the router reads as drawing is one page load, not one after the other.
  const short = await context.newPage();
  let loads = 0;
  short.on('load', () => { loads += 1; });
  await short.goto('/app#draw');
  await expect(button(short, 'Camera')).toBeVisible();
  expect(loads).toBe(1);
  await short.close();

  const studio = await context.newPage();
  await studio.goto('/app#/home');
  await expect(studio.locator('.topbar').first()).toBeVisible();
  const same = () => studio.evaluate(() => (window as unknown as { same?: boolean }).same ?? false);
  // A surface with unsaved work asks first: nothing reloads while it does.
  await studio.evaluate(async () => {
    const world = window as unknown as { same: boolean; go?: () => void; unguard: () => void };
    world.same = true;
    const { guardNavigation } = await window.__noacgImport('/src/app/router.ts');
    world.unguard = guardNavigation((proceed: () => void) => { world.go = proceed; });
    window.location.hash = '#/draw';
  });
  await expect.poll(() => studio.evaluate(() => !!(window as unknown as { go?: () => void }).go)).toBe(true);
  await studio.waitForTimeout(500);
  expect(await same()).toBe(true);
  await expect(studio.locator('.topbar').first()).toBeVisible();
  // A save that failed keeps the page, with the work still open in it.
  await studio.evaluate(async () => {
    const world = window as unknown as { go: () => void; unguard: () => void };
    const { useTemplateStore } = await window.__noacgImport('/src/store/templateStore.ts');
    const s = useTemplateStore.getState();
    s.setSaved({ ...s.saved, status: 'failed' });
    world.unguard();
    world.go();
  });
  await expect.poll(() => new URL(studio.url()).hash).toBe('#/home');
  expect(await same()).toBe(true);
  // Saved, it goes.
  await studio.evaluate(async () => {
    const { useTemplateStore } = await window.__noacgImport('/src/store/templateStore.ts');
    const s = useTemplateStore.getState();
    s.setSaved({ ...s.saved, status: 'saved' });
    window.location.hash = '#/draw';
  });
  await expect(button(studio, 'Camera')).toBeVisible();
  expect(await same()).toBe(false);
});

test('a refused source says so, and a trim goes when the shared window changes size', async ({ page }) => {
  await page.evaluate(() => { (window as unknown as { source: { refuse: boolean } }).source.refuse = true; });
  await button(page, 'Camera').click();
  await expect(page.getByText('The camera is not allowed. Allow it for this address.')).toBeVisible();
  await button(page, 'Share a window').click();
  await expect(page.getByText('No window was shared.')).toBeVisible();
  await page.evaluate(() => { navigator.mediaDevices.getDisplayMedia = async () => { throw new DOMException('Invalid state', 'InvalidStateError'); }; });
  await button(page, 'Share a window').click();
  await expect(page.getByText('Click this page and share again.')).toBeVisible();
  await page.evaluate(() => { navigator.mediaDevices.getDisplayMedia = navigator.mediaDevices.getUserMedia; });
  await page.evaluate(() => { (window as unknown as { source: { refuse: boolean } }).source.refuse = false; });

  await button(page, 'Share a window').click();
  await button(page, 'Trim').click();
  await drag(page, [480, 270], [1440, 810]);
  await expect(button(page, 'Whole window')).toBeVisible();
  // The help was clicked with the mouse: Space still freezes.
  await page.getByText('Show it in your mixer').click();
  await page.keyboard.press('Space');
  await expect(button(page, 'Back to live')).toBeVisible();
  const size = () => page.getByTestId('draw-still').evaluate((el) => (el as HTMLCanvasElement).width);
  expect(Math.abs((await size()) - 640)).toBeLessThan(6);
  await button(page, 'Back to live').click();
  await page.evaluate(() => (window as unknown as { source: { paint: (c: string, w: number, h: number) => void } }).source.paint('green', 800, 600));
  await expect(page.getByText('The shared window changed size, so its trim was removed.')).toBeVisible();
  await button(page, 'Freeze').click();
  expect(await size()).toBe(800);
});
