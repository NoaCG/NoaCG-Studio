// covers: src/assets/psd/**
//
// A Photoshop file as a layered SVG, through the /bridge page as `noacg psd` drives it (docs/AGENT_CLI.md).
// The files are made here (_psd.ts), good ones and hostile ones; the graphic the importer makes of the SVG
// is what gets compared with the finished picture inside the file, as the command does it.

import { test, expect, type Page } from '@playwright/test';
import type { Layer } from 'ag-psd';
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

/** The graphic made of the SVG, settled, beside the finished picture. */
async function compare(page: Page, { svg, width, height }: Converted): Promise<Comparison> {
  const html = await page.evaluate(async (svg) => {
    const bridge = window.noacgBridge as unknown as Bridge;
    const { template } = (await bridge.scaffold({ svg, fileName: 'artwork.svg' })) as { template: { css: string } };
    return bridge.compose({ ...template, css: `${template.css}\n.imported-design { left: 0; top: 0; right: auto; bottom: auto; transform: none; }\n` }, 'onair') as Promise<string>;
  }, svg);
  const view = await page.context().newPage();
  await view.setViewportSize({ width: 1920, height: 1080 });
  await view.goto('/bridge');
  await view.setContent(html);
  await view.waitForTimeout(2_500); // the entrance: a settled frame is what is compared
  const shots: Record<string, unknown> = {};
  for (const ground of ['black', 'white']) {
    await view.addStyleTag({ content: `html, body { background: ${ground} !important; }` });
    shots[ground] = { png: (await view.screenshot()).toString('base64'), box: { x: 0, y: 0, width, height } };
  }
  if (process.env.PSD_DEBUG) { const fs = await import('node:fs'); fs.writeFileSync(`${process.env.PSD_DEBUG}/shot.png`, Buffer.from((shots.white as { png: string }).png, 'base64')); }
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
  if (process.env.PSD_DEBUG) { const p = await page.evaluate(() => (window.noacgBridge as unknown as { psdPicturePart(a: number, b: number): Promise<string> }).psdPicturePart(0, 9e9)); (await import('node:fs')).writeFileSync(`${process.env.PSD_DEBUG}/stored.png`, Buffer.from(p, 'base64')); }
  const seen = await compare(page, made);
  expect(seen).toMatchObject({ result: 'agrees', layers: [], unchecked: ['Text / Sponsor'], standIn: [], notes: [] });
  expect(seen.share).toBeLessThan(0.002);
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
  'a text one line lower': { name: { text: 'Anna Virtanen', x: 110, y: 412, size: 38, fill: '#ffffff' } },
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

test('what the converter cannot do is named, and nothing is left out in silence', async ({ page }) => {
  await toBridge(page);
  const red = await paint(page, [{ d: outlineOf(box(100, 100, 80, 80)), fill: '#ff0000' }]);
  const word = await paint(page, [{ text: 'Go', x: 300, y: 300, size: 40 }]);
  const at = { x: 300, y: 300, size: 40, fill: '#ffffff' };
  const made = await convert(page, psd([
    { name: 'Shadowed', ...red, effects: { dropShadow: [{ enabled: true, size: { value: 4, units: 'Pixels' }, angle: 90, distance: { value: 4, units: 'Pixels' }, color: { r: 0, g: 0, b: 0 }, blendMode: 'normal', opacity: 0.5 }] } },
    { name: 'Multiplied', ...red, blendMode: 'multiply' },
    { name: 'Clipped', ...red, clipping: true },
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

test('an artboard is drawn alone, and a file with several asks which one', async ({ page }) => {
  await toBridge(page);
  const board = async (name: string, left: number, fill: string): Promise<Layer> => ({ name, artboard: { rect: { left, top: 0, right: left + 400, bottom: 200 } }, children: [shape('Panel', fill, [{ at: box(left + 20, 20, 300, 100), does: 'combine' }], await paint(page, [{ d: outlineOf(box(left + 20, 20, 300, 100)), fill }]))] });
  const inks: Ink[] = [{ d: outlineOf(box(20, 20, 300, 100)), fill: '#aa0000' }, { d: outlineOf(box(520, 20, 300, 100)), fill: '#0000aa' }];
  const file = psd([await board('Strap', 0, '#aa0000'), await board('Bug', 500, '#0000aa')], await paint(page, inks, { whole: true }));
  expect((await convert(page, file)).refused).toBe('This Photoshop file has several artboards. Say which one: "Strap", "Bug".');
  expect((await convert(page, file, 'Clock')).refused).toBe('There is no artboard "Clock". This file has: "Strap", "Bug".');
  const made = await convert(page, file, 'Bug');
  expect(made).toMatchObject({ width: 400, height: 200, artboard: 'Bug' });
  expect(made.layers.map((l) => l.name)).toEqual(['Panel']);
  expect(made.svg).toContain('M20 20L320 20L320 120L20 120');
  expect(await compare(page, made)).toMatchObject({ result: 'agrees' });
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
  const claims = (bits: 'layer' | 'mask', side: number) => {
    const file = psd([{ name: 'Huge', left: 11, top: 12, right: 13, bottom: 14, imageData: { width: 2, height: 2, data: new Uint8ClampedArray(16) }, ...(bits === 'mask' ? { mask: { left: 21, top: 22, right: 23, bottom: 24, defaultColor: 0, imageData: { width: 2, height: 2, data: new Uint8ClampedArray(16) } } } : {}) }], finished);
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    const from = bits === 'mask' ? [22, 21, 24, 23] : [12, 11, 14, 13];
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
    ['no size', at(14, 0, 0, 0, 0), /its size makes no sense/],
    ['Lab', at(24, 0, 9), /is in Lab mode\. Change it to RGB/],
    ['duotone', at(24, 0, 8), /is in duotone mode/],
    ['multichannel', at(24, 0, 7), /is in multichannel mode/],
    ['a layer that claims 100,000 pixels a side', claims('layer', 100_000), /The layer "Huge" needs \d+ MB of memory when opened; the limit is 256 MB|is broken/],
    ['a mask that claims it', claims('mask', 100_000), /The mask of the layer "Huge" needs \d+ MB|is broken/],
    ['301 layers', psd(Array.from({ length: 301 }, (_, i) => ({ name: `L${i}` })), finished), /has 301 layers; the limit is 300/],
    ['31 levels', psd([deep(31)], finished), /more than 30 deep/],
    ['no layers', flat(good), /holds one flat picture and no layers/],
  ];
  for (const [what, file, says] of cases) {
    const got = await convert(page, file);
    expect.soft(got.refused ?? 'it was read', what).toMatch(says);
  }
  // Cut near its end only the finished picture is gone, and that is said.
  const late = await convert(page, good.slice(0, Math.floor(good.length * 0.999)));
  expect(late.refused ?? 'read').toMatch(/^read$|broken/);
  // A worker that takes too long is ended, and the next call has its own.
  expect((await ask(page, good, 'psdConvert', null, 1)).refused).toMatch(/takes too long to read/);
  expect((await convert(page, good)).refused).toBeUndefined();
  expect(await ask(page, good, 'psdStructure', PATIENCE)).toEqual({ ...PSD_SIZE, mode: 'RGB', bits: 8, layers: 7, artboards: [] });
});

test('a file saved without its finished picture is converted and said not to be compared', async ({ page }) => {
  await toBridge(page);
  const file = await strap(page);
  const { readPsd, writePsdUint8Array } = await import('ag-psd');
  const again = readPsd(file, { useImageData: true });
  again.imageResources = { ...again.imageResources, versionInfo: { hasRealMergedData: false, writerName: 'a', readerName: 'b', fileVersion: 1 } };
  const made = await convert(page, writePsdUint8Array(again));
  expect(made).toMatchObject({ pictureBytes: 0 });
  const seen = await compare(page, made);
  expect(seen.result).toBe('not compared');
  expect(seen.notes.join()).toMatch(/Maximize PSD and PSB File Compatibility/);
});
