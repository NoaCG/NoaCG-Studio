// Smoke: the built CLI against a live NoaCG bridge (NOACG_URL). Skips when no bridge answers -
// an offline `npm test` is honest, not green by accident. Run `npm run build` first.

import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import JSZip from 'jszip';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';

const exec = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, '..', 'dist', 'index.js');
const url = process.env.NOACG_URL?.replace(/\/+$/, '');

async function bridgeUp() {
  if (!url) return false;
  try {
    const res = await fetch(`${url}/bridge`, { signal: AbortSignal.timeout(5000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function run(args, env = {}) {
  try {
    const { stdout, stderr } = await exec(process.execPath, [cli, ...args], { env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 });
    return { code: 0, stdout, stderr };
  } catch (e) {
    return { code: e.code ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

const up = await bridgeUp();
const skip = up ? false : `no NoaCG bridge at NOACG_URL=${url ?? '(unset)'} - start a dev server and set NOACG_URL`;

/** An earlier file with a second name. The second name keeps its content only when the new file took its place whole:
 *  what is written into the earlier one shows under both. */
const earlier = async (file) => {
  await fs.writeFile(file, 'the good one');
  await fs.link(file, `${file}.kept`);
  return async () => {
    assert.equal(await fs.readFile(`${file}.kept`, 'utf8'), 'the good one', `${path.basename(file)} was written into the earlier file`);
    assert.notEqual((await fs.readFile(file)).toString(), 'the good one');
    await fs.rm(`${file}.kept`);
  };
};

test('help prints usage', async () => {
  const r = await run(['--help']);
  assert.match(r.stdout, /Usage: noacg <command>/);
  // Every flag `save` reads is in the usage, the production ones included.
  const save = r.stdout.slice(r.stdout.indexOf('  save <dir|zip>'), r.stdout.indexOf('  status <id>'));
  for (const flag of ['--production N', '--rundown <cues.json>', '--layer n', '--folder F']) assert.ok(save.includes(flag), `save's usage names ${flag}`);
});

test('types lists the registry', { skip }, async () => {
  const r = await run(['types', '--json']);
  assert.equal(r.code, 0, r.stderr);
  const json = JSON.parse(r.stdout);
  assert.ok(json.types.length >= 30, `expected >= 30 types, got ${json.types.length}`);
  assert.ok(json.types.some((t) => t.id === 'scoreboard'));
});

test('sheet writes a table, reads it back, and names what does not arrive', { skip }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-values-'));
  try {
    const pkg = path.join(dir, 'pkg');
    const fields = ['Title:text=Playoffs', ...[1, 2, 3].flatMap((n) => [`Player ${n} name:text=P${n}`, `Player ${n} score:number=${n}`])].join(',');
    assert.equal((await run(['scaffold', '--fields', fields, '--name', 'Bracket', '--out', pkg])).code, 0);
    for (const ext of ['xlsx', 'csv']) {
      const file = path.join(dir, `values.${ext}`);
      const made = await run(['sheet', pkg, '--out', file, '--json']);
      assert.equal(made.code, 0, made.stderr);
      const { bindings, sheets } = JSON.parse(made.stdout);
      assert.equal(sheets[0].shape, 'values');
      assert.equal(Object.keys(bindings.Bracket).length, 7);
      const read = await run(['sheet', pkg, '--check', file, '--json']);
      assert.equal(read.code, 0, read.stdout + read.stderr);
      assert.deepEqual(JSON.parse(read.stdout).fields.map((f) => f.value), ['Playoffs', 'P1', '1', 'P2', '2', 'P3', '3']);
      assert.equal((await run(['sheet', pkg, '--out', file])).code, 2, 'a sheet somebody may have filled in was replaced');
    }
    const csv = path.join(dir, 'values.csv');
    await fs.writeFile(csv, (await fs.readFile(csv, 'utf8')).replace('Player 2,P2,2', 'Player 2,P2,many').replace('Player 3,', 'Somebody,'));
    const wrong = await run(['sheet', pkg, '--check', csv]);
    assert.equal(wrong.code, 1, wrong.stdout);
    assert.match(wrong.stdout, /Player 2 score +NOTHING: it cannot hold "many"[^]*Not found in the sheet: Player 3 name, Player 3 score\./);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('sheet checks a whole set against the right sheet of its workbook, and inspect describes it', { skip }, async () => {
  const pack = path.join(here, '../..', 'public/packs/duel-cup.noacgpack.json');
  const book = path.join(here, '../..', 'packs/duel-cup/cup-sheet-example.xlsx');
  const all = await run(['sheet', pack, '--check', book, '--json']);
  assert.equal(all.code, 0, all.stdout + all.stderr);
  const { graphics, bindings } = JSON.parse(all.stdout);
  assert.equal(graphics.length, 6);
  for (const g of graphics) assert.equal(g.workbook.sheet, 'NoaCG', `${g.name} was read from the wrong sheet`);
  assert.equal(Object.keys(bindings).length, 6);
  const [{ name }] = graphics;
  const first = await run(['sheet', pack, '--check', book, '--graphic', name, '--tab', graphics[0].workbook.sheets[0]]);
  assert.equal(first.code, 1, 'the instructions fill nothing');
  assert.equal((await run(['sheet', pack, '--check', book, '--graphic', 'Nobody'])).code, 2);
  const seen = await run(['inspect', pack, '--graphic', name, '--json']);
  assert.deepEqual(JSON.parse(seen.stdout).graphics.map((g) => g.name), [name]);
});

test('types --sheet refuses what it cannot draw before it opens a browser', async () => {
  for (const [args, said] of [
    [['types', '--sheet', 'designs.jpg'], /designs of one type/],
    [['types', 'scoreboard', '--sheet', 'designs.png'], /the \.jpg file/],
    [['types', 'scoreboard', '--sheet'], /the \.jpg file/],
  ]) {
    const r = await run(args, { NOACG_URL: 'http://127.0.0.1:1' });
    assert.notEqual(r.code, 0);
    assert.match(r.stderr + r.stdout, said);
  }
});

test("types --sheet draws a type's designs as one JPEG", { skip }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-sheet-'));
  try {
    const file = path.join(dir, 'new', 'designs.jpg');
    const r = await run(['types', 'scoreboard', '--sheet', file, '--json']);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).sheet, file);
    const bytes = await fs.readFile(file);
    assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xd8]);
    assert.ok(bytes.length > 20_000, `the sheet is ${bytes.length} bytes`);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('fonts lists the bundled faces, with the rules a css/template.css needs', { skip }, async () => {
  const r = await run(['fonts', '--json']);
  assert.equal(r.code, 0, r.stderr);
  const inter = JSON.parse(r.stdout).fonts.find((f) => f.id === 'inter');
  assert.ok(inter, 'inter is bundled');
  assert.equal(inter.stack, '"Inter", Arial, sans-serif');
  assert.ok(inter.css.includes('url("../fonts/inter.woff2")'), inter.css);
});

/** `fonts add` reaches Google's real servers; offline, the fixture tests in fonts.test.mjs stand. */
async function googleUp() {
  try {
    return (await fetch('https://raw.githubusercontent.com/google/fonts/main/ofl/lexend/METADATA.pb', { signal: AbortSignal.timeout(5000) })).ok;
  } catch {
    return false;
  }
}
const skipGoogle = skip || ((await googleUp()) ? false : 'Google Fonts is not reachable from here');

test('fonts add puts a Google family into a scaffold, and validate passes painting with it', { skip: skipGoogle }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-smoke-'));
  const pkg = path.join(dir, 'lower-third');
  assert.equal((await run(['scaffold', '--fields', 'Name:text=Anna Virtanen,Title:text=Reporter', '--name', 'Lower third', '--out', pkg])).code, 0);
  const add = await run(['fonts', 'add', 'Lexend', pkg, '--json']);
  assert.equal(add.code, 0, add.stderr);
  const added = JSON.parse(add.stdout);
  assert.ok(added.files.includes('fonts/lexend-OFL.txt'));
  for (const file of added.files) assert.ok((await fs.stat(path.join(pkg, file))).size > 0, file);
  const cssPath = path.join(pkg, 'css', 'template.css');
  const css = await fs.readFile(cssPath, 'utf8');
  assert.ok(css.includes('SIL OPEN FONT LICENSE'), 'the licence text is in the stylesheet');
  await fs.writeFile(cssPath, css.replace(/--font-heading:[^;]+;/, `--font-heading: ${added.stack};`));
  const v = await run(['validate', pkg, '--json']);
  const vj = JSON.parse(v.stdout);
  assert.equal(vj.ok, true, `validate not ok: ${JSON.stringify(vj.validation?.merged?.errors)}`);
  assert.equal(v.code, 0);
  // The generated half carries the face and its licence, so they reach every export.
  const generated = await fs.readFile(path.join(pkg, 'graphic.mjs'), 'utf8');
  assert.ok(generated.includes('lexend-latin.woff2') && generated.includes('Lexend Project Authors'));
});

test('scaffold -> validate -> inspect -> screenshot on a neutral scoreboard', { skip }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-smoke-'));
  const pkg = path.join(dir, 'football-scoreboard');
  const s = await run(['scaffold', '--type', 'scoreboard', '--design', 'neutral', '--name', 'Football scoreboard', '--out', pkg, '--json']);
  assert.equal(s.code, 0, s.stderr);
  const files = await fs.readdir(pkg);
  for (const expected of ['css', 'js', 'graphic.mjs', 'FIELDS.md']) assert.ok(files.includes(expected), `missing ${expected} in ${files.join(', ')}`);
  assert.ok(files.some((f) => f.endsWith('.ograf.json')), 'no manifest');
  assert.ok(files.some((f) => f.endsWith('.html') && f !== 'controlpanel.html'), 'no html source');

  const v = await run(['validate', pkg, '--json']);
  const vj = JSON.parse(v.stdout);
  assert.equal(vj.ok, true, `validate not ok: ${JSON.stringify(vj.validation?.merged?.errors)}`);
  assert.equal(v.code, 0);

  // The regenerate must keep the folder ONE graphic: the name given at scaffold lives in the
  // sources, so the re-read package keeps its slug - exactly one manifest, one source html, and a
  // second validate changes nothing. (A scaffold whose sources carried the design's own name once
  // came back as a second <slug>.html + .ograf.json beside the first, 2026-08-22.)
  const once = await fs.readdir(pkg);
  assert.deepEqual(once.filter((f) => f.endsWith('.ograf.json')), ['football_scoreboard.ograf.json'], `manifests after validate: ${once.join(', ')}`);
  assert.deepEqual(once.filter((f) => f.endsWith('.html') && f !== 'controlpanel.html'), ['football_scoreboard.html'], `html after validate: ${once.join(', ')}`);
  const zip = path.join(dir, 'football.zip');
  const zipReplaced = await earlier(zip);
  const again = await run(['validate', pkg, '--json', '--no-bench', '--zip', zip]);
  await zipReplaced();
  assert.equal(again.code, 0, again.stderr);
  // The one file to hand over is what the folder holds: an OGraf Graphic and the sources in one.
  const handed = Object.keys((await JSZip.loadAsync(await fs.readFile(zip))).files).filter((f) => !f.endsWith('/')).map((f) => f.slice(f.indexOf('/') + 1));
  for (const f of ['football_scoreboard.ograf.json', 'graphic.mjs', 'football_scoreboard.html', 'controlpanel.html']) assert.ok(handed.includes(f), `missing ${f} in ${handed.join(', ')}`);
  assert.deepEqual(JSON.parse(again.stdout).sourceChanges, [], 'a second validate must be a no-op on the sources');
  assert.deepEqual((await fs.readdir(pkg)).sort(), once.sort(), 'a second validate must not add or remove files');

  const i = await run(['inspect', pkg, '--json']);
  const ij = JSON.parse(i.stdout);
  assert.equal(ij.inspection.descriptors.length, 4);

  const png = path.join(dir, 'onair.png');
  const pngReplaced = await earlier(png);
  const sh = await run(['screenshot', pkg, '--state', 'onair', '--out', png, '--json']);
  await pngReplaced();
  assert.equal(sh.code, 0, sh.stderr);
  const stat = await fs.stat(png);
  assert.ok(stat.size > 1024, `png too small: ${stat.size}`);
});

test('validate given the folder above a graphic names the graphic and writes nothing there', { skip }, async () => {
  const above = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-above-'));
  try {
    await run(['scaffold', '--fields', 'Title:text=Hello', '--name', 'Strap', '--out', path.join(above, 'strap')]);
    const v = await run(['validate', above]);
    assert.equal(v.code, 2);
    assert.ok(v.stderr.includes(`Validate ${path.join(above, 'strap')} instead.`), v.stderr);
    assert.deepEqual(await fs.readdir(above), ['strap']);
    assert.equal((await run(['validate', path.join(above, 'strap'), '--no-bench'])).code, 0);
  } finally {
    await fs.rm(above, { recursive: true, force: true });
  }
});

test('a typeless graphic from a field list validates', { skip }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-smoke-'));
  const pkg = path.join(dir, 'now-playing');
  const s = await run(['scaffold', '--fields', 'Artist:text=Anna,Song:text=Northern Lights,Progress:number=42', '--name', 'Now playing', '--out', pkg, '--json']);
  assert.equal(s.code, 0, s.stderr);
  const v = await run(['validate', pkg, '--json']);
  const vj = JSON.parse(v.stdout);
  assert.equal(vj.ok, true, `validate not ok: ${JSON.stringify(vj.validation?.merged?.errors)}`);
  const i = await run(['inspect', pkg, '--json']);
  assert.equal(JSON.parse(i.stdout).inspection.descriptors.length, 3);

  // An entrance that only fades gets a hint, which is no finding: the verdict and the exit code stay.
  // The stylesheet comment that silences it survives the regenerate, so it stays silent.
  assert.equal(vj.motionHint, undefined);
  const js = path.join(pkg, 'js', 'template.js');
  const fade = JSON.stringify({ '#f0': { opacity: [{ time: 0, value: 0 }, { time: 0.4, value: 1 }] }, '#f1': { opacity: [{ time: 0, value: 0 }, { time: 0.4, value: 1 }] } });
  const source = await fs.readFile(js, 'utf8');
  const faded = source.replace(/(var NOACG_ANIM = \{[\s\S]*?"layers":\s*)\{[\s\S]*?\n      \}/, (_, before) => before + fade);
  assert.notEqual(faded, source, 'the scaffold keeps its first step as JSON data');
  await fs.writeFile(js, faded);
  const hinted = await run(['validate', pkg, '--json', '--no-bench']);
  assert.equal(hinted.code, 0, hinted.stderr);
  assert.match(JSON.parse(hinted.stdout).motionHint, /^a hint, not a fault: everything only fades in/);
  assert.equal(JSON.parse(hinted.stdout).ok, true);
  await fs.appendFile(path.join(pkg, 'css', 'template.css'), '\n/* motion: quiet */\n');
  for (let twice = 0; twice < 2; twice += 1) assert.equal(JSON.parse((await run(['validate', pkg, '--json', '--no-bench'])).stdout).motionHint, undefined);
});

test('save drives the whole client path and stops at the server', { skip }, async () => {
  // `save` is the one command whose end is not in this repository's control: everything up to the
  // POST runs here (read the package, normalize it in the bridge's own browser, run the static
  // gate and the runtime bench, build the library record), and only the last hop needs an account
  // and a real backend. A dev server has neither, so this asserts the CLIENT half - which is the
  // half that can regress - and asserts that the refusal it gets is the DOCUMENTED one rather than
  // a crash: `reason: 'refused'`, exit 1, the validation attached so an agent can still read it.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-smoke-'));
  const pkg = path.join(dir, 'save-probe');
  const s = await run(['scaffold', '--fields', 'Headline:text=Hello', '--name', 'Save probe', '--out', pkg, '--json']);
  assert.equal(s.code, 0, s.stderr);

  const key = `noacg_ak_${'0'.repeat(32)}`;
  const r = await run(['save', pkg, '--json', '--no-bench'], { NOACG_AGENT_KEY: key });
  const json = JSON.parse(r.stdout);
  assert.equal(r.code, 1, `expected the documented refusal, got exit ${r.code}: ${r.stdout}`);
  assert.equal(json.ok, false);
  assert.equal(json.reason, 'refused', `a bogus key must be REFUSED, not a crash: ${JSON.stringify(json)}`);
  // The refusal came from the server hop, which means everything before it succeeded.
  assert.equal(json.validation?.merged?.errors?.length, 0, `the graphic validated before the save was attempted: ${JSON.stringify(json.validation?.merged?.errors)}`);
  assert.match(json.error, /^Not saved:/);
});

test('pack --save validates every graphic, writes the file, and stops at the server', { skip }, async () => {
  // The package twin of the save smoke above: two scaffolded graphics, a rundown naming both,
  // `--out` AND `--save`. The file is written before the send, so it proves the whole client
  // half - read, normalize, gate, packEntry, the rundown check - and the send is refused by a
  // dev server with no account backend, which must be the documented refusal, not a crash.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-smoke-'));
  const a = path.join(dir, 'strap');
  const b = path.join(dir, 'headline');
  for (const [out, name] of [[a, 'Pack strap'], [b, 'Pack headline']]) {
    const s = await run(['scaffold', '--fields', 'Headline:text=Hello', '--name', name, '--out', out, '--json']);
    assert.equal(s.code, 0, s.stderr);
  }
  const rundown = path.join(dir, 'cues.json');
  await fs.writeFile(rundown, JSON.stringify([
    { graphic: 'Pack headline', label: 'Open', values: { f0: 'TONIGHT' } },
    { graphic: 'Pack strap', label: 'Host' },
  ]));
  const file = path.join(dir, 'show.noacgpack.json');
  const key = `noacg_ak_${'0'.repeat(32)}`;
  const r = await run(
    ['pack', a, b, '--name', 'Smoke show', '--rundown', rundown, '--layer', '10', '--out', file, '--save', '--no-bench', '--json'],
    { NOACG_AGENT_KEY: key },
  );
  const json = JSON.parse(r.stdout);
  assert.equal(r.code, 1, `expected the documented refusal, got exit ${r.code}: ${r.stdout}`);
  assert.equal(json.reason, 'refused', `the send must be REFUSED by a backend-less server, not crash: ${JSON.stringify(json)}`);
  assert.match(json.error, /^Not sent:/);

  const pack = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(pack.format, 'noacg-pack');
  assert.equal(pack.name, 'Smoke show');
  assert.deepEqual(pack.graphics.map((g) => [g.name, g.layer]), [['Pack strap', 10], ['Pack headline', 11]]);
  assert.deepEqual(pack.cues.map((c) => c.graphic), ['Pack headline', 'Pack strap']);
});

test('pack reads a spreadsheet rundown with the studio\'s own import', { skip }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-smoke-'));
  const strap = path.join(dir, 'strap');
  const s = await run(['scaffold', '--fields', 'Name:text=Guest,Title:text=Role', '--name', 'Guest strap', '--out', strap, '--json']);
  assert.equal(s.code, 0, s.stderr);
  const sheet = path.join(dir, 'guests.csv');
  const file = path.join(dir, 'show.noacgpack.json');
  const pack = () => run(['pack', strap, '--name', 'Guests', '--rundown', sheet, '--out', file, '--json']);
  await fs.writeFile(sheet, 'Name;Title\nÄnna;Host\nBo;\n');
  const packReplaced = await earlier(file);
  const r = await pack();
  await packReplaced();
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const cues = JSON.parse(await fs.readFile(file, 'utf8')).cues;
  assert.deepEqual(cues.map((c) => [c.graphic, c.label, Object.values(c.values)]), [['Guest strap', 'Änna', ['Änna', 'Host']], ['Guest strap', 'Bo', ['Bo', '']]]);
  await fs.writeFile(sheet, 'Phone\n123\n');
  const wrong = JSON.parse((await pack()).stdout);
  assert.equal(wrong.reason, 'bad-rundown');
  assert.match(wrong.error, /^guests\.csv: The first row must name columns/);
});

test('pack --for spx writes the graphics and an SPX project with the rundown', { skip }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-smoke-'));
  const [strap, bug] = ['strap', 'bug'].map((name) => path.join(dir, name));
  assert.equal((await run(['scaffold', '--fields', 'Name:text=Guest', '--name', 'Guest strap', '--out', strap, '--json'])).code, 0);
  assert.equal((await run(['scaffold', '--fields', 'Word:text=LIVE', '--name', 'Bug', '--out', bug, '--json'])).code, 0);
  // The bug follows a CSV file; the strap follows one its package does not have.
  for (const [folder, name] of [[bug, 'word.csv'], [strap, 'guest.csv']]) {
    const html = path.join(folder, (await fs.readdir(folder)).find((f) => f.endsWith('.html') && f !== 'controlpanel.html'));
    await fs.writeFile(html, (await fs.readFile(html, 'utf8')).replace('</head>', `<meta name="noacg-data-file" content="${name}" data-rows="f0">\n</head>`));
  }
  await fs.writeFile(path.join(bug, 'word.csv'), 'Word\nLIVE\n');
  const cues = path.join(dir, 'cues.json');
  await fs.writeFile(cues, JSON.stringify([{ graphic: 'Bug', label: 'On air' }, { graphic: 'Guest strap', label: 'Host', values: { f0: 'Änna' } }, { graphic: 'Guest strap', label: 'Guest', values: { f0: 'Bo' } }]));
  const unnamed = await run(['pack', strap, '--name', 'Talk', '--for', 'spx', '--out', path.join(dir, 'folder'), '--json']);
  assert.notEqual(unnamed.code, 0);
  assert.match(unnamed.stdout + unnamed.stderr, /--for spx needs --out <file\.zip>/);
  const file = path.join(dir, 'talk.zip');
  const spxReplaced = await earlier(file);
  const wrote = await run(['pack', strap, bug, '--name', 'Evening talk', '--rundown', cues, '--for', 'spx', '--out', file, '--json']);
  await spxReplaced();
  assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
  assert.equal(JSON.parse(wrote.stdout).spx, file);
  const zip = await JSZip.loadAsync(await fs.readFile(file));
  const read = async (name) => JSON.parse(await zip.file(`evening_talk/DATAROOT/evening_talk/${name}`).async('string')).templates;
  const profile = await read('profile.json');
  assert.equal(await zip.file('evening_talk/bug/word.csv').async('string'), 'Word\nLIVE\n');
  assert.match(JSON.parse(wrote.stdout).notices.join('\n'), /guest_strap\/guest\.csv, which is not in the zip/);
  assert.deepEqual(profile.map((t) => t.relpath), ['/evening_talk/guest_strap/guest_strap.html', '/evening_talk/bug/bug.html']);
  for (const { relpath } of profile) assert.ok(zip.file(relpath.slice(1)), relpath);
  assert.equal(new Set(profile.map((t) => t.webplayout)).size, 2, 'each has a layer of its own');
  assert.deepEqual((await read('data/rundown.json')).map((t) => [t.description, t.DataFields[0].value]), [['On air', 'LIVE'], ['Host', 'Änna'], ['Guest', 'Bo']]);
});

test('pack --out <folder> goes on air from this computer: the folder\'s own launcher, page and addresses', { skip }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-smoke-'));
  const strap = path.join(dir, 'strap');
  const s = await run(['scaffold', '--fields', 'Name:text=Guest,Title:text=Role', '--name', 'Guest strap', '--out', strap, '--json']);
  assert.equal(s.code, 0, s.stderr);
  const sheet = path.join(dir, 'guests.csv');
  await fs.writeFile(sheet, 'Name;Title\nAnna;Host\n');
  // Its title follows a file beside it, which travels into the folder.
  const page = path.join(strap, 'guest_strap.html');
  await fs.writeFile(page, (await fs.readFile(page, 'utf8')).replace('</head>', '<meta name="noacg-data-file" content="titles.csv" data-rows="f1">\n</head>'));
  await fs.writeFile(path.join(strap, 'titles.csv'), 'Title,Since\nHost,2020\n');
  const checked = await run(['validate', strap, '--no-bench', '--json']);
  assert.equal(checked.code, 0, checked.stdout + checked.stderr);
  assert.match(await fs.readFile(page, 'utf8'), /<script id="noacg-data-file">/);

  // A folder with anything else in it is left alone.
  const refused = await run(['pack', strap, '--name', 'Talk', '--out', strap, '--json']);
  assert.notEqual(refused.code, 0);
  assert.match(refused.stdout + refused.stderr, /has other files in it/);

  // Straight from the graphic, and from the package file of the same show.
  const file = path.join(dir, 'talk.noacgpack.json');
  const show = path.join(dir, 'show');
  assert.equal((await run(['pack', strap, '--name', 'Talk', '--rundown', sheet, '--out', file, '--json'])).code, 0);
  const wrote = await run(['pack', strap, '--name', 'Talk', '--rundown', sheet, '--out', show, '--json']);
  assert.equal(wrote.code, 0, wrote.stdout + wrote.stderr);
  const outcome = JSON.parse(wrote.stdout);
  assert.deepEqual(outcome.sources.map((x) => [x.name, x.url, x.width, x.height]), [
    ['Guest strap', 'http://localhost:8787/guest_strap/guest_strap.html?stream=program', 1920, 1080],
  ]);
  const titles = path.join(show, 'guest_strap', 'titles.csv');
  assert.equal(await fs.readFile(titles, 'utf8'), 'Title,Since\nHost,2020\n');
  assert.match(outcome.notices.join('\n'), /follows .*titles\.csv: save it/);
  // Written again over itself, now from the file.
  await fs.writeFile(titles, 'Title,Since\nPresenter,2021\n');
  const again = await run(['pack', file, '--out', show, '--json']);
  assert.equal(again.code, 0, again.stdout + again.stderr);
  assert.deepEqual(JSON.parse(again.stdout).sources, outcome.sources);
  // Another show never goes over this one; a name given with the file is the show's name.
  const other = await run(['pack', file, '--name', 'Late talk', '--out', show, '--json']);
  assert.notEqual(other.code, 0);
  assert.match(other.stdout + other.stderr, /holds the show "Talk"/);
  const late = path.join(dir, 'late');
  assert.equal((await run(['pack', file, '--name', 'Late talk', '--out', late, '--json'])).code, 0);
  assert.equal(JSON.parse(await fs.readFile(path.join(late, 'payload.json'), 'utf8')).show.name, 'Late talk');
  // A graphic the show no longer has leaves the folder.
  const bug = path.join(dir, 'bug');
  assert.equal((await run(['scaffold', '--fields', 'Word:text=LIVE', '--name', 'Bug', '--out', bug, '--json'])).code, 0);
  await fs.writeFile(path.join(late, 'guest_strap', 'titles.csv'), 'Title\nEdited\n');
  assert.equal((await run(['pack', strap, bug, '--name', 'Late talk', '--out', late, '--json'])).code, 0);
  assert.ok(await fs.stat(path.join(late, 'bug', 'bug.html')));
  assert.equal((await run(['pack', strap, '--name', 'Late talk', '--out', late, '--json'])).code, 0);
  await assert.rejects(fs.stat(path.join(late, 'bug')));
  // The file somebody keeps up to date outlives its graphic.
  await fs.writeFile(page, (await fs.readFile(page, 'utf8')).replaceAll('Guest strap', 'Host strap'));
  assert.equal((await run(['pack', strap, '--name', 'Late talk', '--out', late, '--json'])).code, 0);
  assert.equal(await fs.readFile(path.join(late, 'host_strap', 'titles.csv'), 'utf8'), 'Title,Since\nHost,2020\n');
  assert.equal(await fs.readFile(path.join(late, 'guest_strap', 'titles.csv'), 'utf8'), 'Title\nEdited\n');
  assert.deepEqual(await fs.readdir(path.join(late, 'guest_strap')), ['titles.csv']);

  const python = ['python3', 'python'].find((p) => spawnSync(p, ['--version'], { stdio: 'ignore' }).status === 0);
  if (!python) return;
  const port = 18787 + Math.floor(Math.random() * 1000);
  const relay = spawn(python, [path.join(show, 'relay.py'), String(port)], { stdio: 'ignore', env: { ...process.env, BROWSER: 'true' } });
  const { chromium } = await import('playwright-core');
  // Two browsers, as OBS and the operator's are: only the launcher connects them.
  const browsers = await Promise.all([0, 1].map(() => chromium.launch({ executablePath: process.env.NOACG_BROWSER || undefined })));
  try {
    const base = `http://localhost:${port}`;
    for (let i = 0; i < 50 && !(await fetch(`${base}/relay/ping`).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 100));
    const source = await browsers[0].newPage();
    await source.goto(outcome.sources[0].url.replace('http://localhost:8787', base));
    const panel = await browsers[1].newPage();
    await panel.goto(`${base}/controller.html`);
    const onAir = () => source.evaluate(() => {
      const name = document.getElementById('f0');
      return name.textContent.trim() === 'Anna' && name.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    });
    assert.equal(await onAir(), false, 'nothing is on before the operator takes it');
    await panel.click('#v-take');
    for (let i = 0; i < 50 && !(await onAir()); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(await onAir(), true, 'the cue the sheet gave is on after Take');
    const title = () => source.evaluate(() => document.getElementById('f1').textContent);
    assert.equal(await title(), 'Presenter | 2021', 'the file somebody edited, not the package\'s first copy');
    await fs.writeFile(titles, 'Title,Since\nEditor,2022\n');
    await panel.click('#v-update');
    for (let i = 0; i < 50 && !(await title()).startsWith('Editor'); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(await title(), 'Editor | 2022', 'Update reads the file again');
    // Nothing is written under a running show.
    const during = await run(['pack', file, '--out', show, '--json']);
    assert.notEqual(during.code, 0);
    assert.match(during.stdout + during.stderr, /launcher in .* is running/);
  } finally {
    await Promise.all(browsers.map((b) => b.close()));
    relay.kill();
  }
});

test('a third-party OGraf package is inspected and driven in the OGraf host', { skip }, async () => {
  // The repo's hand-written fixture (e2e/fixtures/ograf/scorebug-demo): not a NoaCG template -
  // semantic keys, two custom actions, two steps. `noacg validate` must mount it in the host
  // and drive load / update / every action / play / stop with 2xx ReturnPayloads.
  const fixture = path.join(here, '..', '..', 'e2e', 'fixtures', 'ograf', 'scorebug-demo');
  const v = await run(['validate', fixture, '--json']);
  const vj = JSON.parse(v.stdout);
  assert.equal(vj.ok, true, `validate not ok: ${JSON.stringify(vj.errors)}`);
  assert.equal(v.code, 0);
  assert.ok(Array.isArray(vj.steps) && vj.steps.length >= 6, `expected the host steps, got ${JSON.stringify(vj.steps)}`);
  assert.ok(vj.steps.every((s) => s.statusCode < 400), `a host step failed: ${JSON.stringify(vj.steps)}`);
  assert.equal(vj.contract.descriptors.length, 5);
  assert.equal(vj.contract.buttons.length, 2);
  const i = await run(['inspect', fixture, '--json']);
  assert.equal(i.code, 0, i.stderr);
  assert.equal(JSON.parse(i.stdout).inspection.descriptors.length, 5);
});

test('one of ours whose graphic.mjs was changed by hand is checked as it is, and says so', { skip }, async () => {
  const pkg = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-smoke-')), 'strap');
  assert.equal((await run(['scaffold', '--type', 'lower-third', '--design', 'neutral', '--name', 'Strap', '--out', pkg])).code, 0);
  const at = path.join(pkg, 'strap.ograf.json');
  const manifest = JSON.parse(await fs.readFile(at, 'utf8'));
  manifest.v_noacg.componentHash = 'of another script';
  await fs.writeFile(at, JSON.stringify(manifest));
  const component = await fs.readFile(path.join(pkg, 'graphic.mjs'), 'utf8');
  const v = await run(['validate', pkg, '--json']);
  assert.match(JSON.parse(v.stdout).warnings[0], /changed by hand/, v.stderr);
  assert.equal(await fs.readFile(path.join(pkg, 'graphic.mjs'), 'utf8'), component);
});

test('preview: a real scaffold plays from its own generated panel and keeps its place through an edit, a selection, a tuned value and a validate', { skip }, async (t) => {
  const { closeBrowser, launchBrowser } = await import('../dist/browser.js');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-smoke-'));
  const pkg = path.join(dir, 'football-scoreboard');
  // The preview's record goes in the config folder; keep this run's out of the person's own.
  const env = { APPDATA: dir, XDG_CONFIG_HOME: dir, HOME: dir, USERPROFILE: dir };
  assert.equal((await run(['scaffold', '--type', 'scoreboard', '--design', 'neutral', '--name', 'Football scoreboard', '--out', pkg])).code, 0);
  const started = await run(['preview', pkg, '--port', '0', '--json'], env);
  assert.equal(started.code, 0, started.stderr);
  const { url } = JSON.parse(started.stdout);
  t.after(async () => {
    await run(['preview', 'stop', pkg], env);
    await closeBrowser();
  });

  const page = await (await launchBrowser()).newPage({ viewport: { width: 1280, height: 900 } });
  const failures = [];
  page.on('pageerror', (e) => failures.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && failures.push(m.text()));
  await page.goto(url);
  const graphic = page.frameLocator('#graphic');
  const panel = page.frameLocator('#panel');
  const onAir = () => graphic.locator('body').evaluate(() => getComputedStyle(document.querySelector(NOACG_ANIM.root)).opacity === '1');
  const until = async (check, problem) => {
    const end = Date.now() + 8000;
    for (;;) {
      if (await check().catch(() => false)) return;
      if (Date.now() > end) throw new Error(problem);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };

  // The panel found the graphic, as it does on air: same origin, one BroadcastChannel.
  await panel.getByText(/^connected: spx-control-/).waitFor();
  assert.equal(await onAir(), false, 'off air until Play');
  // What an agent reads: the real runtime's own state, off air and then on.
  const status = async () => JSON.parse((await run(['preview', 'status', pkg, '--json'], env)).stdout);
  await until(async () => (await status()).onAir === false, 'status did not say the graphic is off air');
  await panel.getByRole('button', { name: /Play/ }).click();
  await until(onAir, 'Play did not put the graphic on air');
  await until(async () => (await status()).onAir === true, 'status did not say the graphic is on air');
  // A click on a field's element is that field, by the name the operator knows it by.
  const fieldId = Object.keys((await status()).fields)[0];
  await graphic.locator(`#${fieldId}`).click({ force: true });
  await until(async () => (await status()).selected?.field?.id === fieldId, 'the clicked field did not reach status');
  const picked = (await status()).selected;
  assert.ok(picked.field.title.length > 0 && picked.selector === `#${fieldId}`, JSON.stringify(picked));
  await page.locator('#selected').click();
  await until(async () => (await status()).selected === null, 'the selection was not cleared');

  // A button the type's own machine declares moves the graphic.
  const before = await graphic.locator('body').innerText();
  const custom = panel.locator('button:visible:enabled').filter({ hasNotText: /Play|Stop|Update|Next/ }).first();
  const label = (await custom.innerText()).trim();
  await custom.click();
  await until(async () => (await graphic.locator('body').innerText()) !== before, `pressing "${label}" changed nothing`);
  const after = await graphic.locator('body').innerText();

  // An edit: the new rule is showing, and the graphic is where it was.
  const cssPath = path.join(pkg, 'css', 'template.css');
  await fs.writeFile(cssPath, `${await fs.readFile(cssPath, 'utf8')}\nbody { letter-spacing: 3px; }\n`);
  await until(() => graphic.locator('body').evaluate((el) => getComputedStyle(el).letterSpacing === '3px'), 'the edit did not show');
  await until(onAir, 'the graphic came back off air after the edit');
  await until(async () => (await graphic.locator('body').innerText()) === after, `the graphic lost "${label}" in the reload`);
  await page.locator('#edited').waitFor({ state: 'visible' });

  // Tuned from the page: a real scaffold's own contract, written to its own stylesheet. The
  // validate below then checks the tuned file, which is what a save would send.
  await page.locator('[data-tab="tune"]').click();
  assert.ok((await page.locator('#tune-rows .row code').allTextContents()).includes('--accent'), 'the contract\'s accent has a row');
  const size = page.locator('[data-key="scale:box"]');
  const tunedTo = String(Number(await size.inputValue()) + 0.2);
  await size.fill(tunedTo);
  await size.blur();
  await until(async () => new RegExp(`--scale:\\s*${tunedTo.replace('.', '\\.')};`).test(await fs.readFile(cssPath, 'utf8')), 'the tuned size did not reach css/template.css');
  await until(onAir, 'tuning took the graphic off air');
  await page.locator('[data-tab="controls"]').click();
  const tuned = (await status()).tuned;
  assert.deepEqual(tuned.map((change) => [change.name, change.file, change.to]), [['--scale', 'css/template.css', tunedTo]], 'status names what was tuned');

  // A validate rewrites the panel: it reloads, the mark clears, and the graphic is still where it was.
  const v = await run(['validate', pkg, '--json']);
  assert.equal(JSON.parse(v.stdout).ok, true, v.stdout.slice(0, 2000));
  await page.locator('#edited').waitFor({ state: 'hidden' });
  await panel.getByText(/^connected: spx-control-/).waitFor();
  await until(onAir, 'the graphic came back off air after validate');
  await until(async () => (await graphic.locator('body').innerText()) === after, 'the graphic lost its place after validate');
  assert.deepEqual(failures, [], 'nothing failed in the console');
});

test('profile favourite copies a library graphic into a new folder that validates', { skip }, async () => {
  // docs/work-specs/account-style-profile/spec.md AC-2. The deployment's profile door needs an
  // account, so a local stand-in answers it with a real stored template (the bridge's own read of a
  // scaffold) and passes every other request to the bridge under test, which does the export.
  const { closeBrowser } = await import('../dist/browser.js');
  const { BridgeClient } = await import('../dist/bridgeClient.js');
  const { zipDirectory } = await import('../dist/workspace.js');
  const http = await import('node:http');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-smoke-'));
  const source = path.join(dir, 'winner');
  assert.equal((await run(['scaffold', '--type', 'lower-third', '--name', 'Winner card', '--out', source])).code, 0);
  const bridge = await BridgeClient.connect();
  const read = await bridge.readPackage(await zipDirectory(source), 'winner.zip').finally(() => bridge.close());
  const template = read.imported?.template;
  assert.ok(template, 'the bridge read the scaffold back as a template');
  const graphic = { id: '11111111-2222-4333-8444-555555555555', name: 'Winner card', type: 'lower-third', note: 'keep the gold edge' };
  const server = http.createServer(async (req, res) => {
    if (req.url.startsWith('/api/me/profile')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ graphic, template }));
    }
    const upstream = await fetch(`${url}${req.url}`, { headers: { accept: req.headers.accept ?? '*/*' } });
    res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream' });
    res.end(Buffer.from(await upstream.arrayBuffer()));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const env = { NOACG_URL: `http://127.0.0.1:${server.address().port}`, NOACG_AGENT_KEY: `noacg_ak_${'ab'.repeat(32)}` };
    const out = path.join(dir, 'second-place');
    const copied = await run(['profile', 'favourite', 'Winner card', '--out', out, '--json'], env);
    assert.equal(copied.code, 0, copied.stdout + copied.stderr);
    assert.equal(JSON.parse(copied.stdout).favourite.note, 'keep the gold edge');
    const v = await run(['validate', out, '--json', '--no-bench']);
    assert.equal(v.code, 0, `the copy validates: ${v.stdout}`);
    // A second copy into the same folder is refused rather than written over.
    assert.notEqual((await run(['profile', 'favourite', 'Winner card', '--out', out], env)).code, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    // The bridge above ran in this process, so its browser would keep the test run from ending.
    await closeBrowser();
  }
});

test('a type without a neutral start is refused in one plain sentence (#4240)', { skip }, async () => {
  const r = await run(['scaffold', '--type', 'ticker', '--design', 'neutral', '--out', path.join(os.tmpdir(), `noacg-no-neutral-${process.pid}`)]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /^noacg: The "ticker" type has no neutral scaffold\. Start from one of its designs instead: [\w, ]+\.\n$/);
});
