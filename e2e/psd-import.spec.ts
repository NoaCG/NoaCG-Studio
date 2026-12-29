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
    Shadowed: 'picture: without its drop shadow',
    Multiplied: 'picture: blended as "normal", not "multiply"',
    Clipped: 'picture: not cut to the layer under it',
    Tint: 'not kept: a colour cut to the layer under it, which cannot be drawn yet',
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
    Ground: 'editable: ', Haze: 'picture: ', Half: 'picture: without its drawn mask', Hsb: 'editable: ', Lab: 'editable: its colour is close, not exact', Dashed: 'editable: ', Spaced: 'editable: ', Uneven: 'editable: ',
    'In badge': 'editable: without the drop shadow of its group ("Badge"); its group is blended as "normal", not "multiply" ("Badge"); its group is not cut to the layer under it ("Badge")',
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
      line: of('Dashed', 'stroke-width', 'stroke-opacity', 'stroke-dasharray'), masks: [...doc.querySelectorAll('mask')].map((m) => m.id), masked: of('Ring', 'mask'),
      apart: [...doc.querySelectorAll('#Apart tspan')].map((t) => t.getAttribute('y')), uneven: [...doc.querySelectorAll('#Uneven tspan')].map((t) => t.getAttribute('y')), space: of('Spaced', 'xml:space'), high: Number(of('High', 'y')[0]),
    };
  }, made.svg);
  expect(drawn).toMatchObject({
    ground: ['M0 0L960 0L960 540L0 540Z', 'rgb(0,0,120)'], haze: ['100', '100'], half: expect.any(Number), hsb: ['rgb(0,255,0)'],
    line: ['12.5', '0.3', '50 25'], masks: ['cut--1'], masked: ['url(#cut--1)'], apart: ['440', '498'], uneven: ['120', '210', '300'], space: ['preserve'],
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
