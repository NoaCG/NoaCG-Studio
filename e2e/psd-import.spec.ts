// covers: src/assets/psd/**
//
// A Photoshop file as a layered SVG, through the /bridge page as `noacg psd` drives it (docs/AGENT_CLI.md).
// The files are made here (_psd.ts), good ones and hostile ones; the graphic the importer makes of the SVG
// is what gets compared with the finished picture inside the file, as the command does it.

import { test, expect, type Page } from '@playwright/test';
import { writePsdUint8Array, type Layer } from 'ag-psd';
import { box, outlineOf, paint, psd, PSD_SIZE, shape, text, type Ink } from './_psd';

type Line = { name: string; path: string[]; state: string; notes: string[]; hidden?: boolean };
interface Converted { svg: string; layers: Line[]; typefaces: Array<{ name: string; carried: boolean }>; pictureBytes: number; width: number; height: number; artboard?: string }
interface Comparison { result: string; share?: number; layers: Array<{ name: string; share: number }>; unchecked: string[]; standIn: string[]; notes: string[] }
type Bridge = Record<'psdInput' | 'psdStructure' | 'psdConvert' | 'psdCompare' | 'scaffold' | 'compose', (...args: unknown[]) => Promise<unknown>>;

const PATIENCE = 30_000;

async function toBridge(page: Page) {
  await page.goto('/bridge');
  await page.waitForFunction(() => (window as unknown as { __noacgBridgeReady?: boolean }).__noacgBridgeReady === true);
}

/** Ask one function of the page about `file`; what it refuses comes back as `{ refused }`. */
async function ask<T>(page: Page, file: Uint8Array, name: 'psdConvert' | 'psdStructure', ...args: unknown[]): Promise<T & { refused?: string }> {
  await page.evaluate(() => (window.noacgBridge as unknown as Bridge).psdInput());
  await page.setInputFiles('#noacg-psd', { name: 'a.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: Buffer.from(file) });
  return page.evaluate(([name, args]) => (window.noacgBridge as unknown as Bridge)[name as 'psdConvert'](...(args as unknown[])).catch((e: Error) => ({ refused: e.message })), [name, args] as const) as Promise<T & { refused?: string }>;
}
const convert = (page: Page, file: Uint8Array, artboard: string | null = null) => ask<Converted>(page, file, 'psdConvert', artboard, PATIENCE);

/** The graphic made of the SVG beside the finished picture: as drawn, or `settled` on air. */
async function compare(page: Page, { svg, width, height }: Converted, settled = false): Promise<Comparison> {
  const html = await page.evaluate(async ({ svg, settled }) => {
    const bridge = window.noacgBridge as unknown as Bridge;
    const { template } = (await bridge.scaffold({ svg, fileName: 'artwork.svg' })) as { template: { css: string } };
    return bridge.compose({ ...template, ...(settled ? {} : { js: '' }), css: `${template.css}\n.imported-design { left: 0; top: 0; right: auto; bottom: auto; transform: none;${settled ? '' : ' opacity: 1;'} }\n` }, 'onair') as Promise<string>;
  }, { svg, settled });
  const view = await page.context().newPage();
  await view.setViewportSize({ width: 1920, height: 1080 });
  await view.goto('/bridge');
  await view.setContent(html);
  await view.evaluate(() => document.fonts.ready);
  if (settled) await view.waitForTimeout(2_000); // the entrance
  const shots: Record<string, unknown> = {};
  for (const ground of ['black', 'white']) {
    await view.addStyleTag({ content: `html, body { background: ${ground} !important; }` });
    shots[ground] = { png: (await view.screenshot()).toString('base64'), box: { x: 0, y: 0, width, height } };
  }
  await view.close();
  return page.evaluate((shots) => (window.noacgBridge as unknown as Bridge).psdCompare(shots), shots) as Promise<Comparison>;
}

const state = (made: Converted) => Object.fromEntries(made.layers.map((l) => [[...l.path, l.name].join('/'), l.state]));

// A strap, a badge with a hole, a mark cut out of two shapes, a painted mask and texts.
const PLATE = box(80, 380, 520, 110), RING = box(630, 380, 110, 110), HOLE = box(655, 405, 60, 60);
const MARK = [{ at: box(770, 380, 80, 110), does: 'combine' as const }, { at: box(790, 400, 40, 70), does: 'subtract' as const }, { at: box(810, 420, 90, 40), does: 'combine' as const }, { at: box(830, 430, 50, 20), does: 'subtract' as const }];
const markInk = (fill: string): Ink[] => MARK.map((o) => ({ d: outlineOf(o.at), fill, out: o.does === 'subtract' }));
const NAME: Ink = { text: 'Anna Virtanen', x: 110, y: 430, size: 38, fill: '#ffffff' };
const ROLE: Ink[] = [{ text: 'Marine biologist', x: 110, y: 456, size: 18, fill: '#c9d8ee' }, { text: 'Aalto', x: 110, y: 477.6, size: 18, fill: '#c9d8ee' }];

/** The strap as a file. `finished` changes what Photoshop is said to have drawn: the known faults. */
async function strap(page: Page, { change = (l: Layer[]) => l, over = [], name = NAME }: { change?: (layers: Layer[]) => Layer[]; over?: Ink[]; name?: Ink } = {}): Promise<Uint8Array> {
  const plate: Ink = { d: outlineOf(PLATE), fill: '#0b1f3a' };
  const ring: Ink = { d: outlineOf(RING) + outlineOf(HOLE), rule: 'evenodd', fill: '#ffb400' };
  const picture: Ink = { d: outlineOf(box(80, 80, 200, 200)), fill: '#7aa5c9' };
  // The mask lets the left half through whole and the right half at 40 %.
  const mask = { width: 200, height: 200, data: new Uint8ClampedArray(200 * 200 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i >> 2) % 200 < 100 ? 255 : 102)) };
  const own = await paint(page, [picture]);
  const markOwn = await paint(page, [{ d: outlineOf(box(760, 370, 150, 130)), fill: '#000000', out: true }, ...markInk('#d6336c')]);
  const layers: Layer[] = [
    { name: 'Photo', ...own, mask: { left: 80, top: 80, right: 280, bottom: 280, defaultColor: 0, imageData: mask } },
    { name: 'Board', opened: true, children: [
      shape('Panel', '#0b1f3a', [{ at: PLATE, does: 'combine' }], await paint(page, [plate])),
      shape('Badge', '#ffb400', [{ at: RING, does: 'combine' }, { at: HOLE }], await paint(page, [ring])),
      shape('Mark', '#d6336c', MARK, markOwn),
    ] },
    { name: 'Text', opened: true, children: [
      text('Name', 'Anna Virtanen', { x: 110, y: 430, size: 38, fill: '#ffffff' }, await paint(page, [NAME])),
      text('Role', 'Marine biologist\nAalto', { x: 110, y: 456, size: 18, fill: '#c9d8ee' }, await paint(page, ROLE)),
      text('Sponsor', 'Hidden words', { x: 110, y: 350, size: 24, fill: '#ffffff' }, await paint(page, [{ text: 'Hidden words', x: 110, y: 350, size: 24 }]), { hidden: true }),
    ] },
  ];
  const finished = await paint(page, [
    { d: outlineOf(box(80, 80, 100, 200)), fill: '#7aa5c9' }, { d: outlineOf(box(180, 80, 100, 200)), fill: '#7aa5c9', alpha: 0.4 },
    plate, ring,
    ...markSolid(), name, ...ROLE, ...over,
  ], { whole: true });
  return psd(change(layers), finished);
}
/** The mark as plain areas: drawn over the rest, a cut would go through that too. */
const markSolid = (): Ink[] => ['M770 380H850V490H770Z M790 400V470H830V400Z', 'M810 420H900V460H810Z M830 430V450H880V430Z']
  .map((d, i) => ({ d: i ? d : 'M770 380H850V420H830V400H790V470H830V460H850V490H770Z', fill: '#d6336c', rule: 'evenodd' as const }));

test('layers come through in order, editable where they can be, and the graphic looks like the finished picture', async ({ page }) => {
  await toBridge(page);
  const made = await convert(page, await strap(page));
  expect(made.refused).toBeUndefined();
  expect(state(made)).toEqual({ Photo: 'picture', 'Board/Panel': 'editable', 'Board/Badge': 'editable', 'Board/Mark': 'editable', 'Text/Name': 'editable', 'Text/Role': 'editable', 'Text/Sponsor': 'editable' });
  expect(made.layers.flatMap((l) => l.notes)).toEqual([]);
  expect(made.typefaces).toEqual([expect.objectContaining({ name: 'Inter-Bold', carried: true })]);
  const drawn = await page.evaluate((svg) => {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
    return {
      ids: [...doc.querySelectorAll('g[id], text[id], image[id], path[id], rect[id]')].map((e) => e.id),
      role: [...doc.querySelectorAll('#Role tspan')].map((e) => e.textContent),
      hidden: doc.querySelector('#Sponsor')?.getAttribute('display'),
      // CasparCG's older browser draws none of these, or not so.
      newer: /<filter|mix-blend|style=|<foreignObject/.test(svg),
    };
  }, made.svg);
  expect(drawn).toEqual({ ids: ['Photo', 'Board', 'Panel', 'Badge', 'Mark', 'Text', 'Name', 'Role', 'Sponsor'], role: ['Marine biologist', 'Aalto'], hidden: 'none', newer: false });
  const seen = await compare(page, made);
  expect(seen).toMatchObject({ result: 'agrees', layers: [], unchecked: ['Text / Sponsor'], standIn: [], notes: [] });
  expect(seen.share).toBeLessThan(0.002);
  // On air the panel follows its texts, as in every imported drawing.
  expect((await compare(page, made, true)).layers.map((l) => l.name)).toContain('Board / Panel');
  // The fields of the graphic: every text that shows, and not the hidden one.
  const fields = await page.evaluate(async (svg) => ((await (window.noacgBridge as unknown as Bridge).scaffold({ svg, fileName: 'a.svg' })) as { template: { fields: Array<{ title?: string; value?: string }> } }).template.fields.map((f) => f.value), made.svg);
  expect(fields).toContain('Anna Virtanen');
  expect(fields.join()).not.toContain('Hidden words');
});

const WRONG: Record<string, Parameters<typeof strap>[1]> = {
  'a mark the converter does not have': { over: [{ d: outlineOf(box(700, 100, 110, 70)), fill: '#e03131' }] },
  'a small mark it does not have': { change: (l) => [...l, { name: 'Bug', left: 0, top: 0, right: 0, bottom: 0 }], over: [{ d: outlineOf(box(640, 390, 90, 90)), fill: '#1971c2' }] },
  'a colour laid over a layer': { over: [{ d: outlineOf(box(80, 380, 25, 110)), fill: '#2b8a3e' }, { d: outlineOf(box(480, 380, 120, 110)), fill: '#5c7cfa' }] },
  'a text in another place': { name: { text: 'Anna Virtanen', x: 210, y: 430, size: 38, fill: '#ffffff' } },
  'a text a little higher': { name: { text: 'Anna Virtanen', x: 110, y: 412, size: 38, fill: '#ffffff' } },
  'another text': { name: { text: 'Mikko Laine', x: 110, y: 430, size: 38, fill: '#ffffff' } },
};
test('no result that is known to be wrong is said to look right', async ({ page }) => {
  test.slow();
  await toBridge(page);
  for (const [what, how] of Object.entries(WRONG)) {
    const made = await convert(page, await strap(page, how));
    const seen = await compare(page, made);
    expect.soft(seen.result, `${what}: ${JSON.stringify(seen)}`).toBe('differs');
  }
});

/** The graphic on air with other values: the colour at each place, as `r,g,b`. */
async function onAir(page: Page, { svg, width, height }: Converted, values: Record<string, string>, places: Array<[number, number]>, ground = '#000'): Promise<string[]> {
  const html = await page.evaluate(async (svg) => {
    const bridge = window.noacgBridge as unknown as Bridge;
    const { template } = (await bridge.scaffold({ svg, fileName: 'artwork.svg' })) as { template: { css: string } };
    return bridge.compose({ ...template, css: `${template.css}\n.imported-design { left: 0; top: 0; right: auto; bottom: auto; transform: none; }\n` }, 'onair') as Promise<string>;
  }, svg);
  const view = await page.context().newPage();
  await view.setViewportSize({ width, height });
  await view.goto('/bridge');
  await view.setContent(html);
  await view.addStyleTag({ content: `html, body { background: ${ground} !important; }` });
  await view.evaluate(() => document.fonts.ready);
  await view.waitForTimeout(2_000); // the entrance
  await view.evaluate((data) => (window as unknown as { update: (data: string) => void }).update(data), JSON.stringify(values));
  await view.waitForTimeout(1_200);
  const png = (await view.screenshot()).toString('base64');
  await view.close();
  return page.evaluate(async ([png, places]) => {
    const pen = document.createElement('canvas').getContext('2d')!;
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    Object.assign(pen.canvas, { width: bitmap.width, height: bitmap.height });
    pen.drawImage(bitmap, 0, 0);
    return places.map(([x, y]) => [...pen.getImageData(x, y, 1, 1).data.slice(0, 3)].join());
  }, [png, places] as const);
}

// A lined plate with a photo at its end and a tint over all of it, a picture in letters, one cut to a
// ring and one cut to another picture.
const LINED: Ink = { d: outlineOf(PLATE), fill: '#0b1f3a' };
const LINE = { color: '#ffb400', width: 8 };
const cutTo = (within: Ink, d: string, fill: string): Ink => ({ d, fill, within });
const LETTERS: Ink = { text: 'GOAL', x: 600, y: 200, size: 110, fill: '#ffffff' };
const BALL: Ink = { d: 'M200 90A70 70 0 1 0 201 90Z', fill: '#12b886' };
const CUT_RING: Ink = { d: outlineOf(RING) + outlineOf(HOLE), rule: 'evenodd', fill: '#7048e8' };
const END = outlineOf(box(500, 300, 200, 230)), STRIPE = outlineOf(box(560, 150, 400, 25)), HALF = outlineOf(box(620, 360, 60, 150)), TOP = outlineOf(box(100, 60, 200, 80));
async function clipped(page: Page, finished: 'right' | 'clip ignored' | 'line under' = 'right') {
  const own = (ink: Ink) => paint(page, [ink]);
  const over = (d: string, fill: string) => own({ d, fill });
  const inside = (base: Ink, d: string, fill: string): Ink => (finished === 'clip ignored' ? { d, fill } : cutTo(base, d, fill));
  const line: Ink = { ...LINED, fill: '#0000', line: LINE };
  const layers: Layer[] = [
    shape('Plate %41', '#0b1f3a', [{ at: PLATE, does: 'combine' }], await own({ ...LINED, line: LINE }), { vectorStroke: { strokeEnabled: true, fillEnabled: true, lineWidth: { value: 8, units: 'Pixels' }, lineAlignment: 'center', content: { type: 'color', color: { r: 255, g: 180, b: 0 } } } }),
    { name: 'Tint', vectorFill: { type: 'color', color: { r: 0, g: 96, b: 160 } }, clipping: true },
    { name: 'Photo', ...await over(END, '#e8590c'), clipping: true },
    text('Name', 'Anna Virtanen', { x: 110, y: 430, size: 38, fill: '#ffffff' }, await own(NAME)),
    text('Big', 'GOAL', { x: 600, y: 200, size: 110, fill: '#ffffff' }, await own(LETTERS)),
    { name: 'In letters', ...await over(STRIPE, '#f03e3e'), clipping: true },
    { name: 'Ball', ...await own(BALL) },
    { name: 'On the ball', ...await over(TOP, '#fab005'), clipping: true },
    shape('Ring', '#7048e8', [{ at: RING, does: 'combine' }, { at: HOLE }], await own(CUT_RING)),
    { name: 'On the ring', ...await over(HALF, '#22b8cf'), clipping: true },
  ];
  const drawn = await paint(page, [
    LINED, ...(finished === 'line under' ? [line] : []), inside(LINED, outlineOf(box(0, 0, 960, 540)), '#0060a0'), inside(LINED, END, '#e8590c'), ...(finished === 'line under' ? [] : [line]), NAME,
    LETTERS, inside(LETTERS, STRIPE, '#f03e3e'), BALL, inside(BALL, TOP, '#fab005'), CUT_RING, inside(CUT_RING, HALF, '#22b8cf'),
  ], { whole: true });
  return psd(layers, drawn);
}

test('a layer cut to the one under it is cut in the graphic, and follows a plate that grows', async ({ page }) => {
  test.slow();
  await toBridge(page);
  const made = await convert(page, await clipped(page));
  expect(made.refused).toBeUndefined();
  expect(made.layers.map((l) => `${l.name}: ${l.state}: ${l.notes.join('; ')}`)).toEqual([
    'Plate %41: editable: ', 'Tint: editable: ', 'Photo: picture: ', 'Name: editable: ', 'Big: editable: ', 'In letters: picture: it does not get wider with the layer it is cut to',
    'Ball: picture: ', 'On the ball: picture: ', 'Ring: editable: ', 'On the ring: picture: ',
  ]);
  // The tint lies over the whole plate, so nothing can be said of that.
  expect(await compare(page, made)).toMatchObject({ result: 'agrees', layers: [], unchecked: ['Plate %41'] });
  for (const how of ['clip ignored', 'line under'] as const) {
    const wrong = await compare(page, await convert(page, await clipped(page, how)));
    expect.soft(wrong, how).toMatchObject({ result: 'differs' });
  }
  // With a longer name the photo goes along with the plate's end, as wide as it was, and the tint and the
  // line round it reach that end. The stripe is cut to the new letters.
  const row = Array.from({ length: 96 }, (_, i): [number, number] => [i * 10, 400]);
  const stripe = Array.from({ length: 96 }, (_, i): [number, number] => [i * 10, 160]);
  const [short, long] = [await onAir(page, made, { f0: 'Anna Virtanen', f1: 'GOAL' }, [...row, ...stripe]), await onAir(page, made, { f0: 'Anna Virtanen-Koskinen Lindholm', f1: 'III' }, [...row, ...stripe])];
  const seen = (all: string[]) => ({
    photo: all.slice(0, 96).flatMap((c, i) => (c === '232,89,12' ? [i * 10] : [])), tint: all.slice(0, 96).filter((c) => c === '0,96,160').length,
    after: all.slice(0, 96).lastIndexOf('255,180,0') * 10, stripe: all.slice(96).filter((c) => c === '240,62,62').length,
  });
  expect(seen(short)).toEqual({ photo: Array.from({ length: 10 }, (_, i) => 500 + i * 10), tint: expect.any(Number), after: 600, stripe: expect.any(Number) });
  expect(seen(long).photo).toHaveLength(10);
  expect(seen(long).photo[0]).toBeGreaterThan(600);
  expect(seen(long).after).toBe(seen(long).photo[9] + 10);
  expect(seen(long).tint).toBeGreaterThan(seen(short).tint + 4);
  expect(seen(long).stripe).toBeGreaterThan(0);
  expect(seen(long).stripe).toBeLessThan(seen(short).stripe);
});

// Masks drawn and painted, on pictures, texts and groups. `ignored` is a file whose picture shows them whole.
async function masked(page: Page, ignored = false) {
  const spot = (x: number, y: number) => box(x, y, 160, 120);
  const corner = (x: number, y: number): Array<[number, number]> => [[x, y], [x + 160, y], [x, y + 120]];
  const other = (x: number, y: number): Array<[number, number]> => [[x + 160, y], [x + 160, y + 120], [x, y + 120]];
  const own = (d: Array<[number, number]>, fill: string) => paint(page, [{ d: outlineOf(d), fill }]);
  const drawn = (at: Array<[number, number]>, more: object = {}) => ({ ...shape('', '#000000', [{ at, does: 'combine' }], {}).vectorMask!, ...more });
  const none = { left: 0, top: 0, right: 0, bottom: 0, defaultColor: 0, fromVectorData: true };
  const grey = (x: number, y: number, value: number) => ({ left: x, top: y, right: x + 80, bottom: y + 120, imageData: { width: 80, height: 120, data: new Uint8ClampedArray(80 * 120 * 4).map((_, i) => (i % 4 === 3 ? 255 : value)) } });
  const title: Ink = { text: 'Night', x: 60, y: 480, size: 60, fill: '#ffffff' };
  const layers: Layer[] = [
    { name: 'Drawn', ...await own(spot(40, 40), '#e03131'), vectorMask: drawn(corner(40, 40)) },
    { name: 'Turned over', ...await own(spot(240, 40), '#2f9e44'), vectorMask: drawn(corner(240, 40), { invert: true }) },
    { name: 'Switched off', ...await own(spot(440, 40), '#1971c2'), vectorMask: drawn(corner(440, 40), { disable: true }) },
    { name: 'Thin', ...await own(spot(640, 40), '#f08c00'), vectorMask: drawn(corner(640, 40)), mask: { ...none, vectorMaskDensity: 0.4 } },
    { name: 'Both', ...await own(spot(40, 200), '#9c36b5'), vectorMask: drawn(corner(40, 200)), mask: { ...none }, realMask: { ...grey(40, 200, 255), defaultColor: 0 } },
    { name: 'Cut group', opened: true, vectorMask: drawn(corner(240, 200)), children: [shape('In a corner', '#0c8599', [{ at: spot(240, 200), does: 'combine' }], await own(spot(240, 200), '#0c8599'))] },
    { name: 'Holed group', opened: true, vectorMask: drawn(corner(440, 200), { invert: true }), children: [shape('Round it', '#e8590c', [{ at: spot(440, 200), does: 'combine' }], await own(spot(440, 200), '#e8590c'))] },
    { name: 'Painted group', opened: true, mask: { ...grey(640, 200, 102), defaultColor: 255 }, children: [shape('Half faint', '#66a80f', [{ at: spot(640, 200), does: 'combine' }], await own(spot(640, 200), '#66a80f'))] },
    text('Title', 'Night', { x: 60, y: 480, size: 60, fill: '#ffffff' }, await paint(page, [title]), { vectorMask: drawn(box(0, 460, 960, 80)) }),
  ];
  const ink = (all: Array<[number, number]>, part: Array<[number, number]>, fill: string): Ink => ({ d: outlineOf(ignored ? all : part), fill });
  const finished = await paint(page, [
    ink(spot(40, 40), corner(40, 40), '#e03131'), ink(spot(240, 40), other(240, 40), '#2f9e44'), { d: outlineOf(spot(440, 40)), fill: '#1971c2' },
    { d: outlineOf(corner(640, 40)), fill: '#f08c00' }, { d: outlineOf(other(640, 40)), fill: '#f08c00', alpha: ignored ? 1 : 0.6 },
    ignored ? ink(spot(40, 200), [], '#9c36b5') : { d: outlineOf(box(40, 200, 80, 120)), fill: '#9c36b5', within: { d: outlineOf(corner(40, 200)), fill: '#000000' } },
    ink(spot(240, 200), corner(240, 200), '#0c8599'), ink(spot(440, 200), other(440, 200), '#e8590c'),
    { d: outlineOf(box(720, 200, 80, 120)), fill: '#66a80f' }, { d: outlineOf(box(640, 200, 80, 120)), fill: '#66a80f', alpha: ignored ? 1 : 0.4 },
    ignored ? title : { d: outlineOf(box(0, 460, 960, 80)), fill: '#ffffff', within: title },
  ], { whole: true });
  return psd(layers, finished);
}

test('drawn and painted masks cut what they are on, and one that is ignored is seen', async ({ page }) => {
  await toBridge(page);
  const made = await convert(page, await masked(page));
  expect(made.refused).toBeUndefined();
  expect(Object.fromEntries(made.layers.map((l) => [l.name, `${l.state}: ${l.notes.join('; ')}`]))).toEqual({
    Drawn: 'picture: ', 'Turned over': 'picture: ', 'Switched off': 'picture: ', Thin: 'picture: ', Both: 'picture: ',
    'In a corner': 'editable: ', 'Round it': 'editable: ', 'Half faint': 'editable: ', Title: 'editable: a longer text is cut at its drawn mask',
  });
  expect(await compare(page, made)).toMatchObject({ result: 'agrees', layers: [], unchecked: [] });
  const wrong = await compare(page, await convert(page, await masked(page, true)));
  expect(wrong.result).toBe('differs');
  expect(wrong.layers.map((l) => l.name).sort()).toEqual(['Both', 'Cut group / In a corner', 'Drawn', 'Holed group / Round it', 'Painted group / Half faint', 'Thin', 'Title', 'Turned over']);
});

test('what cannot be cut is drawn whole and named, and what is cut to nothing is not drawn', async ({ page }) => {
  await toBridge(page);
  const at = (x: number, y: number, fill = '#ff0000') => paint(page, [{ d: outlineOf(box(x, y, 80, 80)), fill }]);
  const cut = { clipping: true };
  const plate = (name: string, x: number, more: Partial<Layer> = {}) => shape(name, '#0b1f3a', [{ at: box(x, 300, 300, 100), does: 'combine' }], {}, more);
  const words = text('Words', 'Hello', { x: 420, y: 360, size: 30, fill: '#ffffff' }, await paint(page, [{ text: 'Hello', x: 420, y: 360, size: 30 }]));
  const made = await convert(page, psd([
    { name: 'At the bottom', ...await at(10, 10), ...cut },
    { name: 'Hidden base', ...await at(100, 10), hidden: true }, { name: 'On hidden', ...await at(120, 10), ...cut },
    { name: 'Nothing' }, { name: 'On nothing', ...await at(200, 10), ...cut }, { name: 'Group on nothing', ...cut, children: [{ name: 'Deep', ...await at(220, 10) }] },
    { name: 'Folder', opened: true, children: [{ name: 'In folder', ...await at(300, 10) }] }, { name: 'On folder', ...await at(320, 10), ...cut },
    { name: 'Levels', adjustment: { type: 'invert' } }, { name: 'On levels', ...await at(400, 10), ...cut },
    { name: 'Not shaping', ...await at(500, 10), transparencyShapesLayer: false }, { name: 'On it', ...await at(520, 10), ...cut },
    { name: 'cut-1', ...await at(600, 10) }, { name: 'Beside it', ...await at(800, 10), ...cut }, { name: 'Partly', ...await at(640, 10, '#00ff00'), ...cut },
    plate('Plate', 400), shape('Stripe', '#ffb400', [{ at: box(380, 300, 400, 20), does: 'combine' }], {}, cut), shape('Slope', '#ff8800', [{ at: [[380, 400], [720, 400], [720, 330]], does: 'combine' }], {}, cut),
    { name: 'Across', ...await paint(page, [{ d: outlineOf(box(350, 380, 500, 40)), fill: '#00ffff' }]), ...cut }, words,
    plate('Faint', 40, { opacity: 0.8, fillOpacity: 0.5 }), { name: 'Whole on it', ...await at(50, 310), ...cut },
    plate('Apart', 40, { opacity: 0.8, fillOpacity: 0.5, blendClippendElements: false }), { name: 'Not faint on it', ...await at(50, 310), ...cut },
  ], await paint(page, [], { whole: true })));
  expect(made.refused).toBeUndefined();
  const wide = 'it does not get wider with the layer it is cut to';
  expect(Object.fromEntries(made.layers.map((l) => [l.name, `${l.state}: ${l.notes.join('; ')}`]))).toEqual({
    'At the bottom': 'picture: not cut to the layer under it', 'Hidden base': 'picture: ', 'On hidden': 'picture: ', Nothing: 'not kept: it is empty',
    'On nothing': 'not kept: it is cut to a layer that shows nothing', Deep: 'not kept: it is cut to a layer that shows nothing',
    'In folder': 'picture: ', 'On folder': 'picture: not cut to the layer under it', Levels: 'not kept: an adjustment layer: it changes the layers under it', 'On levels': 'picture: not cut to the layer under it',
    'Not shaping': 'picture: ', 'On it': 'picture: ', 'cut-1': 'picture: ', 'Beside it': 'not kept: nothing of it is inside the layer it is cut to', Partly: 'picture: ',
    Plate: 'editable: ', Stripe: 'editable: ', Slope: `editable: ${wide}`, Across: `picture: ${wide}`, Words: 'editable: ', Faint: 'editable: ', 'Whole on it': 'picture: ', Apart: 'editable: ', 'Not faint on it': 'picture: ',
  });
  const drawn = await page.evaluate((svg) => {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const seen = (id: string) => { const all: string[] = []; for (let e = doc.getElementById(id); e; e = e.parentElement) all.push(`${e.getAttribute('display') ?? ''}${e.getAttribute('opacity') ?? ''}`); return all.filter(Boolean); };
    return {
      hidden: seen('On hidden'), partly: ['x', 'width'].map((n) => doc.getElementById('Partly')!.getAttribute(n)), stripe: doc.getElementById('Stripe')!.getAttribute('d'),
      faint: [seen('Faint'), seen('Whole on it')], apart: [seen('Apart'), seen('Not faint on it')],
      // Each address leads to one thing, and none of them to a layer that only has such a name.
      lost: [...svg.matchAll(/(?:url\(|href=")#([^")]+)/g)].filter(([, id]) => doc.querySelectorAll(`[id="${id}"]`).length !== 1).length, cuts: [...doc.querySelectorAll('clipPath, mask')].filter((e) => !e.id.startsWith('cut--')).length,
    };
  }, made.svg);
  expect(drawn).toEqual({ hidden: ['none'], partly: ['640', '40'], stripe: 'M400 300L700 300L700 320L400 320Z', faint: [['0.402'], ['0.402']], apart: [['0.502', '0.8'], ['0.8']], lost: 0, cuts: 0 });
});

test('a photo cut to a curved shape is whole in it, and a base keeps its own see-through to itself', async ({ page }) => {
  await toBridge(page);
  // A leaf: two corners on one height, all of it above and below them.
  const LEAF = 'M100 200C100 80 400 80 400 200C400 320 100 320 100 200Z';
  const leaf: Layer = { ...shape('Leaf', '#0b1f3a', [], await paint(page, [{ d: LEAF, fill: '#0b1f3a' }])), vectorMask: { paths: [{ open: false, fillRule: 'even-odd', operation: 'combine', knots: [{ linked: false, points: [100, 320, 100, 200, 100, 80] }, { linked: false, points: [400, 80, 400, 200, 400, 320] }] }] as never } };
  const photo = outlineOf(box(80, 90, 340, 100)), sheet = outlineOf(box(90, 220, 330, 40)), spot = outlineOf(box(520, 100, 160, 160)), part = outlineOf(box(560, 60, 80, 260));
  const glass = outlineOf(box(740, 100, 160, 140)), pane = outlineOf(box(820, 60, 140, 260));
  const word: Ink = { text: 'NOW', x: 520, y: 460, size: 90, fill: '#ffffff' };
  const lower = box(0, 420, 960, 120), upper = outlineOf(box(0, 0, 960, 420)), stripe = outlineOf(box(500, 380, 300, 60));
  const made = await convert(page, psd([
    leaf, { name: 'Photo', ...await paint(page, [{ d: photo, fill: '#e8590c' }]), clipping: true }, shape('Sheet', '#12b886', [{ at: box(90, 220, 330, 40), does: 'combine' }], {}, { clipping: true }),
    { name: 'Faint', ...await paint(page, [{ d: spot, fill: '#1971c2' }]), fillOpacity: 0.2, blendClippendElements: false }, { name: 'Strong', ...await paint(page, [{ d: part, fill: '#f03e3e' }]), clipping: true },
    text('Word', 'NOW', { x: 520, y: 460, size: 90, fill: '#ffffff' }, await paint(page, [word]), { vectorMask: { ...shape('', '#000000', [{ at: lower, does: 'combine' }], {}).vectorMask!, invert: true } }), { name: 'In the word', ...await paint(page, [{ d: stripe, fill: '#fab005' }]), clipping: true },
    { name: 'Glass', ...await paint(page, [{ d: glass, fill: '#1971c2', alpha: 0.5 }]) }, { name: 'On glass', ...await paint(page, [{ d: pane, fill: '#e8590c' }]), clipping: true }, { name: 'Over that', ...await paint(page, [{ d: pane, fill: '#ffd43b' }]), clipping: true },
  ], await paint(page, [
    { d: LEAF, fill: '#0b1f3a' }, { d: photo, fill: '#e8590c', within: { d: LEAF } }, { d: sheet, fill: '#12b886', within: { d: LEAF } }, { d: spot, fill: '#1971c2', alpha: 0.2 }, { d: part, fill: '#f03e3e', within: { d: spot } },
    { d: upper, fill: '#ffffff', within: word }, { d: outlineOf(box(500, 380, 300, 40)), fill: '#fab005', within: word },
    { d: outlineOf(box(740, 100, 80, 140)), fill: '#1971c2', alpha: 0.5 }, { d: outlineOf(box(820, 100, 80, 140)), fill: '#ffd43b', alpha: 0.5 },
  ], { whole: true })));
  expect(made.layers.map((l) => `${l.name}: ${l.state}: ${l.notes.join('; ')}`)).toEqual([
    'Leaf: editable: ', 'Photo: picture: ', 'Sheet: editable: ', 'Faint: picture: ', 'Strong: picture: ', 'Word: editable: a longer text is cut at its drawn mask', 'In the word: picture: it does not get wider with the layer it is cut to',
    'Glass: picture: ', 'On glass: picture: ', 'Over that: picture: ',
  ]);
  expect(await compare(page, made)).toMatchObject({ result: 'agrees', layers: [], unchecked: [] });
});

test('more pictures and masks than a graphic takes are joined or named, not refused, and compared in time', async ({ page }) => {
  test.slow();
  await toBridge(page);
  const at = (i: number) => [40 + (i % 11) * 80, 60 + Math.floor(i / 11) * 90] as const;
  const [photos, ink]: [Layer[], Ink[]] = [[], []];
  for (let i = 0; i < 11; i++) {
    const [x, y] = at(i), round: Ink = { d: `M${x} ${y + 30}A30 30 0 1 0 ${x + 60} ${y + 30}A30 30 0 1 0 ${x} ${y + 30}Z`, fill: '#1971c2' }, half: Ink = { d: outlineOf(box(x, y, 60, 30)), fill: '#fab005' }, chin: Ink = { d: outlineOf(box(x + 20, y + 36, 16, 16)), fill: '#12b886' };
    photos.push({ name: `Round ${i}`, ...await paint(page, [round]) }, { name: `Face ${i}`, ...await paint(page, [half]), clipping: true }, { name: `Chin ${i}`, ...await paint(page, [chin]), clipping: true });
    ink.push(round, { ...half, on: true } as Ink, chin);
  }
  const people = await convert(page, psd(photos, await paint(page, ink, { whole: true })));
  expect(people.refused).toBeUndefined();
  expect(people.svg.match(/<image /g)!.length).toBeLessThanOrEqual(20);
  expect(people.layers.filter((l) => l.notes.some((n) => /^joined into/.test(n))).length).toBeGreaterThan(0);
  // Both squares of every one are there, also of those that became one picture.
  const seen = await compare(page, people);
  expect(seen).toMatchObject({ result: 'agrees', layers: [] });
  // One small square alone is 0.0005 of the picture.
  expect(seen.share).toBeLessThan(0.0004);

  const mask = { left: 0, top: 0, right: 40, bottom: 40, defaultColor: 0, imageData: { width: 40, height: 40, data: new Uint8ClampedArray(6400).fill(255) } };
  const bar = (i: number) => shape(`Bar ${i}`, '#ff0000', [{ at: box(...at(i), 60, 60), does: 'combine' }], {});
  const many = await convert(page, psd(Array.from({ length: 22 }, (_, i) => ({ name: `Group ${i}`, opened: true, mask, children: [bar(i), text(`Text ${i}`, 'Go', { x: at(i)[0], y: at(i)[1] + 30, size: 20, fill: '#ffffff' }, {})] })), await paint(page, [], { whole: true })));
  expect(many.refused).toBeUndefined();
  expect(many.layers.filter((l) => l.notes.join() === `without the painted mask of its group ("Group ${l.name.split(' ')[1]}"), because a graphic takes 20 pictures`)).toHaveLength(4);

  // Each layer in 28 groups that have a mask: the file is small and the work would not be.
  const deep = (i: number, n: number): Layer => (n ? { name: `G${n}`, opened: true, vectorMask: shape('', '#000000', [{ at: box(0, 0, 960, 540), does: 'combine' }], {}).vectorMask, children: [deep(i, n - 1)] } : bar(i % 60));
  const nested = await convert(page, psd(Array.from({ length: 150 }, (_, i) => deep(i, 28)), await paint(page, [], { whole: true })));
  expect(nested.refused).toBeUndefined();
  expect(nested.svg.match(/<clipPath /g)).toHaveLength(60);
  expect(nested.layers[149].notes).toContain('without the drawn mask of its group ("G28")');
  const from = Date.now();
  await compare(page, nested);
  expect(Date.now() - from).toBeLessThan(20_000);
});

const pixels = (value: number) => ({ value, units: 'Pixels' as const });
const colour = (hex: string) => ({ r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) });
const EVEN = { name: 'Linear', curve: [{ x: 0, y: 0 }, { x: 255, y: 255 }] };
const castShadow = (size: number, distance: number, angle: number, opacity: number, more: object = {}) => ({ enabled: true, blendMode: 'multiply' as const, color: colour('#000000'), opacity, angle, size: pixels(size), distance: pixels(distance), choke: pixels(0), contour: EVEN, useGlobalLight: false, layerConceals: true, ...more });
const edgeLine = (width: number, color: string, position: 'inside' | 'center' | 'outside', more: object = {}) => ({ enabled: true, position, fillType: 'color' as const, blendMode: 'normal' as const, opacity: 1, size: pixels(width), color: colour(color), ...more });
const colours = (from: string, to: string) => ({ name: 'Two', type: 'solid' as const, smoothness: 0, colorStops: [{ color: colour(from), location: 0, midpoint: 0.5 }, { color: colour(to), location: 1, midpoint: 0.5 }], opacityStops: [{ opacity: 1, location: 0, midpoint: 0.5 }, { opacity: 1, location: 1, midpoint: 0.5 }] });
const washOver = (from: string, to: string, angle: number, more: object = {}) => ({ enabled: true, blendMode: 'normal', opacity: 1, align: true, scale: 1, reverse: false, type: 'linear' as const, offset: { x: 0, y: 0 }, angle, gradient: colours(from, to), ...more });

const WRONG_EFFECTS = ['the plate has no shadow', 'its shadow falls up', 'its shadow is softer', 'the plate has no line', 'its line is inside', 'its line is red', 'its colours run back', 'its colours run down', 'the letters have no line', 'a drawn line is on the edge', 'a faint colour is whole', 'a shadow shows through', 'the picture has no shadow', 'the picture has no line', 'the group has no shadow'] as const;
/** A plate, letters, a picture and a group with effects. `wrong` is what Photoshop is said to have drawn. */
async function effects(page: Page, wrong?: (typeof WRONG_EFFECTS)[number]) {
  const is = (what: typeof wrong) => wrong === what;
  const plate: Ink = { d: outlineOf(PLATE), fill: '#888888' };
  const big: Ink = { text: 'GOAL', x: 600, y: 200, size: 110 };
  const ball: Ink = { d: 'M200 90A70 70 0 1 0 201 90Z', fill: '#12b886' }, dot: Ink = { d: outlineOf(box(420, 90, 100, 100)), fill: '#ffd43b' };
  const lamp: Ink = { d: outlineOf(box(740, 250, 110, 70)) }, bars: Ink[] = [box(320, 20, 130, 25), box(320, 55, 90, 25)].map((b) => ({ d: outlineOf(b), fill: '#ae3ec9' }));
  const [framed, lined, faint, half] = [100, 260, 420, 580].map((x): Ink => ({ d: outlineOf(box(x, 260, 100, 70)), fill: '#495057' }));
  const line = (side: 'inside' | 'outside') => ({ vectorStroke: { strokeEnabled: true, fillEnabled: true, lineWidth: pixels(10), lineAlignment: side, content: { type: 'color' as const, color: colour('#fd7e14') } } });
  const block = (name: string, x: number, more: Partial<Layer>) => shape(name, '#495057', [{ at: box(x, 260, 100, 70), does: 'combine' }], {}, more);
  const shadow = (of: Ink, by: number, dx: number, dy: number, alpha: number): Ink => ({ ...of, fill: '#000000', soft: { by, dx, dy, alpha } });
  const layers: Layer[] = [
    shape('Plate', '#888888', [{ at: PLATE, does: 'combine' }], await paint(page, [plate]), { effects: { dropShadow: [castShadow(20, 14, 90, 0.8)], gradientOverlay: [washOver('#1864ab', '#c2255c', 0)], stroke: [edgeLine(6, '#ffffff', 'outside')] } }),
    text('Name', 'Anna Virtanen', { x: 110, y: 430, size: 38, fill: '#ffffff' }, await paint(page, [NAME]), { effects: { dropShadow: [castShadow(4, 3, 90, 0.6)] } }),
    text('Big', 'GOAL', { x: 600, y: 200, size: 110, fill: '#ffffff' }, await paint(page, [big]), { fillOpacity: 0, effects: { stroke: [edgeLine(5, '#fab005', 'outside')] } }),
    { name: 'Ball', ...await paint(page, [ball]), effects: { dropShadow: [castShadow(20, 20, 180, 0.7)], solidFill: [{ enabled: true, blendMode: 'normal', opacity: 1, color: colour('#1971c2') }], stroke: [edgeLine(6, '#e03131', 'outside')] } },
    shape('Dot', '#ffd43b', [{ at: box(420, 90, 100, 100), does: 'combine' }], await paint(page, [dot]), { effects: { stroke: [edgeLine(8, '#2b8a3e', 'inside')] } }),
    { ...shape('Lamp', '#ffffff', [{ at: box(740, 250, 110, 70), does: 'combine' }], {}), vectorFill: { ...colours('#ffffff', '#0b7285'), style: 'radial', angle: 90, scale: 1 } as never },
    block('Framed', 100, line('outside')), block('Lined', 260, line('inside')),
    block('Faint', 420, { fillOpacity: 0.3, blendInteriorElements: true, effects: { solidFill: [{ enabled: true, blendMode: 'normal', opacity: 1, color: colour('#e64980') }] } }),
    block('Half', 580, { fillOpacity: 0.5, effects: { dropShadow: [castShadow(0, 20, 180, 1, { color: colour('#74c0fc'), blendMode: 'normal' })] } }),
    { name: 'Bars', opened: true, effects: { dropShadow: [castShadow(8, 12, 90, 0.9)] }, children: [shape('One', '#ae3ec9', [{ at: box(320, 20, 130, 25), does: 'combine' }], {}), shape('Two', '#ae3ec9', [{ at: box(320, 55, 90, 25), does: 'combine' }], {})] },
  ];
  const stops: Array<[number, string]> = is('its colours run back') ? [[0, '#c2255c'], [1, '#1864ab']] : [[0, '#1864ab'], [1, '#c2255c']];
  const finished = await paint(page, [
    ...(is('the plate has no shadow') ? [] : [shadow(plate, is('its shadow is softer') ? 30 : 9, 0, is('its shadow falls up') ? -14 : 14, 0.8)]),
    ...(is('the plate has no line') || is('its line is inside') ? [] : [{ ...plate, fill: is('its line is red') ? '#ff0000' : '#ffffff', edge: 6 }]),
    { ...plate, wash: is('its colours run down') ? { from: [340, 380], to: [340, 490], stops } : { from: [80, 435], to: [600, 435], stops } },
    ...(is('its line is inside') ? [{ d: outlineOf(PLATE), fill: '#ffffff', edge: 6, within: plate } as Ink] : []),
    shadow(NAME, 1.8, 0, 3, 0.6), NAME,
    ...(is('the letters have no line') ? [] : [{ ...big, fill: '#fab005', edge: 5, without: big }]),
    ...(is('the picture has no shadow') ? [] : [shadow(ball, 9, 20, 0, 0.7)]), ...(is('the picture has no line') ? [] : [{ ...ball, fill: '#e03131', edge: 6 }]), { ...ball, fill: '#1971c2' },
    dot, { d: outlineOf(box(420, 90, 100, 100)), fill: '#2b8a3e', edge: 8, within: dot },
    { ...lamp, wash: { from: [795, 285], to: [795, 250], round: true, stops: [[0, '#ffffff'], [1, '#0b7285']] } },
    ...(is('a drawn line is on the edge') ? [framed, { ...framed, fill: '#fd7e14', edge: 5 }, lined, { ...lined, fill: '#fd7e14', edge: 5 }] : [{ ...framed, fill: '#0000', line: { color: '#fd7e14', width: 20 } }, framed, lined, { ...lined, fill: '#fd7e14', edge: 10, within: lined }]),
    { ...faint, fill: '#e64980', alpha: is('a faint colour is whole') ? 1 : 0.3 } as Ink,
    { ...half, fill: '#74c0fc', soft: { by: 0, alpha: 1, dx: 20, dy: 0 } }, ...(is('a shadow shows through') ? [] : [{ ...half, out: true } as Ink]), { ...half, alpha: 0.5 } as Ink,
    ...(is('the group has no shadow') ? [] : bars.map((b) => shadow(b, 3.6, 0, 12, 0.9))), ...bars,
  ], { whole: true });
  return psd(layers, finished);
}

test('shadows, lines, colours and gradients are drawn as in Photoshop, and a wrong one is seen', async ({ page }) => {
  test.slow();
  await toBridge(page);
  const made = await convert(page, await effects(page));
  expect(made.refused).toBeUndefined();
  expect(made.layers.map((l) => `${l.name}: ${l.state}: ${l.notes.join('; ')}`)).toEqual(['Plate: editable: ', 'Name: editable: ', 'Big: editable: ', 'Ball: picture: ', 'Dot: editable: ', 'Lamp: editable: ', 'Framed: editable: ', 'Lined: editable: ', 'Faint: editable: ', 'Half: editable: ', 'One: editable: ', 'Two: editable: ']);
  expect(await compare(page, made)).toMatchObject({ result: 'agrees', layers: [] });
  for (const wrong of WRONG_EFFECTS) {
    const seen = await compare(page, await convert(page, await effects(page, wrong)));
    expect.soft(seen.result, `${wrong}: ${JSON.stringify(seen)}`).toBe('differs');
  }
  // A longer name: the colours run to the plate's new end, the line stands beside that and the shadow under
  // it. The line round the letters is that of the new letters.
  const rows = [384, 500, 160].flatMap((y) => Array.from({ length: 480 }, (_, i): [number, number] => [i * 2, y]));
  const on = async (f0: string, f1: string) => {
    const all = (await onAir(page, made, { f0, f1 }, rows, '#c0c0c0')).map((c) => c.split(',').map(Number));
    const end = all.slice(0, 480).findLastIndex((c) => c.join() === '255,255,255');
    return { end: end * 2, last: all[end - 5], first: all[45], under: all.slice(480, 960).findLastIndex((c) => c[0] < 130) * 2, round: all.slice(960).filter((c) => c.join() === '250,176,5').length };
  };
  const [short, long] = [await on('Anna Virtanen', 'GOAL'), await on('Anna Virtanen-Koskinen Lindholm', 'III')];
  const near = (c: number[], to: number[]) => expect(Math.max(...c.map((v, i) => Math.abs(v - to[i]))), `${c} is not ${to}`).toBeLessThan(12);
  expect(short.end).toBe(604);
  expect(long.end).toBeGreaterThan(680);
  for (const one of [short, long]) { near(one.first, [24, 100, 171]); near(one.last, [194, 37, 92]); expect(Math.abs(one.under - one.end)).toBeLessThan(12); }
  expect(long.round).toBeGreaterThan(5);
  expect(long.round).toBeLessThan(short.round);
});

const FADING = ['the logo under fading colours is missing', 'what is cut to them is whole', 'a layer cut to a plate has no line', 'a line runs through its shape', 'the light comes from the other side', 'a hollow shape has no shadow inside', 'a faint line is whole', 'the line of a faint Tag shows the paint under it', 'the line of a faint Tab shows the paint under it'] as const;
/** Colours that fade out, a line on a layer that is cut, one round two outlines, and the light of the file. */
async function fading(page: Page, wrong?: (typeof FADING)[number]) {
  const is = (what: string) => wrong === what;
  const out = (color: string) => ({ ...colours(color, color), opacityStops: [{ opacity: 1, location: 0, midpoint: 0.5 }, { opacity: 0, location: 1, midpoint: 0.5 }] });
  const fade = (name: string, at: ReturnType<typeof box>, color: string, own: object): Layer => ({ ...shape(name, color, [{ at, does: 'combine' }], own), vectorFill: { ...out(color), style: 'linear', angle: 0, scale: 1 } as never });
  const [scrim, strip, tail, lit] = [box(0, 0, 960, 200), box(80, 250, 300, 80), box(740, 270, 40, 90), box(650, 400, 80, 60)];
  const bubble = [box(700, 250, 150, 70), tail].map((b): Ink => ({ d: outlineOf(b), fill: '#495057' }));
  const run = (at: typeof scrim, color: string): Ink => ({ d: outlineOf(at), wash: { from: at[0], to: at[1], stops: [[0, color], [1, `${color}00`]] } });
  const logo: Ink = { d: outlineOf(box(600, 60, 70, 45)), fill: '#e03131' }, green: Ink = { d: outlineOf(strip), fill: '#2b8a3e' };
  const plate: Ink = { d: outlineOf(PLATE), fill: '#0b1f3a' }, square: Ink = { d: outlineOf(lit), fill: '#12b886' };
  const hollow: Ink = { d: outlineOf(box(430, 240, 180, 110)), fill: '#0000', line: { color: '#f76707', width: 10 } };
  const edged: Ink = { d: outlineOf(box(790, 400, 100, 70)), fill: '#ffd43b', line: { color: '#e64980', width: 16 } };
  // A faint shape with a line and a layer cut to it that is not faint, alone and with a shadow.
  const tags = [{ name: 'Tag', at: box(884, 230, 56, 120), dot: box(900, 260, 24, 60), more: {} }, { name: 'Tab', at: box(20, 230, 40, 120), dot: box(32, 260, 16, 60), more: { effects: { dropShadow: [castShadow(0, 10, 180, 1, { color: colour('#74c0fc'), blendMode: 'normal' })] } } }]
    .map((t) => ({ ...t, ink: { d: outlineOf(t.at), fill: '#ffd43b', line: { color: '#e64980', width: 16 } } as Ink, spot: { d: outlineOf(t.dot), fill: '#2b8a3e' } as Ink }));
  const faint = { by: 0, alpha: 0.5, dx: 0, dy: 0 };
  const layers: Layer[] = [
    { name: 'Logo', ...await paint(page, [logo]) }, fade('Scrim', scrim, '#1864ab', {}),
    fade('Strip', strip, '#c2255c', await paint(page, [run(strip, '#c2255c')])), { name: 'Photo', ...await paint(page, [green]), clipping: true },
    shape('Plate', '#0b1f3a', [{ at: PLATE, does: 'combine' }], {}), shape('Frame', '#1864ab', [{ at: PLATE, does: 'combine' }], {}, { clipping: true, effects: { stroke: [edgeLine(4, '#ffffff', 'inside')] } }),
    shape('Bubble', '#495057', [{ at: box(700, 250, 150, 70), does: 'combine' }, { at: tail, does: 'combine' }], {}, { effects: { stroke: [edgeLine(14, '#fab005', 'outside')] } }),
    shape('Lit', '#12b886', [{ at: lit, does: 'combine' }], {}, { effects: { dropShadow: [castShadow(0, 20, 90, 1, { useGlobalLight: true })] } }),
    shape('Hollow', '#ffffff', [{ at: box(430, 240, 180, 110), does: 'combine' }], {}, { vectorStroke: { strokeEnabled: true, fillEnabled: false, lineWidth: pixels(10), lineAlignment: 'center', content: { type: 'color', color: colour('#f76707') } }, effects: { dropShadow: [castShadow(0, 40, 180, 1)] } }),
    shape('Edged', '#ffd43b', [{ at: box(790, 400, 100, 70), does: 'combine' }], {}, { fillOpacity: 0.5, vectorStroke: { strokeEnabled: true, fillEnabled: true, lineWidth: pixels(16), lineAlignment: 'center', content: { type: 'color', color: colour('#e64980') } }, effects: { dropShadow: [castShadow(0, 20, 180, 1, { color: colour('#74c0fc'), blendMode: 'normal' })] } }),
    ...(await Promise.all(tags.map(async ({ name, at, more, spot }): Promise<Layer[]> => [
      shape(name, '#ffd43b', [{ at, does: 'combine' }], {}, { fillOpacity: 0.5, blendClippendElements: false, vectorStroke: { strokeEnabled: true, fillEnabled: true, lineWidth: pixels(16), lineAlignment: 'center', content: { type: 'color', color: colour('#e64980') } }, ...more }),
      { name: `${name} dot`, ...await paint(page, [spot]), clipping: true },
    ]))).flat(),
  ];
  const finished = await paint(page, [
    { d: outlineOf(box(0, 500, 960, 40)), fill: '#ffffff' }, ...(is('the logo under fading colours is missing') ? [] : [logo]), run(scrim, '#1864ab'),
    is('what is cut to them is whole') ? green : { d: outlineOf(strip), fill: '#2b8a3e', within: run(strip, '#000000') },
    { ...plate, fill: '#1864ab' }, ...(is('a layer cut to a plate has no line') ? [] : [{ ...plate, fill: '#ffffff', edge: 4, within: plate } as Ink]),
    ...bubble.map((b) => ({ ...b, fill: '#fab005', edge: 14 })), ...bubble, ...(is('a line runs through its shape') ? [{ ...bubble[1], fill: '#fab005', edge: 14, within: bubble[0] } as Ink] : []),
    { ...square, fill: '#000000', soft: { by: 0, alpha: 1, dx: is('the light comes from the other side') ? -20 : 20, dy: 0 } }, square,
    { ...hollow, line: { color: '#000000', width: 10 }, soft: { by: 0, alpha: 1, dx: 40, dy: 0 } }, ...(is('a hollow shape has no shadow inside') ? [{ ...hollow, fill: '#000000', out: true, line: undefined } as Ink] : []), hollow,
    { ...edged, fill: '#74c0fc', line: { color: '#74c0fc', width: 16 }, soft: { by: 0, alpha: 1, dx: 20, dy: 0 } }, { ...edged, out: true }, { ...edged, soft: { by: 0, alpha: 0.5, dx: 0, dy: 0 } }, ...(is('a faint line is whole') ? [{ ...edged, fill: '#0000' }] : []),
    ...tags.flatMap(({ name, ink, spot }): Ink[] => [
      ...(name === 'Tab' ? [{ ...ink, fill: '#74c0fc', line: { color: '#74c0fc', width: 16 }, soft: { by: 0, alpha: 1, dx: 10, dy: 0 } } as Ink, { ...ink, out: true } as Ink] : []),
      ...(is(`the line of a faint ${name} shows the paint under it`) ? [{ ...ink, line: undefined, soft: faint } as Ink, { ...ink, fill: '#0000', soft: faint } as Ink] : [{ ...ink, soft: faint }]), spot,
    ]),
  ], { whole: true });
  return psd([shape('Ground', '#ffffff', [{ at: box(0, 500, 960, 40), does: 'combine' }], {}), ...layers], finished, { imageResources: { globalAngle: 180 } });
}

test('colours that fade out hide only what they cover, and a line stays on the edge of its own layer', async ({ page }) => {
  await toBridge(page);
  const made = await convert(page, await fading(page));
  expect(made.refused).toBeUndefined();
  expect(made.layers.map((l) => `${l.name}: ${l.state}: ${l.notes.join('; ')}`)).toEqual(['Ground: editable: ', 'Logo: picture: ', 'Scrim: editable: ', 'Strip: picture: a picture, because its colours fade out', 'Photo: picture: ', 'Plate: editable: ', 'Frame: editable: ', 'Bubble: editable: ', 'Lit: editable: ', 'Hollow: editable: ', 'Edged: editable: ', 'Tag: editable: ', 'Tag dot: picture: ', 'Tab: editable: ', 'Tab dot: picture: ']);
  expect(await compare(page, made)).toMatchObject({ result: 'agrees', layers: [] });
  for (const wrong of FADING) {
    const seen = await compare(page, await convert(page, await fading(page, wrong)));
    expect.soft(seen.result, `${wrong}: ${JSON.stringify(seen)}`).toBe('differs');
  }
  // A plate with a layer that has a line cut to it still grows with a longer name, also when that layer is larger.
  const row = Array.from({ length: 96 }, (_, i): [number, number] => [i * 10, 395]);
  for (const [at, note] of [[PLATE, 'it does not get wider with the layer it is cut to'], [box(60, 370, 560, 130), 'without its drop shadow, stroke']] as const) {
    const plated = await convert(page, psd([
      shape('Plate', '#0b1f3a', [{ at: PLATE, does: 'combine' }], {}),
      shape('Frame', '#1864ab', [{ at: [...at], does: 'combine' }], {}, { clipping: true, effects: { dropShadow: [castShadow(8, 4, 90, 0.5)], stroke: [edgeLine(4, '#ffffff', 'inside')] } }),
      text('Name', 'Anna Virtanen', { x: 110, y: 430, size: 38, fill: '#ffffff' }, await paint(page, [NAME])),
    ], null));
    expect(plated.layers[1]).toMatchObject({ state: 'editable', notes: [note] });
    const end = async (name: string) => (await onAir(page, plated, { f0: name }, row, '#c0c0c0')).findLastIndex((c) => ['11,31,58', '24,100,171'].includes(c)) * 10;
    expect(await end('Anna Virtanen')).toBeLessThan(600);
    expect(await end('Anna Virtanen-Koskinen Lindholm')).toBeGreaterThan(680);
  }
});

test('an effect that cannot be drawn is named, one that is off is not, and broken numbers draw nothing', async ({ page }) => {
  await toBridge(page);
  const red = await paint(page, [{ d: outlineOf(box(100, 100, 80, 80)), fill: '#ff0000' }]);
  const word = await paint(page, [{ text: 'Go', x: 300, y: 300, size: 40 }]);
  const on = (name: string, effects: object, more: Partial<Layer> = {}): Layer => shape(name, '#ff0000', [{ at: box(100, 100, 80, 80), does: 'combine' }], red, { effects: effects as never, ...more });
  const dark = castShadow(8, 4, 90, 0.5), over = washOver('#ff0000', '#0000ff', 90);
  const many = (n: number) => ({ ...over, gradient: { ...over.gradient, colorStops: Array.from({ length: n }, (_, i) => ({ color: colour('#336699'), location: i / n, midpoint: 0.5 })) } });
  const cast = (more: object) => ({ dropShadow: [{ ...dark, ...more }] });
  const layers: Layer[] = [
    on('Spread', cast({ choke: pixels(20) })), on('Red and multiplied', cast({ color: colour('#ff0000') })), on('Huge', cast({ size: pixels(9000) })), on('Far', cast({ distance: pixels(1e9) })),
    on('Bent', cast({ contour: { name: 'Cone', curve: [{ x: 0, y: 0 }, { x: 128, y: 255 }, { x: 255, y: 0 }] } })),
    on('Two, one odd', { dropShadow: [dark, { ...dark, blendMode: 'screen' }] }), on('Bevel', { bevel: { enabled: true, size: pixels(3) }, solidFill: [{ enabled: true, blendMode: 'normal', opacity: 1, color: colour('#00ff00') }] }),
    on('Star', { gradientOverlay: [{ ...over, type: 'diamond' }] }), on('Many stops', { gradientOverlay: [many(5000)] }), on('Beside itself', { gradientOverlay: [{ ...over, align: false }] }), on('Mixed stops', { gradientOverlay: [{ ...many(9), gradient: { ...over.gradient, colorStops: [...over.gradient.colorStops].reverse() } }] }),
    on('Striped line', { stroke: [{ ...edgeLine(4, '#ffffff', 'outside'), fillType: 'gradient', gradient: over.gradient }] }), on('Thick', { stroke: [edgeLine(5000, '#ffffff', 'outside')] }),
    on('One off', { dropShadow: [{ ...dark, enabled: false }], stroke: [edgeLine(4, '#ffffff', 'outside')] }), on('All off', { disabled: true, ...cast({}) }),
    { name: 'Falls far', ...red, effects: { dropShadow: [{ ...dark, distance: pixels(3000) }] } }, { name: 'Many lines', ...red, effects: { stroke: Array.from({ length: 5000 }, () => edgeLine(200, '#ffffff', 'outside')) } },
    { name: 'Too much to paint', left: 0, top: 0, right: 960, bottom: 540, imageData: { width: 960, height: 540, data: new Uint8ClampedArray(960 * 540 * 4).fill(255) }, effects: { stroke: Array.from({ length: 10 }, () => edgeLine(250, '#ffffff', 'outside')), dropShadow: Array.from({ length: 10 }, () => ({ ...dark, distance: pixels(900) })) } },
    { ...on('Fades', cast({})), vectorFill: { ...over.gradient, opacityStops: [{ opacity: 1, location: 0, midpoint: 0.5 }, { opacity: 0, location: 1, midpoint: 0.5 }], style: 'linear', angle: 0, scale: 1 } as never },
    { ...on('Fades with a line', { stroke: [edgeLine(4, '#ffffff', 'outside')] }), vectorFill: { ...over.gradient, opacityStops: [{ opacity: 1, location: 0, midpoint: 0.5 }, { opacity: 0, location: 1, midpoint: 0.5 }], style: 'linear', angle: 0, scale: 1 } as never },
    on('Ten and more', { stroke: Array.from({ length: 5000 }, () => edgeLine(4, '#ffffff', 'outside')) }),
    shape('Bubble', '#ff0000', [{ at: box(100, 100, 80, 80), does: 'combine' }, { at: box(120, 160, 20, 60), does: 'combine' }], red, { effects: { stroke: [edgeLine(4, '#ffffff', 'inside')] } }),
    on('No colour', { solidFill: [{ enabled: true, blendMode: 'normal', opacity: 1, color: { fr: NaN, fg: 0, fb: 0 } }] }), on('Hidden by its mask', cast({}), { vectorMaskAsGlobalMask: true }),
    on('Printed', { solidFill: [{ enabled: true, blendMode: 'normal', opacity: 1, color: { c: 0, m: 255, y: 255, k: 0 } }] }),
    on('cut-1', cast({})), on('url(#cut-2)"><script>', cast({})),
    text('Inside letters', 'Go', { x: 300, y: 300, size: 40, fill: '#ffffff' }, word, { effects: { stroke: [edgeLine(2, '#ff0000', 'inside')] } }),
    text('Stand-in', 'Go', { x: 300, y: 300, size: 40, fill: '#ffffff', font: 'GothamNarrow-Bold' }, word, { effects: { dropShadow: [dark] } }),
    { name: 'Base', ...red, effects: { dropShadow: [dark] } }, { name: 'On it', ...red, clipping: true },
    { name: 'Group', opened: true, effects: { dropShadow: [dark], stroke: [edgeLine(4, '#ffffff', 'outside')] }, children: [on('In it', {})] },
  ];
  const made = await convert(page, psd(layers, await paint(page, [], { whole: true })));
  expect(made.refused).toBeUndefined();
  expect(Object.fromEntries(made.layers.map((l) => [l.name, l.notes.join('; ')]))).toEqual({
    Spread: 'without its drop shadow', 'Red and multiplied': 'without its drop shadow', Huge: 'without its drop shadow', Far: 'without its drop shadow', Bent: 'without its drop shadow', 'Two, one odd': 'without its drop shadow', Bevel: 'without its bevel',
    Star: 'without its gradient overlay', 'Many stops': 'without its gradient overlay', 'Beside itself': 'without its gradient overlay', 'Mixed stops': '', 'Striped line': 'without its stroke', Thick: 'without its stroke',
    'Too much to paint': 'without its drop shadow, stroke', Fades: 'a picture, because its colours fade out', 'Fades with a line': '',
    'Falls far': 'without its drop shadow', 'Many lines': 'without its stroke', 'Ten and more': 'without its stroke', Bubble: 'without its stroke', 'No colour': 'without its colour overlay', 'Hidden by its mask': 'without its drop shadow', Printed: 'the colours of its effects are close, not exact',
    'One off': '', 'All off': '', 'cut-1': '', 'url(#cut-2)"><script>': '', 'Inside letters': 'without its stroke', 'Stand-in': expect.stringContaining('stand-in'),
    Base: 'without its drop shadow', 'On it': '', 'In it': 'without the stroke of its group ("Group")',
  });
  expect(made.svg).not.toMatch(/NaN|Infinity|undefined|<script/);
  const drawn = await page.evaluate((svg) => {
    const all = new DOMParser().parseFromString(svg, 'image/svg+xml'), ids = [...all.querySelectorAll('[id]')].map((e) => e.id);
    return { broken: !!all.querySelector('parsererror'), twice: ids.length - new Set(ids).size, lost: [...svg.matchAll(/="url\(#([^)]*)\)"/g)].filter((m) => !ids.includes(m[1])).length, shadows: all.querySelectorAll('feGaussianBlur').length };
  }, made.svg);
  expect(drawn).toEqual({ broken: false, twice: 0, lost: 0, shadows: 5 });

  // Each live shadow costs work on air, so there is an end to them.
  const crowd = await convert(page, psd(Array.from({ length: 30 }, (_, i) => on(`Tile ${i}`, cast({}))), null));
  expect(crowd.layers.filter((l) => l.notes.includes('without its drop shadow'))).toHaveLength(6);
});

test('a missing typeface hides no other fault, and a layer that is not kept is missed', async ({ page }) => {
  await toBridge(page);
  const strap = (fill: string): Ink => ({ d: outlineOf(box(80, 380, 520, 110)), fill });
  const name: Ink = { text: 'Anna Virtanen', x: 110, y: 460, size: 64, fill: '#ffffff' };
  const words = async (size = 64) => text('Name', 'Anna Virtanen', { x: 110, y: 460, size, fill: '#ffffff', font: 'GothamNarrow-Bold' }, await paint(page, [name]));
  const plate = shape('Plate', '#0b1f3a', [{ at: box(80, 380, 520, 110), does: 'combine' }], await paint(page, [strap('#0b1f3a')]));
  const judged = async (layers: Layer[], ink: Ink[]) => compare(page, await convert(page, psd(layers, await paint(page, ink, { whole: true }))));
  expect(await judged([plate, await words()], [strap('#0b1f3a'), name])).toMatchObject({ result: 'agrees', standIn: ['Name'] });
  // The plate has another colour in Photoshop, also where the file says the letters are huge.
  for (const size of [64, 900]) {
    const seen = await judged([plate, await words(size)], [strap('#ff8800'), name]);
    expect.soft(seen, `letters of ${size}`).toMatchObject({ result: 'differs' });
    expect.soft(seen.layers.map((l) => l.name), `letters of ${size}`).toContain('Plate');
  }
  // A small mark with a gradient, of which the file holds no pixels.
  const mark = { ...shape('Mark', '#ffffff', [{ at: box(800, 60, 50, 50), does: 'combine' }], {}), vectorFill: { type: 'solid', colorStops: [], opacityStops: [] } as never };
  const without = await judged([plate, mark], [strap('#0b1f3a'), { d: outlineOf(box(800, 60, 50, 50)), fill: '#ffb400' }]);
  expect(without).toMatchObject({ result: 'differs', layers: [{ name: 'Mark' }] });
  // The same mark as a colour that a painted mask cuts out: under a hundredth of the picture.
  const colour = (name: string, mask: object, fill = '#ffb400'): Layer => ({ ...shape(name, fill, [], {}), vectorMask: undefined, mask });
  const spot = await paint(page, [{ d: outlineOf(box(800, 60, 50, 50)), fill: '#ffffff' }]);
  const wide = await paint(page, [{ d: outlineOf(box(0, 0, 960, 540)), fill: '#000000' }, { d: outlineOf(box(800, 60, 50, 50)), fill: '#ffffff' }]);
  for (const masked of [colour('Masked', { ...spot, defaultColor: 0 }), colour('Masked', { ...wide, defaultColor: 0 }), { ...colour('Masked', { ...spot, defaultColor: 0 }), blendMode: 'screen' as const }]) {
    expect(await judged([plate, masked], [strap('#0b1f3a'), { d: outlineOf(box(800, 60, 50, 50)), fill: '#ffb400' }])).toMatchObject({ result: 'differs', layers: [{ name: 'Masked' }] });
  }
  // Under a text in a stand-in nothing can be said of it.
  const under = colour('Under', { ...(await paint(page, [{ d: outlineOf(box(150, 425, 40, 25)), fill: '#ffffff' }])), defaultColor: 0 }, '#0b1f3a');
  expect((await judged([plate, under, await words()], [strap('#0b1f3a'), name])).unchecked).toContain('Under');
  // The empty mask that Photoshop gives a new colour hides nothing.
  const ground = await convert(page, psd([colour('Ground', { left: 0, top: 0, right: 0, bottom: 0, defaultColor: 255 }), plate], await paint(page, [{ d: outlineOf(box(0, 0, 960, 540)), fill: '#ffb400' }, strap('#0b1f3a')], { whole: true })));
  expect(ground.layers[0]).toMatchObject({ name: 'Ground', state: 'editable' });
  expect(await compare(page, ground)).toMatchObject({ result: 'agrees' });
});

test('many pictures become few, each as it was, and a file that Photoshop writes another way reads the same', async ({ page }) => {
  test.slow();
  await toBridge(page);
  const tiles: Ink[] = Array.from({ length: 45 }, (_, i) => ({ d: outlineOf(box(40 + (i % 15) * 58, 60 + Math.floor(i / 15) * 90, 50, 70)), fill: `#${((i * 5023 + 0x334455) & 0xffffff).toString(16).padStart(6, '0')}` }));
  const layers: Layer[] = [];
  for (const [i, ink] of tiles.entries()) layers.push({ name: `Tile ${i}`, ...await paint(page, [ink]) });
  const finished = await paint(page, tiles, { whole: true });
  const many = await convert(page, psd(layers, finished));
  expect(many.svg.match(/<image /g)).toHaveLength(20);
  // Each of the others names a layer that is in the drawing.
  const joined = many.layers.flatMap((l) => l.notes.map((n) => /^joined into "(.*)"$/.exec(n)?.[1]));
  expect(joined).toHaveLength(25);
  for (const name of joined) expect(many.svg).toContain(`id="${name}"`);
  const seen = await compare(page, many);
  expect(seen).toMatchObject({ result: 'agrees', layers: [] });
  expect(seen.share).toBeLessThan(0.001);

  // Two that belong together are not joined with the others, nor with each other.
  const pair = await convert(page, psd([...layers, { name: 'Base', ...await paint(page, [tiles[0]]) }, { name: 'Cut', ...await paint(page, [tiles[0]]), clipping: true }], finished));
  expect(pair.svg.match(/<image /g)).toHaveLength(20);
  for (const name of ['Base', 'Cut']) expect(pair.layers.find((l) => l.name === name)).toMatchObject({ state: 'picture', notes: [] });

  const few = layers.slice(0, 3), some = await paint(page, tiles.slice(0, 3), { whole: true });
  const deep = (from: { width: number; height: number; data: ArrayLike<number> }) => ({ width: from.width, height: from.height, data: Uint16Array.from(from.data, (v) => v * 257) });
  const cases: Array<[string, Uint8Array]> = [
    ['16 bit', psd(few.map((l) => ({ ...l, imageData: deep(l.imageData!) })), null, { bitsPerChannel: 16, imageData: deep(some.imageData) })],
    ['print colours', psd(few, some, { colorMode: 4 })],
    ['PSB', writePsdUint8Array({ ...PSD_SIZE, children: few, imageData: some.imageData }, { psb: true })],
  ];
  for (const [what, file] of cases) {
    const made = await convert(page, file);
    expect.soft(made.refused, what).toBeUndefined();
    expect.soft(await compare(page, made), what).toMatchObject({ result: 'agrees', layers: [] });
  }
  const grey = tiles.slice(0, 3).map((ink, i) => ({ ...ink, fill: ['#303030', '#808080', '#d0d0d0'][i] }));
  const greys: Layer[] = [];
  for (const ink of grey) greys.push({ name: 'Grey', ...await paint(page, [ink]) });
  expect(await compare(page, await convert(page, psd(greys, await paint(page, grey, { whole: true }), { colorMode: 1 })))).toMatchObject({ result: 'agrees' });
});

test('what the converter cannot do is named, and nothing is left out in silence', async ({ page }) => {
  await toBridge(page);
  const red = await paint(page, [{ d: outlineOf(box(100, 100, 80, 80)), fill: '#ff0000' }]);
  const word = await paint(page, [{ text: 'Go', x: 300, y: 300, size: 40 }]);
  const at = { x: 300, y: 300, size: 40, fill: '#ffffff' };
  const made = await convert(page, psd([
    { name: 'Shadowed', ...red, effects: { dropShadow: [{ enabled: true, size: { value: 4, units: 'Pixels' }, angle: 90, distance: { value: 4, units: 'Pixels' }, color: { r: 0, g: 0, b: 0 }, blendMode: 'normal', opacity: 0.5 }] } },
    { name: 'Multiplied', ...red, blendMode: 'multiply' },
    { name: 'Clipped', ...red, clipping: true },
    { name: 'Tint', vectorFill: { type: 'color', color: { r: 255, g: 0, b: 0 } }, clipping: true },
    { name: 'Wash', vectorFill: { type: 'color', color: { r: 255, g: 0, b: 0 } }, blendMode: 'soft light' },
    { name: 'By light', ...red, blendingRanges: { compositeGrayBlendSource: [0, 0, 255, 255], compositeGraphBlendDestinationRange: [40, 60, 255, 255], ranges: [] } },
    { name: 'Lit', blendingRanges: { compositeGrayBlendSource: [0, 0, 255, 255], compositeGraphBlendDestinationRange: [40, 60, 255, 255], ranges: [] }, children: [{ name: 'In a group', ...red }] },
    { name: 'Soft mask', ...red, mask: { ...red, defaultColor: 0, userMaskFeather: 4 } },
    { name: 'Empty' },
    { name: 'Levels', adjustment: { type: 'invert' } },
    { ...shape('Fill without pixels', '#00ff00', [{ at: box(1, 1, 5, 5), does: 'combine' }], {}), vectorFill: { type: 'solid', colorStops: [], opacityStops: [] } as never },
    shape('Crossed', '#00ff00', [{ at: box(100, 100, 50, 50), does: 'combine' }, { at: box(120, 120, 50, 50), does: 'intersect' }], red),
    text('Turned', 'Go', at, word),
    text('Two looks', 'Go', at, word),
    text('Missing face', 'Go', { ...at, font: 'GothamNarrow-Bold' }, word),
  ].map((l) => (l.name === 'Turned' ? { ...l, text: { ...l.text!, transform: [0, 1, -1, 0, 300, 300] } } : l.name === 'Two looks' ? { ...l, text: { ...l.text!, styleRuns: [{ length: 1, style: { fontSize: 40 } }, { length: 1, style: { fontSize: 20 } }] } } : l)), await paint(page, [], { whole: true })));
  expect(made.refused).toBeUndefined();
  expect(Object.fromEntries(made.layers.map((l) => [l.name, `${l.state}: ${l.notes.join('; ')}`]))).toEqual({
    Shadowed: 'picture: ',
    Multiplied: 'picture: blended as "normal", not "multiply"',
    Clipped: 'picture: ',
    Tint: 'editable: ',
    Wash: 'not kept: a colour blended as "soft light", which cannot be drawn yet',
    'By light': 'picture: without its "Blend If", which hides parts of it by how light they are',
    'In a group': 'picture: without the "Blend If" of its group ("Lit")',
    'Soft mask': 'picture: the edge of its mask is not softened',
    Empty: 'not kept: it is empty',
    Levels: 'not kept: an adjustment layer: it changes the layers under it',
    'Fill without pixels': 'not kept: it is filled with a gradient, and the file holds no pixels of it',
    Crossed: 'picture: a picture, because its outlines cut each other',
    Turned: 'picture: a picture, because the text is turned',
    'Two looks': 'picture: a picture, because the text has several styles',
    'Missing face': 'editable: drawn in a stand-in for GothamNarrow-Bold, which NoaCG does not carry',
  });
  expect(made.typefaces).toContainEqual(expect.objectContaining({ name: 'GothamNarrow-Bold', carried: false }));
});

test('what a file says in an uncommon way is drawn as Photoshop draws it, or named', async ({ page }) => {
  await toBridge(page);
  const red = await paint(page, [{ d: outlineOf(box(700, 20, 100, 50)), fill: '#ff0000' }]);
  const bar = (name: string, x: number, y: number, more: Partial<Layer> = {}) => ({ ...shape(name, '#ff0000', [{ at: box(x, y, 60, 40), does: 'combine' }], {}), ...more });
  const word = (name: string, said: string, y: number, more: Partial<Layer> = {}, style: object = {}) => text(name, said, { x: 50, y, size: 40, fill: '#ffffff' }, {}, more, style);
  const runs = (l: Layer, ...of: Array<[number, object]>): Layer => ({ ...l, text: { ...l.text!, styleRuns: of.map(([length, style]) => ({ length, style })) } });
  const spaced = (l: Layer): Layer => ({ ...l, text: { ...l.text!, paragraphStyle: { justification: 'left', spaceAfter: 10 } } });
  const grey = (left: number, value: (x: number) => number[]) => ({ left, top: 400, right: left + 100, bottom: 450, imageData: { width: 100, height: 50, data: new Uint8ClampedArray(100 * 50 * 4).map((_, i) => value((i >> 2) % 100)[i % 4]) } });
  const high = await paint(page, [{ text: 'High', x: 400, y: 100, size: 40 }]);
  const layers: Layer[] = [
    { name: 'Ground', vectorFill: { type: 'color', color: { r: 0, g: 0, b: 120 } } },
    { name: 'Haze', ...grey(100, (x) => [255, 255, 255, x + 1]) },
    { name: 'Half', ...grey(300, () => [255, 255, 255, 255]), vectorMask: { paths: [] },
      mask: { ...grey(300, () => [255, 255, 255, 255]), defaultColor: 0, fromVectorData: true, userMaskDensity: 0.5 }, realMask: { ...grey(300, () => [0, 0, 0, 255]), defaultColor: 0 } },
    bar('Hsb', 700, 20, { vectorFill: { type: 'color', color: { h: 1 / 3, s: 1, b: 1 } } }),
    bar('Lab', 800, 20, { vectorFill: { type: 'color', color: { l: 54.3, a: 80.8, b: 69.9 } } }),
    bar('Dashed', 700, 100, { vectorStroke: { strokeEnabled: true, fillEnabled: true, lineWidth: { value: 3, units: 'Points' }, resolution: 300, lineAlignment: 'center', lineDashSet: [{ value: 4, units: 'None' }, { value: 2, units: 'None' }], opacity: 0.3, content: { type: 'color', color: { r: 0, g: 255, b: 0 } } } }),
    bar('cut-1', 700, 200),
    shape('Ring', '#ff0000', MARK, {}),
    { name: 'Badge', opened: true, blendMode: 'multiply', clipping: true, effects: { dropShadow: [{ enabled: true, size: { value: 4, units: 'Pixels' }, angle: 90, distance: { value: 4, units: 'Pixels' }, color: { r: 0, g: 0, b: 0 }, blendMode: 'normal', opacity: 0.5 }] }, children: [bar('In badge', 850, 300)] },
    runs(word('Raised', '10m2', 60, red), [3, {}], [1, { fontBaseline: 1 }]),
    runs(word('Uneven', 'One\nTwo\nThree', 120), [4, { autoLeading: false, leading: 40 }], [9, { autoLeading: false, leading: 90 }]),
    spaced(word('Apart', 'One\nTwo', 440)),
    word('Spaced', 'HOME   2     AWAY', 380),
    { ...word('High', 'High', 0, { ...high, top: high.top - 88, bottom: high.bottom - 88 }), text: { ...word('High', 'High', 0).text!, transform: [1, 0, 0, 1, 400, -20], shapeType: 'box', boxBounds: [0, 0, 400, 60] } },
  ];
  const made = await convert(page, psd(layers, await paint(page, [], { whole: true })));
  expect(made.refused).toBeUndefined();
  const lines = Object.fromEntries(made.layers.map((l) => [l.name, `${l.state}: ${l.notes.join('; ')}`]));
  expect(lines).toMatchObject({
    Ground: 'editable: ', Haze: 'picture: ', Half: 'picture: ', Hsb: 'editable: ', Lab: 'editable: its colour is close, not exact', Dashed: 'editable: ', Spaced: 'editable: ', Uneven: 'editable: ',
    'In badge': 'editable: without the drop shadow of its group ("Badge"); its group is blended as "normal", not "multiply" ("Badge")',
    Raised: 'picture: a picture, because the text has several styles',
  });
  const drawn = await page.evaluate(async (svg) => {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const of = (id: string, ...names: string[]) => names.map((n) => doc.getElementById(id)?.getAttribute(n));
    const pixel = async (id: string) => {
      const bitmap = await createImageBitmap(await (await fetch(doc.getElementById(id)!.getAttribute('href')!)).blob());
      const pen = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height }).getContext('2d')!;
      pen.drawImage(bitmap, 0, 0);
      return pen.getImageData(bitmap.width >> 1, 10, 1, 1).data[3];
    };
    return {
      ground: of('Ground', 'd', 'fill'), haze: of('Haze', 'x', 'width'), half: await pixel('Half'), hsb: of('Hsb', 'fill'), lab: of('Lab', 'fill')[0]!.match(/\d+/g)!.map(Number),
      line: of('Dashed', 'stroke-width', 'stroke-opacity', 'stroke-dasharray'), masks: [...doc.querySelectorAll('mask')].map((m) => m.id).sort(), masked: of('Ring', 'mask'),
      apart: [...doc.querySelectorAll('#Apart tspan')].map((t) => t.getAttribute('y')), uneven: [...doc.querySelectorAll('#Uneven tspan')].map((t) => t.getAttribute('y')), space: of('Spaced', 'xml:space'), high: Number(of('High', 'y')[0]),
    };
  }, made.svg);
  expect(drawn).toMatchObject({
    ground: ['M0 0L960 0L960 540L0 540Z', 'rgb(0,0,120)'], haze: ['100', '100'], half: expect.any(Number), hsb: ['rgb(0,255,0)'],
    line: ['12.5', '0.3', '50 25'], masks: ['cut--1', 'cut--2'], masked: ['url(#cut--1)'], apart: ['440', '498'], uneven: ['120', '210', '300'], space: ['preserve'],
  });
  expect(Math.abs(drawn.half - 128)).toBeLessThan(4);
  // Pure red, as Photoshop says it in Lab.
  expect(drawn.lab.every((v, i) => Math.abs(v - [255, 0, 0][i]) <= 8), String(drawn.lab)).toBe(true);
  // The upper part of its letters is above the picture; the line they stand on is where it was.
  expect(Math.abs(drawn.high - 12)).toBeLessThan(1);
  // The spaces reach the graphic.
  expect(await page.evaluate(async (svg) => ((await (window.noacgBridge as unknown as Bridge).scaffold({ svg, fileName: 'a.svg' })) as { template: { fields: Array<{ value?: string }> } }).template.fields.map((f) => f.value), made.svg)).toContain('HOME   2     AWAY');
});

test('a 32-bit file is as light as on a screen, and a see-through group hides nothing', async ({ page }) => {
  await toBridge(page);
  const all = PSD_SIZE.width * PSD_SIZE.height * 4;
  const light = { ...PSD_SIZE, data: new Float32Array(all).fill(0.214).map((v, i) => (i % 4 === 3 ? 1 : v)) };
  const made = await convert(page, psd([{ name: 'Grey', left: 0, top: 0, right: PSD_SIZE.width, bottom: PSD_SIZE.height, imageData: light }], null, { bitsPerChannel: 32, imageData: light }));
  const value = await page.evaluate(async (svg) => {
    const href = new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('image')!.getAttribute('href')!;
    const pen = document.createElement('canvas').getContext('2d')!;
    pen.drawImage(await createImageBitmap(await (await fetch(href)).blob()), 0, 0);
    return pen.getImageData(5, 5, 1, 1).data[0];
  }, made.svg);
  expect(Math.abs(value - 128)).toBeLessThan(3);

  const dark = await paint(page, [{ d: outlineOf(box(0, 0, 960, 540)), fill: '#000000' }]);
  const lid = await convert(page, psd([
    shape('Bar', '#ffffff', [{ at: box(100, 100, 60, 60), does: 'combine' }], {}),
    { name: 'Shade', opacity: 0.3, opened: true, children: [{ name: 'Dark', ...dark }] },
  ], await paint(page, [{ d: outlineOf(box(0, 0, 960, 540)), fill: '#000000', alpha: 0.3 }], { whole: true })));
  const seen = await compare(page, lid);
  expect(seen).toMatchObject({ result: 'differs', unchecked: [] });
  expect(seen.layers.map((l) => l.name)).toContain('Bar');
});

test('an artboard is drawn alone, and a file with several asks which one', async ({ page }) => {
  await toBridge(page);
  const board = async (name: string, left: number, fill: string): Promise<Layer> => ({ name, artboard: { rect: { left, top: 0, right: left + 400, bottom: 200 }, backgroundType: 3 }, children: [shape('Panel', fill, [{ at: box(left + 20, 20, 300, 100), does: 'combine' }], await paint(page, [{ d: outlineOf(box(left + 20, 20, 300, 100)), fill }]))] });
  const inks: Ink[] = [{ d: outlineOf(box(20, 20, 300, 100)), fill: '#aa0000' }, { d: outlineOf(box(520, 20, 300, 100)), fill: '#0000aa' }];
  const file = psd([await board('Strap', 0, '#aa0000'), await board('Bug', 500, '#0000aa')], await paint(page, inks, { whole: true }));
  expect((await convert(page, file)).refused).toBe('This Photoshop file has several artboards. Say which one: "Strap", "Bug".');
  expect((await convert(page, file, 'Clock')).refused).toBe('There is no artboard "Clock". This file has: "Strap", "Bug".');
  const made = await convert(page, file, 'Bug');
  expect(made).toMatchObject({ width: 400, height: 200, artboard: 'Bug' });
  expect(made.layers.map((l) => l.name)).toEqual(['Panel']);
  expect(made.svg).toContain('M20 20L320 20L320 120L20 120');
  expect(await compare(page, made)).toMatchObject({ result: 'agrees' });

  // An artboard has a ground of its own, and layers can stand beside it.
  const white = await board('Card', 0, '#aa0000');
  const logo = await paint(page, [{ d: outlineOf(box(350, 150, 100, 100)), fill: '#00aa00' }]);
  const card = await convert(page, psd([{ ...white, artboard: { ...white.artboard!, backgroundType: 1 } }, { name: 'Logo on top', ...logo }], await paint(page, [{ d: outlineOf(box(0, 0, 400, 200)), fill: '#ffffff' }, inks[0]], { whole: true })));
  expect(card.layers.map((l) => `${l.name}: ${l.state}: ${l.notes.join()}`).sort()).toEqual(['Artboard background: editable: it covers the whole picture; delete it when the graphic goes over video', 'Logo on top: not kept: it stands outside the artboards', 'Panel: editable: ']);
  expect(await compare(page, card)).toMatchObject({ result: 'agrees' });
  expect([made, card]).toMatchObject([{ pictureOpaque: false }, { pictureOpaque: true }]);
  const gone = await convert(page, psd([{ ...white, hidden: true }], await paint(page, [], { whole: true })));
  expect(gone).toMatchObject({ pictureBytes: 0, layers: [{ name: 'Panel', state: 'editable' }] });
});

test('a list stays one name to a line on air, and a tight title stays tight', async ({ page }) => {
  await toBridge(page);
  const names = ['Anna Koskinen', 'Johan Berg', 'Leena Aalto', 'Maya Lindholm', 'Elias Niemi', 'Sara Holm'];
  const list: Ink[] = names.map((text, i) => ({ text, x: 500, y: 100 + i * 60, size: 30, fill: '#ffffff' }));
  const title: Ink[] = ['MATCH', 'NIGHT'].map((text, i) => ({ text, x: 80, y: 200 + i * 71, size: 90, fill: '#ffb400' }));
  const ground: Ink = { d: outlineOf(box(0, 0, 960, 540)), fill: '#0b1f3a' };
  const leading = (leading: number) => ({ autoLeading: false, leading });
  const made = await convert(page, psd([
    shape('Ground', '#0b1f3a', [{ at: box(0, 0, 960, 540), does: 'combine' }], await paint(page, [ground])),
    text('Title', 'MATCH\rNIGHT', { x: 80, y: 200, size: 90, fill: '#ffb400' }, await paint(page, title), {}, leading(71)),
    text('Names', names.join('\r'), { x: 500, y: 100, size: 30, fill: '#ffffff' }, await paint(page, list), {}, leading(60)),
  ], await paint(page, [ground, ...title, ...list], { whole: true })));
  expect(await compare(page, made, true)).toMatchObject({ result: 'agrees' });
  const values = await page.evaluate(async (svg) => {
    const { template } = (await (window.noacgBridge as unknown as Bridge).scaffold({ svg, fileName: 'a.svg' })) as { template: { fields: Array<{ value: string }> } };
    return template.fields.map((f) => f.value);
  }, made.svg);
  expect(values).toEqual(['MATCH\nNIGHT', names.join('\n')]);
  // Both stand where they were drawn, and the list keeps its first line where it is.
  const js = await page.evaluate(async (svg) => ((await (window.noacgBridge as unknown as Bridge).scaffold({ svg, fileName: 'a.svg' })) as { template: { js: string } }).template.js, made.svg);
  expect(js.slice(js.indexOf('NOACG_LAYOUT = '))).toMatch(/f0[^}]*nudge: 'file'[^]*f1[^}]*top[^}]*nudge: 'file'/);
});

test('names and words from the file stay names and words', async ({ page }) => {
  await toBridge(page);
  const red = await paint(page, [{ d: outlineOf(box(100, 100, 80, 80)), fill: '#ff0000' }]);
  const evil = '</text><script>window.hit = 1</script>\u0001 & "words"';
  const made = await convert(page, psd([
    { name: '"><script>window.hit = 1</script>', ...red }, { name: '../../x', ...red }, { name: '', ...red }, { name: 'n'.repeat(5000), ...red }, { name: 'Twice', ...red }, { name: 'Twice', ...red }, { name: 'Twice 2', ...red },
    text('Said', evil, { x: 100, y: 300, size: 20, fill: '#ffffff' }, red),
  ], await paint(page, [], { whole: true })));
  const read = await page.evaluate(async (svg) => {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const ids = [...doc.querySelectorAll('[id]')].map((e) => e.id);
    const { template } = (await (window.noacgBridge as unknown as Bridge).scaffold({ svg, fileName: 'a.svg' })) as { template: { html: string } };
    return { broken: !!doc.querySelector('parsererror'), scripts: doc.querySelectorAll('script').length, ids, said: doc.querySelector('text')?.textContent, ran: 'hit' in window, inGraphic: /<script>window\.hit/.test(template.html) };
  }, made.svg);
  expect(read).toMatchObject({ broken: false, scripts: 0, said: evil.replace('\u0001', ' '), ran: false, inGraphic: false });
  expect(new Set(read.ids).size).toBe(8);
  expect(read.ids).toEqual(expect.arrayContaining(['"><script>window.hit = 1</script>', '../../x', 'Layer', 'Twice', 'Twice 2']));
});

test('a file that is broken, hostile or too large is refused in plain words, and the next one still works', async ({ page }) => {
  test.slow();
  await toBridge(page);
  const good = await strap(page);
  const red = await paint(page, [{ d: outlineOf(box(100, 100, 80, 80)), fill: '#ff0000' }]);
  const finished = await paint(page, [], { whole: true });
  /** The good file with other bytes at one place. */
  const at = (where: number, ...bytes: number[]) => { const copy = good.slice(); copy.set(bytes, where); return copy; };
  const deep = (n: number): Layer => (n ? { name: `G${n}`, children: [deep(n - 1)] } : { name: 'In', ...red });
  /** Its layer section taken out, as Photoshop writes a file with a background alone. */
  const flat = (file: Uint8Array) => {
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    let from = 26;
    for (let i = 0; i < 2; i++) from += 4 + view.getUint32(from);
    return new Uint8Array(Buffer.concat([file.subarray(0, from), new Uint8Array(4), file.subarray(from + 4 + view.getUint32(from))]));
  };
  /** One layer that says it is `side` pixels wide and high. The numbers are changed after it is written. */
  const claims = (bits: 'layer' | 'mask' | 'real mask', side: number) => {
    const small = { left: 21, top: 22, right: 23, bottom: 24, defaultColor: 0, imageData: { width: 2, height: 2, data: new Uint8ClampedArray(16) } };
    const file = psd([{ name: 'Huge', left: 11, top: 12, right: 13, bottom: 14, imageData: { width: 2, height: 2, data: new Uint8ClampedArray(16) }, ...(bits === 'layer' ? {} : bits === 'mask' ? { mask: small } : { mask: { ...small, left: 31, right: 33, fromVectorData: true }, realMask: small }) }], finished);
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    const from = bits === 'layer' ? [12, 11, 14, 13] : [22, 21, 24, 23];
    for (let i = 0; i + 16 <= file.byteLength; i++) {
      if (!from.every((v, n) => view.getInt32(i + n * 4) === v)) continue;
      view.setInt32(i + 8, side); view.setInt32(i + 12, side);
      return file;
    }
    throw new Error('the box is not in the file');
  };
  const cases: Array<[string, Uint8Array, RegExp]> = [
    ['not a Photoshop file', new TextEncoder().encode('GIF89a and then nothing that helps'), /^This is not a Photoshop file/],
    ['empty', new Uint8Array(0), /^This is not a Photoshop file/],
    ['a third version', at(4, 0, 3), /^This is not a Photoshop file/],
    ['cut at 10 %', good.slice(0, good.length / 10), /is broken or was not saved to its end/],
    ['cut at half', good.slice(0, good.length / 2), /is broken or was not saved to its end/],
    ['300,000 on a side', at(14, 0, 4, 0x93, 0xe0, 0, 4, 0x93, 0xe0), /300000 x 300000 pixels; the limit is 8192|is broken/],
    ['9,000 on a side', at(14, 0, 0, 0x23, 0x28, 0, 0, 0x23, 0x28), /9000 x 9000 pixels; the limit is 8192/],
    ['no size', at(14, 0, 0, 0, 0), /its size makes no sense/],
    ['Lab', at(24, 0, 9), /is in Lab mode\. Change it to RGB/],
    ['duotone', at(24, 0, 8), /is in duotone mode/],
    ['multichannel', at(24, 0, 7), /is in multichannel mode/],
    ['a layer that claims 9,000 pixels a side', claims('layer', 9_000), /The layer "Huge" needs \d+ MB of memory when opened; the limit is 256 MB/],
    ['a layer that claims 100,000', claims('layer', 100_000), /The layer "Huge" needs \d+ MB|is broken/],
    ['a mask that claims it', claims('mask', 9_000), /The mask of the layer "Huge" needs \d+ MB/],
    ['a painted mask beside a drawn one that claims it', claims('real mask', 9_000), /The mask of the layer "Huge" needs \d+ MB/],
    ['301 layers', psd(Array.from({ length: 301 }, (_, i) => ({ name: `L${i}` })), finished), /has 301 layers; the limit is 300/],
    ['31 levels', psd([deep(31)], finished), /more than 30 deep/],
    ['no layers', flat(good), /holds one flat picture and no layers/],
  ];
  for (const [what, file, says] of cases) {
    const got = await convert(page, file);
    expect.soft(got.refused ?? 'it was read', what).toMatch(says);
  }
  // Packed data of 16 million values behind a layer that says it has four pixels: no more than those are opened.
  const packed = psd([{ name: 'Bomb', left: 11, top: 12, right: 4011, bottom: 4012, imageData: { width: 4000, height: 4000, data: new Uint16Array(4000 * 4000 * 4) } }], null, { bitsPerChannel: 16 });
  const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
  for (let i = 0; i + 16 <= packed.byteLength; i++) if ([12, 11, 4012, 4011].every((v, n) => view.getInt32(i + n * 4) === v)) { view.setInt32(i + 8, 14); view.setInt32(i + 12, 13); break; }
  const bomb = await convert(page, packed);
  expect(bomb.refused ?? bomb.layers.map((l) => `${l.state}: ${l.notes.join()}`).join()).toBe('not kept: it is empty');
  // Cut near its end only the finished picture is gone, and that is said.
  for (const share of [0.95, 0.999]) expect((await convert(page, good.slice(0, Math.floor(good.length * share)))).refused ?? 'read', String(share)).toMatch(/^read$|broken/);
  // A worker that takes too long is ended, and the next call has its own.
  expect((await ask(page, good, 'psdConvert', null, 1)).refused).toMatch(/takes too long to read/);
  expect((await convert(page, good)).refused).toBeUndefined();
  expect(await ask(page, good, 'psdStructure', PATIENCE)).toEqual({ ...PSD_SIZE, mode: 'RGB', bits: 8, layers: 7, artboards: [] });
});

test('a file saved without its finished picture is converted and said not to be compared', async ({ page }) => {
  await toBridge(page);
  const file = await strap(page);
  const { readPsd } = await import('ag-psd');
  const again = readPsd(file, { useImageData: true });
  again.imageResources = { ...again.imageResources, versionInfo: { hasRealMergedData: false, writerName: 'a', readerName: 'b', fileVersion: 1 } };
  const made = await convert(page, writePsdUint8Array(again));
  expect(made).toMatchObject({ pictureBytes: 0 });
  const seen = await compare(page, made);
  expect(seen.result).toBe('not compared');
  expect(seen.notes.join()).toMatch(/Maximize PSD and PSB File Compatibility/);
});
