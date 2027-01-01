// Several graphics as one ZIP. NoaCG's own page is made up here: the real one is in the window's test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import JSZip from 'jszip';
import { apart, makeZip, readable } from '../src/zips.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-zips-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const PAGE = '<html><head><title>Goal</title><script>window.SPXGCTemplateDefinition = {"description": "Goal", "DataFields":[]};</script></head><body></body></html>';
const folders = (...names) => names.map((name) => {
  const at = path.join(root, name);
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'index.html'), PAGE);
  return at;
});

/** @param {Record<string, 'fault' | 'unreadable' | 'elsewhere' | 'same'>} [is] by the folder's name */
function page(is = {}, { hang = false } = {}) {
  const it = { closed: 0, checked: [], exported: [], pages: [] };
  let broke;
  const gone = new Promise((_, reject) => { broke = reject; });
  gone.catch(() => {});
  const bridge = {
    readPackage: async (_, fileName) => { const name = path.basename(fileName, '.zip'); return { imported: is[name] === 'elsewhere' ? null : { template: { name: 'Goal', of: name, html: PAGE, resolution: { width: 1920, height: 1080 } } } }; },
    normalize: async (template) => ({ template }),
    validate: async (template, options) => {
      it.checked.push([template.of, options]);
      if (hang) await gone;
      const errors = is[template.of] === 'unreadable' ? [{ rule: 'definition' }] : [];
      return { ok: !is[template.of] || is[template.of] === 'same', merged: { errors } };
    },
    exportPackage: async (template) => {
      it.exported.push(template.name);
      it.pages.push([/<title>(.*)<\/title>/.exec(template.html)[1], /"description": ("[^"]*")/.exec(template.html)[1]].join(' '));
      const zip = new JSZip();
      zip.file(is[template.of] === 'same' ? 'one/index.html' : `${template.name.toLowerCase().replace(/ /g, '_')}/index.html`, template.of);
      return zip.generateAsync({ type: 'uint8array' });
    },
  };
  it.open = async () => ({ bridge, close: async () => { it.closed += 1; broke(new Error('Target closed')); } });
  return it;
}
const inside = async (bytes) => Object.fromEntries(await Promise.all(Object.values((await JSZip.loadAsync(bytes)).files).filter(({ dir }) => !dir).map(async (one) => [one.name, await one.async('string')])));

test('names in the same or in other letters get folders of their own', () => {
  assert.deepEqual(apart(['Goal', 'Goal!', 'Гол', 'Мяч', 'Goal 2']), ['Goal', 'Goal! 2', 'Гол', 'Мяч 2', 'Goal 2 2']);
});

test('every graphic is checked, and each has a folder in the one file', async () => {
  const it = page();
  const seen = [];
  const { bytes, faults } = await makeZip(folders('a', 'b', 'c'), { open: it.open, progress: (done) => seen.push(done) });
  assert.deepEqual(await inside(bytes), { 'goal/index.html': 'a', 'goal_2/index.html': 'b', 'goal_3/index.html': 'c' });
  assert.deepEqual([faults, seen, it.closed], [[], [1, 2, 3], 1]);
  assert.deepEqual(it.pages.sort(), ['Goal "Goal"', 'Goal 2 "Goal 2"', 'Goal 3 "Goal 3"'], 'the name that opening the file again finds');
  assert.deepEqual(it.checked.map(([, options]) => options), Array(3).fill({ bench: true, houseContract: true }), 'the whole check');
});

test('a fault stops the file until the person says so, and an unreadable graphic never goes', async () => {
  const some = folders('a', 'b', 'c');
  const it = page({ b: 'fault' });
  const no = await makeZip(some, { open: it.open });
  assert.deepEqual([no.bytes, no.faults, it.exported], [undefined, [1], []]);
  const asked = [];
  const yes = await makeZip(some, { open: page({ b: 'fault' }).open, anyway: (faults) => asked.push(faults) });
  assert.deepEqual([asked, Object.keys(await inside(yes.bytes)).length], [[[1]], 3]);
  const lost = page({ b: 'fault', c: 'unreadable' });
  const never = await makeZip(some, { open: lost.open, anyway: () => true });
  assert.deepEqual([never.bytes, never.faults, never.unreadable, lost.exported], [undefined, [1, 2], [2], []]);
});

test('Stop ends it at once and closes the page', async () => {
  const it = page({}, { hang: true });
  const stop = new AbortController();
  const making = makeZip(folders('a', 'b'), { open: it.open, signal: stop.signal });
  while (!it.checked.length) await new Promise((resolve) => { setImmediate(resolve); });
  stop.abort();
  const told = await making;
  assert.equal(told.stopped, true);
  assert.equal(told.bytes, undefined);
  assert.ok(it.closed);
  // Also while the page is still opening, which is the longest wait.
  const slow = page({ a: 'fault' });
  const early = new AbortController();
  const told2 = await makeZip(folders('a'), { signal: early.signal, open: async () => { early.abort(); return slow.open(); } });
  assert.deepEqual([told2.stopped, slow.checked, slow.closed], [true, [], 1]);
  assert.equal((await makeZip(folders('a'), { open: () => assert.fail('not opened'), signal: stop.signal })).stopped, true);
});

test('no graphic lands over the files of another, and one from elsewhere is said', async () => {
  await assert.rejects(makeZip(folders('a', 'b'), { open: page({ a: 'same', b: 'same' }).open }), /same/i);
  const it = page({ b: 'elsewhere' });
  await assert.rejects(makeZip(folders('a', 'b'), { open: it.open }), /made elsewhere/);
  assert.equal(it.closed, 1, 'also after a fault of the page');
});

test('for OGraf the manifest is called after the graphic, and what only live programs play is named', async () => {
  assert.deepEqual(['Lower third', 'Goal', 'Goal!', 'Гол', 'Q1/Q2: 50%', '.hidden. ', 'con', '???', 'x'.repeat(200), 'می\u200cخواهم'].map((name) => readable(name, name === 'Goal' ? 'goal' : 'was')),
    ['Lower third', null, 'Goal!', 'Гол', 'Q1 Q2 50', 'hidden', null, null, 'x'.repeat(60), 'می\u200cخواهم']);
  const it = page();
  const { bridge } = await it.open();
  const exportPackage = async (template) => {
    const zip = new JSZip();
    const slug = template.of === 'a' ? 'lower_third' : 'clock';
    zip.file(`${slug}/${slug}.ograf.json`, JSON.stringify({ supportsNonRealTime: template.of === 'a', v_noacg: { source: { html: `${slug}.html` } } }));
    zip.file(`${slug}/README.md`, `Load \`${slug}.ograf.json\`.`);
    zip.file(`${slug}/${slug}.html`, template.of);
    return zip.generateAsync({ type: 'uint8array' });
  };
  const names = { a: 'Lower $& third', b: 'Clock' };
  const open = async () => ({ bridge: { ...bridge, exportPackage, readPackage: async (_, fileName) => { const of = path.basename(fileName, '.zip'); return { imported: { template: { name: names[of], of, html: PAGE, resolution: { width: 1920, height: 1080 } } } }; } }, close: async () => {} });
  const { bytes, live } = await makeZip(folders('a', 'b'), { open, ograf: true });
  const files = await inside(bytes);
  assert.deepEqual([Object.keys(files).sort(), live], [['clock/README.md', 'clock/clock.html', 'clock/clock.ograf.json', 'lower_third/Lower $& third.ograf.json', 'lower_third/README.md', 'lower_third/lower_third.html'], [1]]);
  assert.equal(files['lower_third/README.md'], 'Load `Lower $& third.ograf.json`.');
  const caspar = await makeZip(folders('a', 'b'), { open });
  assert.deepEqual([Object.keys(await inside(caspar.bytes)).filter((name) => name.endsWith('.ograf.json')).sort(), caspar.live], [['clock/clock.ograf.json', 'lower_third/lower_third.ograf.json'], undefined]);
});

test('what was typed below a picture is what its fields start with in the file, and the check is of the graphic without it', async () => {
  const html = (value) => `<html><head><title>Strap</title><script>window.SPXGCTemplateDefinition = {"description": "Strap", "DataFields":[{"field": "f0", "value": ${JSON.stringify(value)}}]};</script></head><body><b id="f0">${value}</b></body></html>`;
  const some = folders('typed', 'plain');
  for (const at of some) { fs.writeFileSync(path.join(at, 'index.html'), html('Maya')); fs.writeFileSync(path.join(at, 'thumbnail.png'), 'Maya'); }
  const it = page();
  const { bridge } = await it.open();
  const checked = [];
  const went = {};
  const open = async () => ({ close: async () => {}, bridge: { ...bridge,
    readPackage: async (bytes, fileName) => ({ imported: { template: { name: 'Strap', of: path.basename(fileName, '.zip'), html: Object.entries(await inside(bytes)).find(([name]) => name.endsWith('index.html'))[1], resolution: { width: 1920, height: 1080 } } } }),
    validate: async ({ html: now }) => { checked.push(now); return { ok: true, merged: { errors: [] } }; },
    exportPackage: async (template, { thumbnail }) => { went[template.of] = [template.html.includes('>Mira<'), /"value": ("[^"]*")/.exec(template.html)?.[1], Boolean(thumbnail)]; return bridge.exportPackage(template); } } });
  await makeZip(some, { open, ograf: true, typed: [{ entry: 'index.html', values: { f0: 'Mira' } }, { entry: 'index.html', values: {} }] });
  assert.deepEqual([checked, went], [[html('Maya'), html('Maya')], { typed: [true, '"Mira"', false], plain: [false, '"Maya"', true] }]);
  // A page whose fields nobody can write goes out as it is, and an old text format is no hurdle while nothing was typed.
  fs.writeFileSync(path.join(some[0], 'index.html'), html('Maya').replace(', "value": "Maya"', ''));
  const out = await makeZip(some, { open, ograf: true, typed: [{ entry: 'index.html', values: { f0: 'Mira' } }, { entry: 'index.html', values: {} }] });
  assert.deepEqual([out.own, Boolean(out.bytes)], [[0], true]);
});
