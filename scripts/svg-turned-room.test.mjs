// gate: factory
// needs: browser
// guards: src/templates/importedDesign/runtime/svgFit.js, src/templates/importedDesign/svg.ts
//
// A TURNED LINE'S ROOM DOWNWARD IS READ IN ITS OWN FRAME (#1144).
//
// A strip label reading bottom to top wraps ACROSS the strip, so its room is the strip's width
// less the margins the designer drew, never the strip's length. And only what is RENDERED bounds
// that room: a shape in <defs> answers getBBox like any other, and must not collapse it.
//
//   node --test scripts/svg-turned-room.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
function constant(rel, name) {
  const m = new RegExp(`export const ${name} = (?:'([^']*)'|([0-9.]+));`).exec(readFileSync(root(rel), 'utf8'));
  if (!m) throw new Error(`${rel} declares no ${name}`);
  return m[1] ?? m[2];
}
const TOKENS = {
  PREFIX: constant('src/templates/importedDesign/shared.ts', 'PREFIX'),
  SVG_ALIGN_TOL: constant('src/templates/importedDesign/svg.ts', 'SVG_ALIGN_TOL'),
  SVG_LINE_HEIGHT: constant('src/templates/importedDesign/svg.ts', 'SVG_LINE_HEIGHT'),
  SVG_BACKPLATE_SHARE: constant('src/templates/importedDesign/svg.ts', 'SVG_BACKPLATE_SHARE'),
  PANEL_SAFE: constant('src/templates/importedDesign/svgLayout.ts', 'PANEL_SAFE'),
};
let FIT = readFileSync(root('src/templates/importedDesign/runtime/svgFit.js'), 'utf8').replace(/\r\n/g, '\n');
for (const [name, value] of Object.entries(TOKENS)) FIT = FIT.split(`__${name}__`).join(value);
assert.equal(/__[A-Z][A-Z0-9_]*__/.exec(FIT), null, 'every runtime token is filled');

// The strip is 120 wide and 1000 long; the label is turned a quarter turn, so its own "down" is the
// screen's right. Drawn against the strip's left edge, it keeps that small margin mirrored on its
// right, so the ceiling, not the centring, decides its room.
const page = (defs) => `<!doctype html><html><head><style>
  body{margin:0} .${TOKENS.PREFIX}-art svg{display:block;width:1000px;height:1000px}
</style></head><body><div class="${TOKENS.PREFIX}-box"><div class="${TOKENS.PREFIX}-art">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" font-family="sans-serif" fill="#fff">
  ${defs ? '<defs><rect id="ghost" x="90" y="600" width="20" height="150"/></defs>' : ''}
  <rect id="strip" x="0" y="0" width="120" height="1000" fill="#123"/>
  <text id="f1" transform="matrix(0 -1 1 0 30 800)" font-size="30">RESULTS LIVE</text>
</svg></div></div></body></html>`;

const browser = await chromium.launch();
test.after(() => browser.close());

async function roomOf(defs) {
  const p = await browser.newPage({ viewport: { width: 1000, height: 1000 } });
  await p.setContent(page(defs));
  await p.addScriptTag({ content: FIT });
  const out = await p.evaluate(() => {
    const el = document.getElementById('f1');
    window.svgRestAndMeasure();
    return { turned: window.svgTurned(el), height: window.svgFitRoom.f1.height, own: el.getBBox().height };
  });
  await p.close();
  return out;
}

test('a quarter-turned line wraps across its strip, never along it', async () => {
  const r = await roomOf(false);
  assert.equal(r.turned, true);
  assert.ok(r.height >= r.own, `room ${r.height} holds the line itself (${r.own})`);
  assert.ok(r.height < 120, `room ${r.height} is across the 120-unit strip, not along its length`);
});

test('a shape in <defs> lying where the wrap would go takes none of the room', async () => {
  assert.equal((await roomOf(true)).height, (await roomOf(false)).height);
});
