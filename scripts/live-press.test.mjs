// guards: src/control/livePress.ts, src/control/graphicVerbs.ts, src/control/productionControllerHtml.ts
//
// THE LIVE-PRESS RULE (docs/work-specs/pinned-live-controls/spec.md "What a press does", #1727),
// run three times over: on the module the production page imports (graphicVerbs.ts), on the source
// the exported controller carries (`LIVE_PRESS_PAGE_JS`, evaluated in a context with nothing but
// the language's own globals), and on that source as the production build emits it (Vite's own
// rolldown, target es2017, minified). The same cases pass on all three, so the controller runs the
// production page's rule, not a copy of it. The pages' wiring is e2e/production-controls.spec.ts
// (the pinned block in the exported controller) and scripts/graphic-verbs.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mod = await import('../src/control/livePress.ts');

/** A page's script as the controller declares it: the factory, read out of a bare context. */
const fromPageJs = (js) => {
  const context = vm.createContext({});
  vm.runInContext(js, context);
  return context.createLivePress;
};

/** The module as the production build emits it: Vite's own rolldown, its target, minified. */
async function built() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const fromVite = createRequire(createRequire(join(root, 'package.json')).resolve('vite'));
  const { rolldown } = await import(pathToFileURL(fromVite.resolve('rolldown')).href);
  const out = mkdtempSync(join(tmpdir(), 'live-press-'));
  try {
    const bundle = await rolldown({ input: join(root, 'src/control/livePress.ts'), transform: { target: 'es2017' } });
    await bundle.write({ dir: out, format: 'es', minify: true, entryFileNames: 'live-press.mjs' });
    await bundle.close();
    return await import(pathToFileURL(join(out, 'live-press.mjs')).href);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
const emitted = await built();

const builds = [
  ['the module', mod.createLivePress],
  ['the page script', fromPageJs(mod.LIVE_PRESS_PAGE_JS)],
  ['the built page script', fromPageJs(emitted.LIVE_PRESS_PAGE_JS)],
];

test('the built module carries the same page script, minified', () => {
  assert.equal(typeof emitted.createLivePress, 'function');
  assert.match(emitted.LIVE_PRESS_PAGE_JS, /^var createLivePress = \(/);
});

/** A page: air's record per graphic, the cue the layer holds, and timers the test fires. */
function page(create, opts = {}) {
  const air = {};
  const held = {};
  const timers = [];
  const rule = create({
    air: (g) => air[g] || { aired: {}, cue: null },
    holding: (g) => (g in held ? held[g] : (air[g] || { cue: null }).cue),
    setTimeout: (run, ms) => {
      const t = { run, ms, gone: false };
      timers.push(t);
      return t;
    },
    clearTimeout: (t) => t && (t.gone = true),
    waitMs: 7000,
    byValue: opts.byValue,
  });
  const fire = () => timers.splice(0).forEach((t) => !t.gone && t.run());
  /** Air's record takes a row, as a page applies one heard back. */
  const hear = (graphic, msg) => {
    const commit = rule.hear([{ graphic, msg }]);
    const was = air[graphic] || { aired: {}, cue: null };
    const fields = msg.t === 'update' ? msg.data : msg.t === 'event' ? msg.payload : null;
    air[graphic] = { cue: was.cue, aired: msg.t === 'stop' ? {} : { ...was.aired, ...(fields || {}) } };
    commit();
  };
  /** One send of figures on a graphic, as a page books it: its press number and entry. */
  const send = (graphic, figures, oid) => {
    const stamp = rule.stamp();
    if (oid) rule.mine(oid, graphic, stamp);
    return { stamp, entry: rule.book(graphic, stamp, figures) };
  };
  return { rule, air, held, fire, hear, send };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

for (const [name, create] of builds) {
  test(`${name}: a press acts on its own cue only, asked again after every wait`, () => {
    const { rule, air, held } = page(create);
    air.Score = { aired: {}, cue: 'q1' };
    let refused = 0;
    const still = rule.instance('Score', 'q1', undefined, () => refused++);
    assert.equal(still(), true);
    // Another cue takes the layer during the wait: the press sends nothing, and says so.
    air.Score.cue = 'q2';
    assert.equal(still(), false);
    assert.equal(refused, 1);
    // Drawn for a cue the layer does not hold, or a key naming another cue than the selection drew.
    assert.equal(rule.instance('Score', 'q1', undefined, () => {})(), false);
    assert.equal(rule.instance('Score', 'q2', 'q9', () => {})(), false);
    // While this page's own Take there is still out, the layer holds no cue to act on.
    held.Score = false;
    assert.equal(rule.instance('Score', 'q2', undefined, () => {})(), false);
    delete held.Score;
    assert.equal(rule.instance('Score', undefined, 'q2', () => {})(), true);
  });

  test(`${name}: presses on one graphic run in order, released when the one before never ends`, async () => {
    const { rule, fire } = page(create);
    const ran = [];
    let release;
    const first = rule.after('Score', [], Promise.resolve(), () => new Promise((r) => (release = r)).then(() => ran.push('first')));
    const second = rule.after('Score', [], Promise.resolve(), async () => ran.push('second'));
    const other = rule.after('Clock', [], Promise.resolve(), async () => ran.push('other'));
    await other;
    await tick();
    assert.deepEqual(ran, ['other'], 'another graphic does not wait; the second press on Score does');
    release();
    await first;
    await second;
    assert.deepEqual(ran, ['other', 'first', 'second']);
    // One that fails still lets the next go; one that never ends lets it go after the window.
    await rule.after('Score', [], Promise.resolve(), async () => Promise.reject(new Error('x'))).catch(() => {});
    rule.after('Score', [], Promise.resolve(), () => new Promise(() => {}));
    let third = false;
    const late = rule.after('Score', [], Promise.resolve(), async () => (third = true));
    await tick();
    assert.equal(third, false);
    fire();
    await late;
    assert.equal(third, true);
  });

  test(`${name}: a press also waits for the page's own sends of the graphic it names`, async () => {
    const { rule } = page(create);
    let take;
    const out = new Promise((r) => (take = r));
    let went = false;
    const press = rule.after('Score', [out], Promise.resolve(), async () => (went = true));
    await tick();
    assert.equal(went, false);
    take();
    await press;
    assert.equal(went, true);
  });

  test(`${name}: a moved figure counts from what this page sent while that send is out, else from air`, () => {
    const { rule, air, hear, send } = page(create);
    air.Score = { aired: { a: '2' }, cue: 'q1' };
    // A correction typed in PREP is the fallback only, never over air.
    assert.equal(rule.base('Score', 'a', '20'), '2');
    assert.equal(rule.base('Score', 'b', '20'), '20');
    // Two goals in one round trip are two points.
    const one = send('Score', { a: '3' }, 'o1');
    assert.equal(rule.base('Score', 'a', '20'), '3');
    const two = send('Score', { a: '4' }, 'o2');
    assert.equal(rule.base('Score', 'a', '20'), '4');
    // The newer send fails: it gives nothing back, and the one still out is the base again.
    rule.settle('Score', two.entry, false);
    assert.equal(rule.base('Score', 'a', '20'), '3');
    // Landed, it stays the base until air's record shows it back, then air is.
    rule.settle('Score', one.entry, true);
    assert.equal(rule.base('Score', 'a', '20'), '3');
    hear('Score', { t: 'update', data: { a: '3' }, oid: 'o1' });
    assert.equal(rule.base('Score', 'a', '20'), '3');
    // Another screen's row moves the figure: while this page's send is out, that send is still
    // the base; once it landed, the other screen's row stands over it.
    const three = send('Score', { a: '4' }, 'o3');
    hear('Score', { t: 'update', data: { a: '9' } });
    assert.equal(rule.base('Score', 'a', '20'), '4');
    rule.settle('Score', three.entry, true);
    assert.equal(rule.base('Score', 'a', '20'), '9');
  });

  test(`${name}: an own row is told by its id, not its figure`, () => {
    const { rule, air, hear, send } = page(create);
    air.Score = { aired: { a: '1' }, cue: 'q1' };
    const s1 = send('Score', { a: '2' }, 'o1');
    rule.settle('Score', s1.entry, true);
    const s2 = send('Score', { a: '3' }, 'o2');
    rule.settle('Score', s2.entry, true);
    // Air shows the first back: the second is still the base.
    hear('Score', { t: 'update', data: { a: '2' }, oid: 'o1' });
    assert.equal(rule.base('Score', 'a', undefined), '3');
    // A row of another screen with the same figure as this page's first is not this page's.
    hear('Score', { t: 'update', data: { a: '2' } });
    assert.equal(rule.base('Score', 'a', undefined), '2');
  });

  test(`${name}: with no ids, an own row is known by its figures`, () => {
    const { rule, air, hear, send } = page(create, { byValue: true });
    air.Score = { aired: { a: '1' }, cue: 'q1' };
    const s1 = send('Score', { a: '2' });
    rule.settle('Score', s1.entry, true);
    const s2 = send('Score', { a: '3' });
    rule.settle('Score', s2.entry, true);
    hear('Score', { t: 'update', data: { a: '2' } });
    assert.equal(rule.base('Score', 'a', undefined), '3', 'the first back; the second still counts');
    hear('Score', { t: 'update', data: { a: '3' } });
    assert.equal(rule.base('Score', 'a', undefined), '3');
    hear('Score', { t: 'update', data: { a: '7' } });
    assert.equal(rule.base('Score', 'a', undefined), '7');
  });

  test(`${name}: with no ids, own rows back in press order are matched oldest first`, () => {
    const { rule, air, hear, send } = page(create, { byValue: true });
    air.Score = { aired: { a: '5' }, cue: 'q1' };
    // +1, -1, +1 in one round trip: 6, 5, 6. The first row back is the first send, not the third.
    for (const a of ['6', '5', '6']) rule.settle('Score', send('Score', { a }).entry, true);
    hear('Score', { t: 'update', data: { a: '6' } });
    hear('Score', { t: 'update', data: { a: '5' } });
    assert.equal(rule.base('Score', 'a', undefined), '6', 'the third send is still due');
  });

  test(`${name}: with no ids, an own older send logged after its newer one overtook it, until a later row`, () => {
    const { rule, air, hear, send } = page(create, { byValue: true });
    air.Score = { aired: { a: '1' }, cue: 'q1' };
    const press = send('Score', { a: '4' });
    rule.settle('Score', send('Score', { a: '2' }).entry, true);
    hear('Score', { t: 'update', data: { a: '2' } });
    assert.equal(rule.overtaken('Score', 'a'), false);
    rule.settle('Score', press.entry, true);
    hear('Score', { t: 'event', payload: { a: '4' } });
    assert.equal(rule.overtaken('Score', 'a'), true);
    hear('Score', { t: 'update', data: { a: '5' } });
    assert.equal(rule.overtaken('Score', 'a'), false, "another screen's row since");
    // In press order nothing is overtaken, nor when another screen's row came between.
    for (const a of ['6', '7']) rule.settle('Score', send('Score', { a }).entry, true);
    for (const a of ['6', '7', '6']) hear('Score', { t: 'update', data: { a } });
    assert.equal(rule.overtaken('Score', 'a'), false);
  });

  test(`${name}: a figure for one cue is never another cue's base`, () => {
    const { rule, air, send } = page(create, { byValue: true });
    air.Score = { aired: { a: '5' }, cue: 'q2' };
    send('Score', { a: '88' }).entry.cue = 'q1';
    assert.equal(rule.base('Score', 'a', undefined, 'q2'), '5');
    assert.equal(rule.base('Score', 'a', undefined, 'q1'), '88');
    assert.equal(rule.base('Score', 'a', undefined), '88');
  });

  test(`${name}: a row sent for one cue takes nothing sent for another past (#4267)`, () => {
    const { rule, air, hear, send } = page(create, { byValue: true });
    air.Score = { aired: { a: '5' }, cue: 'q2' };
    const { entry } = send('Score', { a: '6' });
    entry.cue = 'q2';
    rule.settle('Score', entry, true);
    // Another screen's press for the cue replaced here, read before this page's own row.
    hear('Score', { t: 'event', payload: { a: '89' }, cue: 'q1' });
    assert.equal(rule.base('Score', 'a', '5', 'q2'), '6');
    hear('Score', { t: 'update', data: { a: '6' }, cue: 'q2' });
    hear('Score', { t: 'update', data: { a: '7' }, cue: 'q2' });
    assert.equal(rule.base('Score', 'a', '7', 'q2'), '7');
    // A Take of another cue answered first does not replace a press for the cue it left.
    assert.deepEqual({ ...rule.unreplaced('Score', { a: '5' }, entry.stamp - 1, 'q1') }, { a: '5' });
    assert.deepEqual({ ...rule.unreplaced('Score', { a: '5' }, entry.stamp - 1, 'q2') }, {});
    // A row that names no cue takes any.
    const later = send('Score', { a: '8' }).entry;
    later.cue = 'q2';
    rule.settle('Score', later, true);
    for (const a of ['8', '9']) hear('Score', { t: 'update', data: { a } });
    assert.equal(rule.base('Score', 'a', '9', 'q2'), '9');
  });

  test(`${name}: a figure heard as a number is the same figure as its text`, () => {
    const { rule, air, send } = page(create);
    air.Score = { aired: { a: '5' }, cue: 'q1' };
    rule.account('Score');
    rule.settle('Score', send('Score', { a: '6' }, 'o1').entry, true);
    // Another sender's row with a number, applied by a page that keeps text: no reseed follows.
    const commit = rule.hear([{ graphic: 'Score', msg: { t: 'update', data: { b: 5 } } }]);
    air.Score = { aired: { a: '5', b: '5' }, cue: 'q1' };
    commit();
    assert.equal(rule.base('Score', 'a', undefined), '6');
  });

  test(`${name}: a field named like an object's own property is a field`, () => {
    const { rule, air } = page(create);
    air.Score = { aired: { a: '1' }, cue: 'q1' };
    rule.book('Score', rule.stamp(), { a: '2' });
    assert.equal(rule.base('Score', 'constructor', '0'), '0');
    assert.deepEqual({ ...rule.unreplaced('Score', { toString: '3' }, 0) }, { toString: '3' });
  });

  test(`${name}: an Out, a new cue or a reseed ends what was sent before`, () => {
    const { rule, air, hear, send } = page(create);
    air.Score = { aired: { a: '1' }, cue: 'q1' };
    const s1 = send('Score', { a: '2' }, 'o1');
    rule.settle('Score', s1.entry, true);
    const out = rule.stamp();
    rule.stopped('Score', out);
    assert.equal(rule.base('Score', 'a', '0'), '1');
    // A stop heard clears air's record.
    send('Score', { a: '5' }, 'o2').entry.landed = true;
    hear('Score', { t: 'stop' });
    assert.equal(rule.base('Score', 'a', '0'), '0');
    // A cue that moved with no row heard stands over every field.
    air.Score = { aired: { a: '1' }, cue: 'q1' };
    rule.account('Score');
    send('Score', { a: '6' }, 'o3').entry.landed = true;
    air.Score = { aired: { a: '1' }, cue: 'q2' };
    assert.equal(rule.base('Score', 'a', '0'), '1');
    // A cue row heard moves the cue without taking a figure past.
    send('Score', { a: '8' }, 'o4').entry.landed = true;
    rule.heardCue('Score', 'q3');
    air.Score = { aired: { a: '1' }, cue: 'q3' };
    assert.equal(rule.base('Score', 'a', '0'), '8');
    // Air's record moved with no row: a reseed stands over the send too.
    air.Score = { aired: { a: '4' }, cue: 'q3' };
    assert.equal(rule.base('Score', 'a', '0'), '4');
  });

  test(`${name}: a late answer writes only what no newer send replaced`, () => {
    const { rule, air, send } = page(create);
    air.Score = { aired: {}, cue: 'q1' };
    const s1 = send('Score', { a: '2', b: '1' }, 'o1');
    const s2 = send('Score', { a: '3' }, 'o2');
    rule.settle('Score', s2.entry, true);
    rule.settle('Score', s1.entry, true);
    assert.deepEqual({ ...rule.unreplaced('Score', { a: '2', b: '1' }, s1.stamp) }, { b: '1' });
    assert.equal(rule.nextStamp(), s2.stamp + 1);
  });

  test(`${name}: this page's own sends are waited for until all are answered, and never block another graphic`, async () => {
    const { rule } = page(create);
    const ends = [];
    const out = () => new Promise((resolve, reject) => ends.push({ resolve, reject }));
    void rule.behind(['Score', 'Clock'], out());
    rule.behind(['Score'], out()).catch(() => {});
    assert.equal(rule.outs('Other').length, 0);
    let went = false;
    void rule.after('Score', rule.outs('Score'), Promise.resolve(), async () => (went = true));
    ends[0].resolve();
    await tick();
    assert.equal(rule.outs('Clock').length, 0);
    assert.equal(went, false);
    ends[1].reject(new Error('x'));
    await tick();
    assert.equal(went, true, 'a send that failed lets the press go too');
    assert.equal(rule.outs('Score').length, 0);
  });

  test(`${name}: this page's own Takes and Outs are due until their rows come back, in order`, async () => {
    const { rule } = page(create);
    assert.equal(rule.cueDue('Score'), undefined);
    await rule.cuesBack('Score');
    rule.cueSent('Score', 'q1');
    const drop = rule.cueSent('Score', null);
    assert.equal(rule.cueDue('Score'), null);
    let back = false;
    void rule.cuesBack('Score').then(() => (back = true));
    rule.cueBack('Score', 'q9');
    rule.cueBack('Score', 'q1');
    await tick();
    assert.equal(back, false);
    assert.equal(rule.cueDue('Score'), null);
    drop();
    await tick();
    assert.equal(back, true);
    assert.equal(rule.cueDue('Score'), undefined);
    // A newer row back takes every older one with it.
    rule.cueSent('Score', 'q1');
    rule.cueSent('Score', 'q2');
    rule.cueBack('Score', 'q2');
    assert.equal(rule.cueDue('Score'), undefined);
  });

  test(`${name}: an Out or another cue's Take ends a press waiting its turn, even once the cue is back`, () => {
    const { rule } = page(create);
    const press = rule.claim('Score', 'q1');
    const next = rule.claim('Score', false);
    const other = rule.claim('Clock', 'q1');
    rule.cueSent('Score', 'q1');
    assert.equal(next(), false, 'any Take or Out ends a step');
    const later = rule.claim('Score', 'q1');
    assert.equal(later(), true, 'the same cue taken again ends no press of it');
    rule.cueSent('Score', null);
    rule.cueSent('Score', 'q1');
    assert.equal(press(), false);
    assert.equal(other(), true);
  });

  test(`${name}: the figures of presses still out ride on their cue until answered`, () => {
    const { rule, air, send } = page(create);
    air.Score = { aired: {}, cue: 'q1' };
    const any = () => true;
    const s1 = send('Score', { a: '1', b: '5' }, 'o1');
    const off1 = rule.ride('q1', { graphic: 'Score', moved: { a: '1', b: '5' }, was: { a: '0' }, stamp: s1.stamp });
    const s2 = send('Score', { a: '2' }, 'o2');
    const off2 = rule.ride('q1', { graphic: 'Score', moved: { a: '2' }, was: { a: '9' }, stamp: s2.stamp });
    const now = (untyped = any) => JSON.parse(JSON.stringify(rule.riding('q1', untyped)));
    assert.deepEqual(now(), { figures: { a: '2', b: '5' }, was: { a: '9' } });
    assert.deepEqual(now((was, key) => key !== 'b').figures, { a: '2' }, 'a field typed since is left out');
    // The newer one accepted: the older press never stands over it.
    rule.settle('Score', s2.entry, true);
    off2();
    assert.deepEqual(now().figures, { b: '5' });
    off1();
    assert.deepEqual(now().figures, {});
  });
}
