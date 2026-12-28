// gate: factory
// needs: browser
// guards: src/validation/textRoom.ts
//
// HOW MUCH TEXT EACH FIELD TAKES, measured on hand-made graphics whose answer is known: a panel
// that widens, one that wraps, a fixed one that cuts, a line that runs off the screen, and one
// that shrinks below reading size. Only lost text is a warning; how the text is taken is a report,
// because a fixed panel and one that follows its text are both good designs.
//
//   node --test scripts/text-room.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';

const SPECS = [{ entry: fileURLToPath(new URL('../src/validation/textRoom.ts', import.meta.url)), globalName: 'NOACG_ROOM' }];

/** A one-field graphic: `css` styles the panel (.p) and its line (#f0). */
const graphic = (css, { title = 'Headline', value = 'Harbour opens', js = '', after = '', wrap = '', next = '', play = '' } = {}) => ({
  name: 'Room',
  type: 'lower-third',
  resolution: { width: 1920, height: 1080 },
  fps: 25,
  html: `<!DOCTYPE html><html><head><link rel="stylesheet" href="css/template.css"></head><body><div class="p"><div class="${wrap}"><span id="f0">${value}</span></div>${after}</div><script src="js/template.js"></script></body></html>`,
  css: `body{margin:0;font:40px sans-serif}.p{position:absolute;left:120px;top:800px;background:#123;color:#fff}#f0{display:block}${css}`,
  js: `function play(){${play}}function stop(){}function next(){${next}}function update(d){var v=JSON.parse(d);document.getElementById('f0').textContent=v.f0;${js}}`,
  fields: [{ field: 'f0', ftype: 'textfield', title, value }],
  assets: [],
});

const CASES = {
  widens: graphic('.p{white-space:nowrap;font-size:20px}'),
  wraps: graphic('.p{width:500px}'),
  cuts: graphic('.p{width:420px;overflow:hidden;white-space:nowrap}'),
  runsOff: graphic('.p{white-space:nowrap;font-size:70px}'),
  shrinks: graphic('.p{width:330px;white-space:nowrap}', {
    value: 'Harbour tunnel opens',
    js: "var e=document.getElementById('f0');e.style.fontSize='';e.style.fontSize=Math.min(40,40*320/Math.max(1,e.scrollWidth))+'px';",
  }),
  // The score is another line, though no text field.
  besideScore: graphic('.p{white-space:nowrap;width:1500px}.s{position:absolute;left:400px;top:0}', { title: 'Home team', value: 'Turku', after: '<b class="s">3</b>' }),
  hiddenNeighbour: graphic('.p{white-space:nowrap;width:1700px;font-size:20px}.s{position:absolute;left:400px;top:0;opacity:0}', { after: '<b class="s">Next line</b>' }),
  // Holds 34 characters, and a long real name has 38: between two of the lengths climbed.
  between: graphic('.p{font-family:monospace;width:34ch;overflow:hidden;white-space:nowrap}', { title: 'Name', value: 'Alex Kim' }),
  slidesIn: graphic('.p{width:600px;animation:in .8s}@keyframes in{from{left:-2000px}}'),
  empty: graphic('.p{width:300px;height:50px;overflow:hidden;white-space:nowrap}', { title: 'Subtitle', value: '' }),
  clipPath: graphic('.p{width:420px;white-space:nowrap;clip-path:inset(0)}'),
  figure: graphic('.p{width:230px;overflow:hidden;white-space:nowrap}', { title: 'Date', value: '2026-12-22' }),
  vanishes: graphic('.p{width:900px}', { js: "document.getElementById('f0').style.display=v.f0.length>20?'none':'block';" }),
  spills: graphic('.p{width:420px;white-space:nowrap}'),
  secondStep: { ...graphic('.p{width:300px;overflow:hidden;white-space:nowrap}#f0{display:none}.two #f0{display:block}', { next: "document.body.classList.add('two')" }), settings: { steps: '2' } },
  parked: { ...graphic('.p{width:300px;height:50px;overflow:hidden;white-space:nowrap}#f0{transform:translateY(60px)}.two #f0{transform:none}', { next: "document.body.classList.add('two')" }), settings: { steps: '2' } },
  throws: graphic('.p{width:900px}', { title: 'Kick-off', value: 'at 19:30', js: "v.f0.split(':')[1].padStart(2,'0');" }),
  fourK: { ...graphic('.p{width:660px;white-space:nowrap;font-size:60px}', { value: 'Harbour tunnel opens', js: "var e=document.getElementById('f0');e.style.fontSize='';e.style.fontSize=Math.min(60,60*640/Math.max(1,e.scrollWidth))+'px';" }), resolution: { width: 3840, height: 2160 } },
  tilted: graphic('.p{width:600px;transform:rotate(-5deg)}'),
  reachesOut: graphic('.p{width:1700px}.c{width:300px;overflow:hidden}#f0{position:absolute;white-space:nowrap;font-size:20px}', { wrap: 'c' }),
  // Cards that leave the air by themselves: on a timer, in one timeline, and a line that takes turns.
  clears: graphic('.p{width:900px;opacity:0}', { play: "gsap.killTweensOf('.p');gsap.fromTo('.p',{opacity:0},{opacity:1,duration:.5});gsap.delayedCall(2,gsap.to,['.p',{opacity:0,duration:.3}]);" }),
  clearsInOne: graphic('.p{width:420px;overflow:hidden;white-space:nowrap;opacity:0}', { play: "gsap.timeline().fromTo('.p',{opacity:0,x:-300},{opacity:1,x:0,duration:.6}).to('.p',{opacity:0,duration:.4},'+=2.5');" }),
  takesTurns: graphic('.p{width:900px}#f0{opacity:0}', { play: "gsap.timeline({repeat:-1}).set('#f0',{opacity:0}).set('#f0',{opacity:1},4).set({},{},6);" }),
  tag: graphic('.p{width:200px;overflow:hidden;white-space:nowrap}', { title: 'Team tag', value: 'TPS' }),
};

test('a line that no step shows costs the time budget at most', async () => {
  await withBundledPage(SPECS, async (page) => {
    const got = await page.evaluate(async (template) => {
      const from = Date.now();
      const rooms = await window.NOACG_ROOM.measureTextRoom(template, 20);
      return { ms: Date.now() - from, line: window.NOACG_ROOM.textRoomLine(rooms[0]) };
    }, { ...graphic('#f0{display:none}'), settings: { steps: '60' } });
    assert.ok(got.ms < 20_000, `took ${got.ms} ms`);
    assert.match(got.line, /not measured, the graphic took too long/);
  });
});

test('each field says how much text it takes, and what the design does with more', async (t) => {
  await withBundledPage(SPECS, async (page) => {
    const got = await page.evaluate(async (cases) => {
      const out = {};
      for (const [name, template] of Object.entries(cases)) {
        const rooms = await window.NOACG_ROOM.measureTextRoom(template, 20);
        out[name] = { room: rooms[0], line: rooms.map(window.NOACG_ROOM.textRoomLine)[0], warned: window.NOACG_ROOM.textRoomWarnings(template, rooms).map((w) => w.rule) };
      }
      return out;
    }, CASES);
    await t.test('a panel that follows its text and one that wraps it are reported, never warned about', () => {
      assert.deepEqual([got.widens.room.takes, got.widens.warned], [['wider panel'], []]);
      assert.equal(got.wraps.room.takes.at(-1), 'more rows');
      assert.equal(got.wraps.room.limit, undefined);
      // Nothing past 120 characters was tried, so nothing is said about it.
      assert.match(got.wraps.line, /^Headline: at least 120 characters, the longest measured; on the way there it .*takes more rows/);
      assert.deepEqual(got.wraps.warned, []);
    });
    await t.test('lost text is a warning that names the length', () => {
      assert.deepEqual([got.cuts.room.limit, got.cuts.warned], ['cut', ['text-room']]);
      assert.ok(got.cuts.room.holds >= 8 && got.cuts.room.holds <= 24, `held ${got.cuts.room.holds}`);
      assert.equal(got.runsOff.room.limit, 'off screen');
    });
    await t.test('text set too small to read is lost text too', () => {
      assert.deepEqual([got.shrinks.room.limit, got.shrinks.warned], ['too small', ['text-room']]);
      assert.ok(got.shrinks.room.smallestPx >= 20);
      assert.match(got.shrinks.line, /gets smaller \(\d+ px down to \d+ px\); past that it is set too small to read/);
    });
    await t.test('every other line counts, seen or not at all', () => {
      assert.deepEqual([got.besideScore.room.limit, got.besideScore.warned], ['on other text', ['text-room']]);
      assert.equal(got.hiddenNeighbour.room.limit, undefined);
    });
    await t.test('the length the field will get is tried itself', () => {
      assert.deepEqual([got.between.room.holds, got.between.warned], [32, ['text-room']]);
    });
    await t.test('a line is measured where it comes to rest, at the step that shows it', () => {
      assert.ok(got.slidesIn.room.holds >= 120, got.slidesIn.line);
      assert.deepEqual([got.secondStep.room.limit, got.secondStep.warned], ['cut', ['text-room']]);
      assert.deepEqual([got.parked.room.unmeasured, got.parked.room.limit], [undefined, 'cut']);
    });
    await t.test('a card that leaves the air by itself is measured while it stands', () => {
      assert.deepEqual([got.clears.room.limit, got.clears.warned], [undefined, []], got.clears.line);
      assert.ok(got.clears.room.holds >= 120, got.clears.line);
      assert.deepEqual([got.clearsInOne.room.limit, got.clearsInOne.warned], ['cut', ['text-room']], got.clearsInOne.line);
      assert.deepEqual([got.takesTurns.room.unmeasured, got.takesTurns.room.limit], [undefined, undefined], got.takesTurns.line);
    });
    await t.test('an empty field is held against a short text', () => {
      assert.deepEqual([got.empty.room.limit, got.empty.warned], ['cut', ['text-room']]);
    });
    await t.test('text lost without an overflow is lost: a clip-path, a hidden line, a panel overrun', () => {
      assert.equal(got.clipPath.room.limit, 'cut');
      assert.equal(got.vanishes.room.limit, 'gone');
      assert.equal(got.spills.room.limit, 'past its panel');
      assert.equal(got.reachesOut.room.limit, undefined, 'a box that does not hold the line does not cut it');
    });
    await t.test('a field that takes no ordinary words is said to be unmeasured, never warned about', () => {
      assert.match(got.figure.line, /^Date: not measured, a figure/);
      assert.match(got.throws.line, /^Kick-off: not measured, the graphic does not take/);
      assert.deepEqual([got.figure.warned, got.throws.warned], [[], []]);
    });
    await t.test('the type size is the drawn one, and its floor follows the frame', () => {
      assert.equal(got.tilted.room.drawnPx, 40);
      assert.equal(got.fourK.room.limit, 'too small');
      assert.ok(got.fourK.room.smallestPx >= 40, got.fourK.line);
    });
    await t.test('a short field is not asked for a sentence', () => {
      assert.deepEqual(got.tag.warned, []);
    });
  });
});
