// gate: factory
// needs: browser
// guards: public/packs/*.noacgpack.json, public/packs/community/*.noacgpack.json
//
// EVERY SET PLAYS FROM ITS FIRST CUE TO ITS LAST, by the numbers it ships with (#5137). A Take
// replaces only what is up on the same layer, and a higher layer is drawn in front. So a full
// picture that is taken while another one stands on a higher layer goes on air behind it, and the
// output does not change. A page does not say that it fills the picture, so each one is drawn here.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const folder = path.join(root, 'public/packs');
const SUFFIX = '.noacgpack.json';
const gsap = readFileSync(path.join(root, 'src/assets/gsap.min.js'), 'utf8');

/** The full pictures that go on air behind another one, in the order of the cues. A set without cues gives each graphic one. */
function hidden({ graphics, cues }, full) {
  const layers = new Map(graphics.map(({ name, layer }) => [name, layer]));
  const up = new Map();
  const found = [];
  for (const name of cues?.length ? cues.map((cue) => cue.graphic) : layers.keys()) {
    const layer = layers.get(name);
    for (const [other, there] of up) if (other > layer && full.has(name) && full.has(there)) found.push(`${name} (${layer}) behind ${there} (${other})`);
    up.set(layer, name);
  }
  return found;
}

/** Whether the graphic covers the whole picture once it stands. One that is known to do it gets the time that a slow machine needs. */
async function fills(context, graphic, known) {
  const page = await context.newPage();
  try {
    const files = new Map([['css/template.css', graphic.css ?? ''], ['js/template.js', graphic.js ?? ''], ['js/gsap.min.js', gsap]]);
    for (const { path: name, data } of graphic.assets ?? []) files.set(name, data);
    const whole = /template\.css/.test(graphic.html) ? graphic.html
      : `<!DOCTYPE html><html><head><script src="js/gsap.min.js"></script><link rel="stylesheet" href="css/template.css"><script src="js/template.js"></script></head><body>${graphic.html}</body></html>`;
    await page.route('**/*', (route) => {
      const name = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
      if (!name) return route.fulfill({ contentType: 'text/html', body: whole });
      const body = files.get(name);
      if (body === undefined) return route.fulfill({ status: 404, body: '' });
      const [, type, base64, rest] = /^data:([^;,]*)[^,]*?(;base64)?,([\s\S]*)$/.exec(body) ?? [];
      if (rest !== undefined) return route.fulfill({ contentType: type, body: base64 ? Buffer.from(rest, 'base64') : decodeURIComponent(rest) });
      return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript', body });
    });
    await page.goto('http://pack.test/');
    await page.evaluate(() => {
      const fields = window.SPXGCTemplateDefinition?.DataFields ?? [];
      window.update?.(JSON.stringify(Object.fromEntries(fields.filter(({ field }) => field).map(({ field, value }) => [field, value]))));
      window.gsap?.globalTimeline.timeScale(20);
      window.play?.();
    });
    for (let left = known ? 20 : 1; left > 0; left -= 1) {
      await page.waitForTimeout(700);
      const png = (await page.screenshot({ omitBackground: true })).toString('base64');
      const covers = await page.evaluate(async (data) => {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const context2d = new OffscreenCanvas(192, 108).getContext('2d');
        context2d.drawImage(image, 0, 0, 192, 108);
        const { data: pixels } = context2d.getImageData(0, 0, 192, 108);
        let covered = 0;
        for (let i = 3; i < pixels.length; i += 4) covered += pixels[i] > 200 ? 1 : 0;
        return covered / (192 * 108) > 0.95;
      }, png);
      if (covers) return true;
    }
    return false;
  } finally { await page.close(); }
}

test('the rule finds a full picture behind another one, and leaves the rest alone', () => {
  const set = (...layers) => ({ graphics: ['Opening', 'Match', 'Name'].map((name, i) => ({ name, layer: layers[i] })) });
  const full = new Set(['Opening', 'Match']);
  assert.deepEqual(hidden(set(7, 6, 15), full), ['Match (6) behind Opening (7)']);
  assert.deepEqual(hidden(set(5, 5, 15), full), []);
  assert.deepEqual(hidden({ ...set(6, 7, 1), cues: ['Match', 'Name', 'Opening'].map((graphic) => ({ graphic })) }, full), ['Opening (6) behind Match (7)']);
});

const read = (file) => JSON.parse(readFileSync(path.join(folder, file), 'utf8'));

test('in the sets made to show one thing at a time, only the furniture has a layer of its own', () => {
  const STAY = {
    'duel-cup': ['Casters'], 'toon-cup': ['Casters'], 'evening-talk': ['Corner'], newsroom: ['Channel', 'Place and time', 'Ticker'],
  };
  for (const [set, stay] of Object.entries(STAY)) {
    const { graphics } = read(set + SUFFIX);
    const own = graphics.filter(({ name }) => stay.includes(name)).map(({ layer }) => layer);
    const shared = new Set(graphics.filter(({ name }) => !stay.includes(name)).map(({ layer }) => layer));
    assert.equal(shared.size, 1, `${set}: a Take replaces what was there`);
    assert.equal(new Set(own).size, stay.length, set);
    assert.ok(own.every((layer) => layer > [...shared][0]), `${set}: what stays is in front, so a Take of it is always seen`);
    // SPX reads the page, Studio the entry.
    for (const { name, layer, html } of graphics) for (const key of ['playlayer', 'webplayout']) assert.equal(new RegExp(`"${key}": "(\\d+)"`).exec(html)?.[1], String(layer), `${set}: ${name}, ${key}`);
  }
});

/** Some that are known to fill the picture, so that a page that was not drawn cannot pass. */
const KNOWN = {
  'boundary': ['Opening', 'Line-ups'], 'election-night': ['Countdown', 'Results', 'Seats', 'Gains and losses', 'Parties together'],
  'duel-cup': ['Opening', 'Groups', 'Bracket', 'Match', 'Champion'], 'toon-cup': ['Opening', 'Groups', 'Bracket', 'Match', 'Champion'],
  'evening-talk': ['Opening', 'Break'], 'full-court': ['Opening', 'Starting fives'], newsroom: ['Opening'],
  'home-ground': ['Opening', 'Line-ups', 'Score and numbers', 'League table'], 'home-ice': ['Opening', 'Line-ups', 'Score by period', 'Three stars', 'League table'],
  'squad-cup': ['Opening', 'Schedule', 'Line-ups', 'Match', 'Bracket', 'Champion'],
};

test('no set takes a full picture behind another one', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const faults = [];
    for (const file of readdirSync(folder, { recursive: true }).filter((name) => name.endsWith(SUFFIX))) {
      const pack = read(file);
      const full = new Set();
      const known = KNOWN[file.slice(0, -SUFFIX.length)] ?? [];
      await Promise.all(pack.graphics.map(async (graphic) => { if (await fills(context, graphic, known.includes(graphic.name))) full.add(graphic.name); }));
      const missed = known.filter((name) => !full.has(name));
      assert.deepEqual(missed, [], `${file}: not drawn as full pictures`);
      faults.push(...hidden(pack, full).map((fault) => `${file}: ${fault}`));
    }
    assert.deepEqual(faults, []);
  } finally { await browser.close(); }
});
