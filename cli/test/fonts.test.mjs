// `noacg fonts add` against a local fixture of Google's two doors (the google/fonts repository
// for the licence, the css2 API for the files), so the test needs no network. The live path -
// a real family into a scaffold, then validate - is in smoke.test.mjs.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';

import { addGoogleFont } from '../dist/commands/fonts.js';
import { slantedWeights, declaresFamily, FontRefused, parseMetadata } from '../dist/googleFonts.js';
import { UsageError } from '../dist/output.js';

const exec = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, '..', 'dist', 'index.js');

const REPO = 'https://raw.githubusercontent.com/google/fonts/main';

const OFL = `Copyright 2018 The Lexend Project Authors (https://github.com/googlefonts/lexend), with Reserved Font Name "RevReading Lexend".

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://scripts.sil.org/OFL

SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide development of collaborative font projects.
`;

const metadata = ({ name = 'Lexend', license = 'OFL', variable = true, weights = [400] } = {}) => `name: "${name}"
designer: "Someone"
license: "${license}"
category: "SANS_SERIF"
${weights.map((w) => `fonts {
  name: "${name}"
  style: "normal"
  weight: ${w}
  copyright: "Copyright 2019 The ${name} Project Authors"
}
fonts {
  name: "${name}"
  style: "italic"
  weight: ${w + 50}
}`).join('\n')}
subsets: "latin"
${variable ? 'axes {\n  tag: "wght"\n  min_value: 100.0\n  max_value: 900.0\n}' : ''}
`;

const face = (subset, weight, file) => `/* ${subset} */
@font-face {
  font-family: 'Lexend';
  font-style: normal;
  font-weight: ${weight};
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/lexend/v26/${file}.woff2) format('woff2');
  unicode-range: U+0000-00FF;
}`;

/** A fetch that answers from `routes` (url -> string | Uint8Array) and 404s everything else,
 *  recording what was asked. */
function fixture(routes) {
  const asked = [];
  const fetchFn = async (url, init) => {
    asked.push({ url, ua: init?.headers?.['User-Agent'] });
    const body = routes[url];
    if (body === undefined) return { ok: false, status: 404, text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) };
    return {
      ok: true,
      status: 200,
      text: async () => String(body),
      arrayBuffer: async () => (typeof body === 'string' ? new TextEncoder().encode(body) : body).buffer,
    };
  };
  return { fetchFn, asked };
}

const css2 = (family, axis) => `https://fonts.googleapis.com/css2?family=${family}:wght@${axis}&display=swap`;

function lexendRoutes(meta = metadata()) {
  return {
    [`${REPO}/ofl/lexend/METADATA.pb`]: meta,
    [`${REPO}/ofl/lexend/OFL.txt`]: OFL,
    [css2('Lexend', '100..900')]: [face('vietnamese', '100 900', 'vi'), face('latin-ext', '100 900', 'ext'), face('latin', '100 900', 'lat')].join('\n'),
    'https://fonts.gstatic.com/s/lexend/v26/lat.woff2': new Uint8Array([1, 2, 3]),
    'https://fonts.gstatic.com/s/lexend/v26/ext.woff2': new Uint8Array([4, 5]),
    'https://fonts.gstatic.com/s/lexend/v26/vi.woff2': new Uint8Array([6]),
  };
}

/** A package folder with the contract's css/template.css, or (`root`) a stylesheet at the root. */
async function packageDir({ root = false } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-fonts-'));
  if (!root) await fs.mkdir(path.join(dir, 'css'));
  await fs.writeFile(path.join(dir, root ? 'template.css' : 'css/template.css'), ':root { --font-heading: Arial, sans-serif; }\n');
  return dir;
}

async function listFiles(dir) {
  return (await fs.readdir(dir, { recursive: true })).map((f) => f.split(path.sep).join('/')).sort();
}

test('fonts add writes the latin files, the licence beside them, and the licence and @font-face rules into template.css', async () => {
  const dir = await packageDir();
  const { fetchFn, asked } = fixture(lexendRoutes());
  const plan = await addGoogleFont('lexend', dir, fetchFn);

  assert.equal(plan.family, 'Lexend', "Google's spelling, not the typed one");
  assert.equal(plan.stack, '"Lexend", Arial, sans-serif');
  assert.deepEqual(await listFiles(dir), ['css', 'css/template.css', 'fonts', 'fonts/lexend-OFL.txt', 'fonts/lexend-latin-ext.woff2', 'fonts/lexend-latin.woff2']);
  assert.deepEqual([...(await fs.readFile(path.join(dir, 'fonts/lexend-latin.woff2')))], [1, 2, 3]);
  assert.equal(await fs.readFile(path.join(dir, 'fonts/lexend-OFL.txt'), 'utf8'), OFL);

  assert.equal(plan.stylesheet, 'css/template.css');
  const css = await fs.readFile(path.join(dir, 'css/template.css'), 'utf8');
  assert.ok(css.startsWith(':root { --font-heading: Arial, sans-serif; }'), 'the existing CSS is kept, first');
  // The full licence travels in the CSS: the studio keeps only binary assets, so the .txt never
  // reaches a save or an export.
  assert.ok(css.includes('SIL OPEN FONT LICENSE Version 1.1'), 'the licence text is in template.css');
  assert.ok(css.includes('Copyright 2019 The Lexend Project Authors'), 'the copyright line is in template.css');
  // The licence text names its own web page, so the check is on what the stylesheet LOADS.
  assert.doesNotMatch(css, /url\(\s*["']?(?:https?:)?\/\//, 'nothing links to the network');
  assert.ok(!css.includes('/vi.woff2') && !css.includes('vietnamese'), 'only latin and latin-ext are kept');
  // css/template.css reaches the package root through ../, as a scaffold's own rules do.
  assert.ok(css.includes('url("../fonts/lexend-latin.woff2") format("woff2")'));
  assert.ok(css.includes('url("../fonts/lexend-latin-ext.woff2") format("woff2")'));
  assert.match(css, /font-weight: 100 900;/);
  // The form the studio reads an imported face back by (src/model/fonts.ts importedFontFamilies).
  const imported = [...css.matchAll(/\/\* Imported font[^*]*\*\/\s*@font-face\s*\{[^}]*?font-family:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(imported, ['Lexend', 'Lexend']);
  assert.ok(declaresFamily(css, 'Lexend'));

  // The licence is checked before any font file is asked for, and the files are asked as a browser.
  const firstFile = asked.findIndex((a) => a.url.includes('gstatic'));
  assert.ok(asked.findIndex((a) => a.url.endsWith('OFL.txt')) < firstFile);
  assert.match(asked.find((a) => a.url.includes('googleapis')).ua, /Chrome/);
});

test('a stylesheet at the package root reaches fonts/ directly', async () => {
  const dir = await packageDir({ root: true });
  const plan = await addGoogleFont('Lexend', dir, fixture(lexendRoutes()).fetchFn);
  assert.equal(plan.stylesheet, 'template.css');
  assert.ok((await fs.readFile(path.join(dir, 'template.css'), 'utf8')).includes('url("fonts/lexend-latin.woff2")'));
});

test('a static family asks for its upright weights and names a file per weight', async () => {
  const dir = await packageDir();
  const routes = {
    [`${REPO}/ofl/lexend/METADATA.pb`]: metadata({ variable: false, weights: [400, 700] }),
    [`${REPO}/ofl/lexend/OFL.txt`]: OFL,
    [css2('Lexend', '400;700')]: [face('latin', '400', 'a'), face('latin', '700', 'b')].join('\n'),
    'https://fonts.gstatic.com/s/lexend/v26/a.woff2': new Uint8Array([1]),
    'https://fonts.gstatic.com/s/lexend/v26/b.woff2': new Uint8Array([2]),
  };
  await addGoogleFont('Lexend', dir, fixture(routes).fetchFn);
  assert.deepEqual((await listFiles(dir)).filter((f) => f.endsWith('.woff2')), ['fonts/lexend-400-latin.woff2', 'fonts/lexend-700-latin.woff2']);
});

test('a drawing with a slanted text brings that face beside every upright one', async () => {
  const dir = await packageDir();
  await fs.writeFile(path.join(dir, 'template.html'), `<text font-family="'Lexend', Arial"><tspan font-weight="700">A</tspan><tspan font-weight="800" font-style="italic">B</tspan></text>`);
  const slanted = face('latin', '750', 'c').replace('font-style: normal', 'font-style: italic');
  const routes = {
    [`${REPO}/ofl/lexend/METADATA.pb`]: metadata({ variable: false, weights: [400, 700] }),
    [`${REPO}/ofl/lexend/OFL.txt`]: OFL,
    'https://fonts.googleapis.com/css2?family=Lexend:ital,wght@0,400;0,700;1,750&display=swap': [face('latin', '400', 'a'), face('latin', '700', 'b'), slanted].join('\n'),
    ...Object.fromEntries(['a', 'b', 'c'].map((n, i) => [`https://fonts.gstatic.com/s/lexend/v26/${n}.woff2`, new Uint8Array([i])])),
  };
  const { css } = await addGoogleFont('Lexend', dir, fixture(routes).fetchFn);
  assert.deepEqual((await listFiles(dir)).filter((f) => f.endsWith('.woff2')), ['fonts/lexend-400-latin.woff2', 'fonts/lexend-700-latin.woff2', 'fonts/lexend-750-italic-latin.woff2']);
  assert.match(css, /font-style: italic;\n {2}font-weight: 750;[^}]*lexend-750-italic-latin/);
});

test('slantedWeights reads a slant off the text, its runs, its group and its style', () => {
  const of = (html) => slantedWeights(html, 'roboto mono');
  assert.deepEqual(of(`<text font-family="&quot;Roboto Mono&quot;, x" font-weight="bold">a<tspan font-style="oblique">b</tspan></text>`), [700]);
  assert.deepEqual(of(`<g font-weight="900" style="font-style: italic"><text style="font-family:'Roboto Mono'">a</text></g><text font-family="Roboto Mono">b</text>`), [900]);
  assert.deepEqual(of(`<text font-family="Roboto Mono"><tspan font-style="italic" font-family="Inter">a</tspan><tspan>b</tspan></text>`), []);
  assert.deepEqual(of(`<text font-family="Roboto Mono"><!-- was <tspan font-style="italic">a</tspan> </text> --><tspan font-weight="300" font-style="italic">b</tspan></text>`), [300]);
});

test('parseMetadata reads the licence, the wght axis and only the upright weights', () => {
  const meta = parseMetadata(metadata({ variable: false, weights: [400, 700] }));
  assert.equal(meta.license, 'OFL');
  assert.equal(meta.wght, undefined);
  assert.deepEqual(meta.weights, [400, 700]);
  assert.deepEqual(parseMetadata(metadata()).wght, [100, 900]);
});

/** Each refusal: exit-1 class, a reason, and nothing written. */
const refusals = [
  ['a family Google does not have under an open licence it can check', {}, /cannot be checked/],
  ['a METADATA whose licence is not the folder\'s', { [`${REPO}/ofl/lexend/METADATA.pb`]: metadata({ license: 'UFL' }) }, /says its licence is "UFL"/],
  ['a licence file that will not download', { [`${REPO}/ofl/lexend/METADATA.pb`]: metadata() }, /licence file .* could not be downloaded/],
  ['a name that is not the family Google has', { [`${REPO}/ofl/lexend/METADATA.pb`]: metadata({ name: 'Lex End' }) }, /called "Lex End"/],
];
for (const [what, routes, reason] of refusals) {
  test(`fonts add refuses ${what}, and writes nothing`, async () => {
    const dir = await packageDir();
    const before = await fs.readFile(path.join(dir, 'css/template.css'), 'utf8');
    await assert.rejects(addGoogleFont('Lexend', dir, fixture(routes).fetchFn), (e) => e instanceof FontRefused && reason.test(e.message));
    assert.deepEqual(await listFiles(dir), ['css', 'css/template.css'], 'no fonts/ folder, no file');
    assert.equal(await fs.readFile(path.join(dir, 'css/template.css'), 'utf8'), before);
  });
}

test('a network that fails is a refusal naming the host, with nothing written', async () => {
  const dir = await packageDir();
  const down = async () => {
    throw new TypeError('fetch failed');
  };
  await assert.rejects(addGoogleFont('Lexend', dir, down), (e) => e instanceof FontRefused && /raw\.githubusercontent\.com could not be reached/.test(e.message));
  assert.deepEqual(await listFiles(dir), ['css', 'css/template.css']);
});

test('fonts add refuses a family template.css already declares, and a folder that is not a package', async () => {
  const dir = await packageDir();
  const { fetchFn } = fixture(lexendRoutes());
  await addGoogleFont('Lexend', dir, fetchFn);
  const css = await fs.readFile(path.join(dir, 'css/template.css'), 'utf8');
  await assert.rejects(addGoogleFont('Lexend', dir, fetchFn), FontRefused);
  assert.equal(await fs.readFile(path.join(dir, 'css/template.css'), 'utf8'), css, 'a second run changes nothing');

  const empty = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-fonts-empty-'));
  await assert.rejects(addGoogleFont('Lexend', empty, fetchFn), UsageError);
});

async function run(args) {
  try {
    const { stdout, stderr } = await exec(process.execPath, [cli, ...args], { env: { ...process.env, NOACG_URL: 'http://127.0.0.1:1' } });
    return { code: 0, stdout, stderr };
  } catch (e) {
    return { code: e.code ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

test('--help lists fonts, and fonts --help prints both of its forms', async () => {
  const all = await run(['--help']);
  assert.match(all.stdout, /^ {2}fonts {2,}/m);
  assert.match(all.stdout, /^ {2}fonts add "<family>" <dir>/m);
  const own = await run(['fonts', '--help']);
  assert.equal(own.code, 0);
  assert.match(own.stdout, /Usage: noacg fonts/);
  assert.match(own.stdout, /fonts add "<family>" <dir>/);
  assert.match(own.stdout, /licence/);
});

test('fonts add with an unquoted family is a usage error that shows the quoting', async () => {
  const r = await run(['fonts', 'add', 'Space', 'Mono', './pkg']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /noacg fonts add "Space Mono" \.\/my-graphic/);
  const bad = await run(['fonts', 'remove', 'Lexend']);
  assert.equal(bad.code, 2);
});
