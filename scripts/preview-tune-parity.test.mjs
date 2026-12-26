// gate: build
// guards: cli/src/preview/tune.ts, cli/src/preview/motion.ts, src/blocks/motionPresets.ts, src/model/easings.ts, src/blocks/animData.ts, src/model/cssVars.ts, src/templates/shared/base.ts, src/model/themeTokens.ts
//
// THE PREVIEW'S TUNE CONTROLS READ THE STYLE CONTRACT AS THE STUDIO DOES
// (docs/work-specs/graphic-creator-in-claude-code/spec.md, decision 7 and AC-3).
//
// `noacg preview` offers a control for each custom property of a stylesheet's first `:root`
// block. The CLI cannot import the studio's reader (`listCssVariables`): `cli/` imports nothing
// from `src/`, and its licence depends on that split. So the CLI has a reader of its own, and
// this test is what keeps the two from drifting: the same names and the same values, in the same
// order, on the `:root` block every catalog design is built with (`rootVarsCss`), for every
// style family's tokens, and on the shapes a hand or an agent writes. It also holds the write:
// a value the CLI writes back is the value the studio then reads, and its colour helper formats
// as the studio's does.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function load(entry) {
  const bundle = await rolldown({ input: entry, platform: 'neutral', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  return import(`data:text/javascript;base64,${Buffer.from(output[0].code, 'utf8').toString('base64')}`);
}

const { listCssVariables, getCssVariable, parseCssColor, formatCssColor } = await load(path.join(projectRoot, 'src/model/cssVars.ts'));
const { rootVarsCss, zoneDecls } = await load(path.join(projectRoot, 'src/templates/shared/base.ts'));
const { FAMILY_TOKENS, TOKEN_VARS } = await load(path.join(projectRoot, 'src/model/themeTokens.ts'));
const { fontStack, fontById } = await load(path.join(projectRoot, 'src/model/fonts.ts'));
const { PLAIN_NAMES, readRootVars, writeRootVar, parseColor, formatColor, controlFor, readPlacement, writePlacement } = await load(path.join(projectRoot, 'cli/src/preview/tune.ts'));
const { MOTION_PRESETS } = await load(path.join(projectRoot, 'src/blocks/motionPresets.ts'));
const { EASINGS } = await load(path.join(projectRoot, 'src/model/easings.ts'));
const { parseAnimData, serializeAnimData } = await load(path.join(projectRoot, 'src/blocks/animData.ts'));
const { MOTIONS, EASES, pickMotion, putMotionText } = await load(path.join(projectRoot, 'cli/src/preview/motion.ts'));

/** A stylesheet that reads every theme token, so the block declares all of them. */
const readsEveryToken = `.x { ${Object.values(TOKEN_VARS).map((name, i) => `--r${i}: var(${name});`).join(' ')} }`;

const palettes = [
  { accent: '#f6a623', text: '#ffffff', textDim: 'rgba(183,188,196,0.95)', panel: 'rgba(12, 60, 110, 0.94)' },
  { accent: '#0cf', text: 'rgb(255, 255, 255)', textDim: '#b7bcc4f2', panel: '#101820' },
];
const sheets = [];
for (const [family, tokens] of Object.entries(FAMILY_TOKENS)) {
  for (const palette of palettes) {
    for (const fontId of ['inter', 'anton', 'oswald']) {
      const o = { palette, typeScale: 1, fontId };
      sheets.push([`${family}/${fontId}`, `${rootVarsCss(o, fontStack(fontById(fontId)), 1.4, { tokens, consumerCss: readsEveryToken })}\n\n${readsEveryToken}\n`]);
    }
  }
  sheets.push([`${family}/no type scale`, rootVarsCss({ palette: palettes[0], typeScale: 1, fontId: 'inter' }, '"Inter", Arial, sans-serif', 1, { typeScale: false })]);
}
// What a hand or an agent writes: one line, no last semicolon, a value on its own line, rules
// before the block, a second block, and none at all.
sheets.push(
  ['one line', ':root{--accent:#f00;--scale:1}'],
  ['no last semicolon', '.a { color: red; }\n:root {\n  --accent: #f00;\n  --gap: 12px\n}\n'],
  ['value on its own line', ':root {\n  --panel-shadow:\n    0 14px 40px rgba(0, 0, 0, 0.30);\n  --scale: 1;\n}'],
  ['two blocks', ':root { --a: 1; }\n.x { --b: 2; }\n:root { --c: 3; }'],
  ['no block', '.graphic { --a: 1; }'],
  ['empty', ''],
);

test('the preview reads the same names and values from :root as the studio, in the same order', () => {
  assert.ok(sheets.length >= 20, `${sheets.length} stylesheets`);
  let declared = 0;
  for (const [label, css] of sheets) {
    const studio = listCssVariables(css);
    declared += studio.length;
    assert.deepEqual(readRootVars(css).map(({ name, value }) => ({ name, value })), studio, label);
  }
  assert.ok(declared > 300, `${declared} declarations compared`);
});

test('every value a scaffold declares has a plain name, found by the comment the studio writes', () => {
  const css = rootVarsCss({ palette: palettes[0], typeScale: 1, fontId: 'inter' }, fontStack(fontById('inter')), 1, { tokens: Object.values(FAMILY_TOKENS)[0], consumerCss: readsEveryToken });
  const written = Object.fromEntries(readRootVars(css).map((v) => [v.name, v.label.replace(/\s*\([^()]*\)/g, '')]));
  assert.deepEqual(Object.fromEntries(Object.entries(PLAIN_NAMES).map(([name, { comment }]) => [name, comment])), written);
});

test('a value the preview writes is the value the studio then reads, and nothing else moves', () => {
  let written = 0;
  for (const [label, css] of sheets) {
    for (const { name, value } of listCssVariables(css)) {
      const control = controlFor(value);
      if (control.kind === 'text') {
        assert.equal(writeRootVar(css, name, 'anything'), null, `${label} --${name}: text is not written from the page`);
        continue;
      }
      const next = control.kind === 'color' ? 'rgba(1, 2, 3, 0.5)' : `${control.value + 1}${control.unit}`;
      const done = writeRootVar(css, name, next);
      assert.ok(done, `${label} --${name}`);
      assert.equal(getCssVariable(done.css, name), next, `${label} --${name}`);
      assert.deepEqual(listCssVariables(done.css).filter((v) => v.name !== name), listCssVariables(css).filter((v) => v.name !== name), `${label} --${name}: the others`);
      assert.equal(done.css.length - css.length, next.length - value.length, `${label} --${name}: only the value's own bytes`);
      written++;
    }
  }
  assert.ok(written > 100, `${written} writes checked`);
});

test('a colour is read and written back as the studio reads and writes it', () => {
  for (const value of ['#f6a623', '#0cf', '#b7bcc4f2', '#0cf8', 'rgb(255, 255, 255)', 'rgba(12, 60, 110, 0.94)', 'rgba(183,188,196,0.95)', 'rgb(12 60 110 / 50%)', 'rgb(100%, 0%, 50%)']) {
    const studio = parseCssColor(value);
    assert.deepEqual(parseColor(value), studio, value);
    assert.equal(formatColor(parseColor(value)), formatCssColor(studio), value);
  }
  for (const value of ['red', 'hsl(20 80% 50%)', '0 4px 12px rgba(0,0,0,.4)', 'var(--accent)', '#12345']) assert.equal(parseColor(value), null, value);
});

// The position pair (docs/work-specs/agent-live-preview/spec.md, AC-2) reads the anchor numbers
// the studio's zones write. Every zone, nudged either way, at two sizes: the pair is there, reads
// the nudged numbers, and a write lands on the number the studio would have written.
test('the preview reads every anchor zone the studio writes as a position pair', () => {
  for (const res of [{ width: 1920, height: 1080 }, { width: 1280, height: 720 }]) {
    for (const v of ['top', 'mid', 'bottom']) {
      for (const h of ['left', 'center', 'right']) {
        for (const nudge of [{ x: 0, y: 0 }, { x: -30, y: 45 }]) {
          const decls = zoneDecls(`${v}-${h}`, nudge, res);
          const css = `.lt {\n  position: absolute;\n${decls.map((d) => `  ${d.prop}: ${d.value};`).join('\n')}\n}\n`;
          const places = readPlacement(css, '.lt', res);
          const want = (axis) => decls.find((d) => d.value !== 'auto' && (axis === 'x' ? ['left', 'right'] : ['top', 'bottom']).includes(d.prop));
          assert.deepEqual(places.map((p) => `${p.prop}: ${p.prefix}${p.value}${p.suffix}`), ['x', 'y'].map((a) => `${want(a).prop}: ${want(a).value}`), `${v}-${h} ${JSON.stringify(nudge)}`);
          const moved = writePlacement(css, '.lt', res, 'x', places[0].value + 12).css;
          const again = zoneDecls(`${v}-${h}`, { x: nudge.x + (want('x').prop === 'right' ? -12 : 12), y: nudge.y }, res);
          assert.ok(moved.includes(`${want('x').prop}: ${again.find((d) => d.prop === want('x').prop).value};`), `${v}-${h}: a move is the studio's own nudge`);
        }
      }
    }
  }
});

// In and Out (cli/src/preview/motion.ts) are the studio's motion bank under the names of the way
// the graphic travels, so an exit that goes back down is "Slide down" there. The clips differ on
// purpose: the preview's end outside the element, so a shadow is not cut off at rest.
test('the In and Out animations move as the studio\'s own do, with the wizard\'s eases', () => {
  const travel = (from) => Object.fromEntries(Object.entries(from).filter(([prop]) => prop !== 'opacity' && prop !== 'clipPath'));
  const leaves = { fade: 'fade', rise: 'drop', drop: 'rise', 'slide-left': 'slide-right', 'slide-right': 'slide-left', 'wipe-left': 'wipe-right', 'wipe-right': 'wipe-left', pop: 'pop', zoom: 'zoom', blur: 'blur' };
  for (const preset of MOTION_PRESETS) {
    const enter = MOTIONS.find((m) => m.id === preset.id).in;
    assert.deepEqual([enter.duration, enter.ease, travel(enter.away)], [preset.in.duration, preset.in.ease, travel(preset.in.from)], `${preset.id} in`);
    const leave = MOTIONS.find((m) => m.id === leaves[preset.id]).out;
    assert.deepEqual([leave.duration, leave.ease, travel(leave.away)], [preset.out.duration, preset.out.ease, travel(preset.out.to)], `${preset.id} out`);
  }
  for (const ease of EASES) {
    const studio = EASINGS.find((e) => e.id === ease.id);
    assert.equal(ease.in, studio.gsapIn, ease.id);
    // An exit speeds up as it goes; the studio's own pairing for a smooth one is its `cubic`.
    if (ease.out) assert.equal(ease.out, ease.id === 'ease-out' ? EASINGS.find((e) => e.id === 'cubic').gsapOut : studio.gsapOut, ease.id);
    assert.equal(Boolean(ease.swing), studio.needs === 'displacement', ease.id);
  }
});

test('the studio reads the animation data the preview writes, and lays it out the same', () => {
  const step = (name, layers) => ({ name, duration: 0.5, ease: 'power2.out', layers });
  const data = { version: 2, root: '.lt', speed: 1, steps: [step('Enter', { '.panel': { scaleX: [{ time: 0, value: 0 }, { time: 0.5, value: 1 }] } }), step('Out', { '.panel': { opacity: [{ time: 0, value: 1 }, { time: 0.5, value: 0 }] } })] };
  const js = `var NOACG_ANIM = ${serializeAnimData(data)};\n`;
  const parts = [{ selector: '.panel', unit: true, text: 0, opacity: 1, move: true, clip: true, blur: true }, { selector: '#f0', unit: false, text: 9, opacity: 1, move: true, clip: true, blur: true }];
  let picked = 0;
  for (const phase of ['in', 'out']) {
    for (const motion of MOTIONS.filter((m) => m[phase])) {
      const { phases, text } = pickMotion(js, phase, { motion: motion.id }, parts);
      const next = putMotionText(js, phases, text);
      const read = parseAnimData(next);
      assert.ok(read, `${phase} ${motion.id}`);
      assert.equal(next, `var NOACG_ANIM = ${serializeAnimData(read)};\n`, `${phase} ${motion.id}`);
      picked++;
    }
  }
  assert.equal(picked, 21);
});
