// guards: src/control/typedFollow.ts, src/control/typedSend.ts
//
// A TYPED OGRAF GRAPHIC ON AIR FOLLOWS ITS BOUND VALUES (#1760), in Node: the follow sends the
// envelope the graphic aired again, with the tree's new typed values at its bound fields, whenever
// they differ from what it airs; never text, never the cue's unsent edits. Published, only the page
// whose own command last aired that graphic's typed data follows it, and again after it reloads
// (#3085). The browser walks are
// e2e/ograf-controls.spec.ts (unpublished) and e2e/configured/ograf-typed-data.spec.ts (a
// published source on the real log).

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { OGRAF_STANDARD, TYPED_VERSION, TYPED_READER, describeOgraf, readOgrafDeclared } = await import('../src/model/ografTyped.ts');
const { typedSendFor, typedOutputsFor } = await import('../src/control/typedSend.ts');
const { connectedSince, createTypedFollow, stillConnected } = await import('../src/control/typedFollow.ts');

const manifest = { id: 'stranger-score', name: 'Score', main: 'graphic.mjs', supportsRealTime: true, supportsNonRealTime: false, schema: { type: 'object', required: ['title'], properties: { title: { type: 'string' }, round: { type: 'integer', minimum: 0 } } } };
const declared = readOgrafDeclared({ v: 1, manifest });
const schema = describeOgraf(manifest).schema;
const envelope = (values) => ({ v: TYPED_VERSION, kind: 'values', standard: OGRAF_STANDARD.commit, schema, values });
const bindings = { Results: { round: 'match.round' } };
const joined = { showId: 's1', status: 'joined', peers: [{ kind: 'output', name: 'A', typed: TYPED_READER }] };

/** A page: its tree, what each graphic aired, its Presence, and the follow's sends and refusals.
 *  A send airs at once, as the page's own send does. */
function page({ published = false } = {}) {
  const follow = createTypedFollow();
  const sent = [];
  const refused = [];
  const state = { tree: { match: { round: 2 } }, treeRead: true, presence: joined, typedAired: { Results: envelope({ title: 'Final', round: 2 }) } };
  const pass = () =>
    follow.pass(
      {
        typedAired: state.typedAired,
        unpublished: !published,
        readable: !published || state.treeRead,
        decide: (graphic, aired) => typedSendFor({ typed: aired }, { declared: state.declared ?? declared, bindings: bindings[graphic], tree: state.tree, treeRead: state.treeRead, published: false, presence: joined, showId: 's1' }),
        outputs: () => typedOutputsFor({ published, presence: state.presence, showId: 's1' }),
      },
      {
        send: async (graphic, typed) => {
          sent.push({ graphic, typed });
          if (state.airsAtSend !== false) state.typedAired = { ...state.typedAired, [graphic]: typed };
          return state.leaves !== false;
        },
        refused: (graphic, reason) => refused.push(`${graphic}: ${reason}`),
      },
    );
  const mine = new Set();
  const hear = (msg, own) => {
    if (own) mine.add(msg);
    follow.heard([{ graphic: 'Results', msg }], (m) => mine.has(m));
  };
  return { follow, state, pass, hear, sent, refused };
}

test('a moved bound number airs as a number in the aired envelope, once; air already holding it sends nothing', () => {
  const p = page();
  p.pass();
  assert.deepEqual(p.sent, [], 'air holds the tree');
  p.state.tree = { match: { round: 3 } };
  p.pass();
  p.pass();
  assert.equal(p.sent.length, 1, 'once: the send airs it');
  assert.equal(p.sent[0].graphic, 'Results');
  assert.deepEqual(p.sent[0].typed.values, { title: 'Final', round: 3 });
  assert.equal(typeof p.sent[0].typed.values.round, 'number');
  p.state.tree = { match: { round: 3 }, other: 1 };
  p.pass();
  assert.equal(p.sent.length, 1, 'an unbound part of the tree moving sends nothing');
});

test('the base is what the graphic airs, never its cue now; a tree that moved before the first look is caught up', () => {
  const p = page();
  p.state.typedAired = { Results: envelope({ title: 'Edited on air', round: 1 }) };
  p.pass();
  assert.deepEqual(p.sent.map((s) => s.typed.values), [{ title: 'Edited on air', round: 2 }]);
});

test('a value the schema refuses sends nothing and says so once per reason, then follows the next good value', () => {
  const p = page();
  p.state.tree = { match: { round: 'three' } };
  p.pass();
  p.pass();
  p.state.tree = { match: { round: 'four' } };
  p.pass();
  assert.deepEqual(p.sent, []);
  assert.equal(p.refused.length, 1);
  assert.match(p.refused[0], /^Results: round/);
  p.state.tree = { match: { round: 6 } };
  p.pass();
  assert.deepEqual(p.sent.map((s) => s.typed.values.round), [6]);
});

test('published: only the page whose own typed command last aired the graphic follows it', () => {
  const p = page({ published: true });
  p.state.tree = { match: { round: 4 } };
  p.pass();
  assert.deepEqual(p.sent, [], 'a page that opened after the Take follows nothing');
  p.hear({ t: 'update', data: {}, typed: envelope({ title: 'Final', round: 2 }) }, true);
  p.pass();
  assert.deepEqual(p.sent.map((s) => s.typed.values.round), [4], 'its own Take heard back: it follows, and catches up');
  // Another page's Update hands the graphic to that page.
  p.hear({ t: 'update', data: {}, typed: envelope({ title: 'Final', round: 4 }) }, false);
  p.state.tree = { match: { round: 5 } };
  p.pass();
  assert.equal(p.sent.length, 1);
  // A native or untyped command decides nothing.
  p.hear({ t: 'update', data: { f0: 'x' } }, true);
  p.pass();
  assert.equal(p.sent.length, 1);
});

test('published: outputs that cannot read typed data yet hold the follow, said once; it goes when they can', () => {
  const p = page({ published: true });
  p.hear({ t: 'update', data: {}, typed: envelope({ title: 'Final', round: 2 }) }, true);
  p.state.presence = { ...joined, status: 'joining' };
  p.pass();
  assert.deepEqual(p.refused, [], 'nothing moved: nothing to say');
  p.state.tree = { match: { round: 7 } };
  p.pass();
  p.pass();
  assert.deepEqual(p.refused, ['Results: Typed data waits until this page can see its outputs.']);
  assert.deepEqual(p.sent, []);
  p.state.presence = joined;
  p.pass();
  assert.deepEqual(p.sent.map((s) => s.typed.values.round), [7]);
  // A tree still loading is nothing to follow.
  p.state.treeRead = false;
  p.state.tree = {};
  p.pass();
  assert.equal(p.sent.length, 1);
});

test('published: a send that airs only at its echo is not sent again meanwhile; one that did not leave is tried again', async () => {
  const p = page({ published: true });
  p.hear({ t: 'update', data: {}, typed: envelope({ title: 'Final', round: 2 }) }, true);
  p.state.airsAtSend = false;
  p.state.tree = { match: { round: 3 } };
  p.pass();
  p.pass();
  assert.equal(p.sent.length, 1, 'in flight: the same values go once');
  p.state.typedAired = { Results: p.sent[0].typed };
  p.pass();
  assert.equal(p.sent.length, 1);
  p.state.leaves = false;
  p.state.tree = { match: { round: 4 } };
  p.pass();
  await new Promise((r) => setTimeout(r));
  p.pass();
  assert.deepEqual(p.sent.map((s) => s.typed.values.round), [3, 4, 4], 'a send that did not leave goes again');
});

test('published: a command heard again on its second road does not undo a newer hand-over', () => {
  const p = page({ published: true });
  const mineMsg = { t: 'update', data: {}, oid: 'a1', typed: envelope({ title: 'Final', round: 2 }) };
  p.hear(mineMsg, true);
  p.hear({ t: 'update', data: {}, oid: 'b1', typed: envelope({ title: 'Final', round: 2 }) }, false);
  p.hear({ ...mineMsg }, true); // the durable row of this page's own command, after the other's
  p.state.tree = { match: { round: 5 } };
  p.pass();
  assert.deepEqual(p.sent, [], 'the other page follows it now');
});

// A RELOAD KEEPS THE FOLLOW (#3085). The tab keeps the log id of its own last typed command per
// graphic (`TabMemory`, session storage in the page); a reloaded page reads that graphic's rows from
// there (`restoreTab`) and follows it again unless a newer typed command came from elsewhere, once
// the tab's lock (`alone`) proves no duplicated tab holds the same memory.
const { restoreTab } = await import('../src/control/typedFollow.ts');
const typedRow = (id, oid, round) => ({ graphic: 'Results', id, msg: { t: 'update', data: {}, oid, typed: envelope({ title: 'Final', round }) } });
const memoryOf = (kept = {}, sent = {}) => ({
  kept: () => ({ ...kept }),
  keep: (graphic, id, oid) => {
    kept[graphic] = id;
    if (sent[graphic]?.includes(oid)) sent[graphic] = sent[graphic].slice(sent[graphic].indexOf(oid) + 1);
  },
  sent: () => ({ ...sent }),
  send: (graphic, oid) => (sent[graphic] = [...(sent[graphic] ?? []), oid]),
});

/** A page that aired the graphic, then a reload of it: a fresh follow over the same tab memory. */
async function reloaded(log, { kept = { Results: 10 }, sent = {}, upTo = 20 } = {}) {
  const memory = memoryOf(kept, sent);
  const p = page({ published: true });
  const follow = createTypedFollow(memory);
  p.follow.heard = follow.heard;
  const reads = [];
  await restoreTab(follow, memory, upTo, async (graphic, after) => {
    reads.push(`${graphic}>${after}`);
    return log === null ? null : log.filter((row) => row.graphic === graphic && row.id > (after ?? 0));
  });
  return { p, follow, reads, memory };
}
const passWith = (p, follow) =>
  follow.pass(
    {
      typedAired: p.state.typedAired,
      unpublished: false,
      readable: true,
      decide: (graphic, aired) => typedSendFor({ typed: aired }, { declared, bindings: bindings[graphic], tree: p.state.tree, treeRead: true, published: false, presence: joined, showId: 's1' }),
      outputs: () => typedOutputsFor({ published: true, presence: joined, showId: 's1' }),
    },
    { send: async (graphic, typed) => (p.sent.push({ graphic, typed }), true), refused: () => {} },
  );

test('a page keeps the log id of its own typed command heard back on the durable row, never another page\'s', () => {
  const memory = memoryOf();
  const follow = createTypedFollow(memory);
  const mine = typedRow(10, 'a1', 2);
  follow.heard([{ graphic: 'Results', msg: mine.msg }], () => true); // the broadcast: no id yet
  follow.heard([mine], () => true);
  follow.heard([typedRow(11, 'b1', 2)], () => false);
  assert.deepEqual(memory.kept(), { Results: 10 });
});

test('reload: the page whose tab last aired the graphic follows it again once its lock is held, and not before', async () => {
  // Before the fix a reloaded page learned nothing from the log, so nothing followed.
  const { p, follow, reads } = await reloaded([typedRow(10, 'a1', 2), { graphic: 'Results', id: 12, msg: { t: 'play' } }]);
  assert.deepEqual(reads, ['Results>9'], 'one read, from the kept row');
  p.state.tree = { match: { round: 5 } };
  passWith(p, follow);
  assert.deepEqual(p.sent, [], 'not before the lock says this page alone holds the memory');
  follow.alone(true);
  passWith(p, follow);
  assert.deepEqual(p.sent.map((s) => s.typed.values), [{ title: 'Final', round: 5 }]);
});

test('reload: a duplicated tab (the lock held elsewhere) follows nothing the tab it copied aired', async () => {
  const { p, follow } = await reloaded([typedRow(10, 'a1', 2)]);
  follow.alone(false);
  p.state.tree = { match: { round: 5 } };
  passWith(p, follow);
  assert.deepEqual(p.sent, []);
});

test('reload: a newer typed command from another page or a data road after the kept row hands the graphic over', async () => {
  const { p, follow } = await reloaded([typedRow(10, 'a1', 2), typedRow(15, 'b1', 3)]);
  follow.alone(true);
  p.state.tree = { match: { round: 5 } };
  passWith(p, follow);
  assert.deepEqual(p.sent, []);
});

test('reload: a read that failed, does not start at the kept row, or stops short of the head restores nothing', async () => {
  for (const [why, log, upTo] of [
    ['an empty answer', [], 20],
    ['failed (null, #1698)', null, 20],
    ['another production\'s row at that id', [typedRow(11, 'x1', 2)], 20],
    ['a full page short of the head', Array.from({ length: 500 }, (_, i) => (i === 0 ? typedRow(10, 'a1', 2) : { graphic: 'Results', id: 10 + i, msg: { t: 'next' } })), 5000],
  ]) {
    const { p, follow } = await reloaded(log, { upTo });
    follow.alone(true);
    p.state.tree = { match: { round: 5 } };
    passWith(p, follow);
    assert.deepEqual(p.sent, [], why);
  }
});

test('reload: a typed command heard live before the boot read lands stands; a lock held first counts at once', async () => {
  const memory = memoryOf({ Results: 10 });
  const p = page({ published: true });
  const follow = createTypedFollow(memory);
  follow.alone(true);
  follow.heard([typedRow(30, 'c1', 2)], () => false);
  await restoreTab(follow, memory, 20, async () => [typedRow(10, 'a1', 2)]);
  p.state.tree = { match: { round: 5 } };
  passWith(p, follow);
  assert.deepEqual(p.sent, [], 'the live command is newer than anything the boot read');

  const again = await reloaded([typedRow(10, 'a1', 2)]);
  again.follow.alone(true);
  again.p.state.tree = { match: { round: 6 } };
  passWith(again.p, again.follow);
  assert.equal(again.p.sent.length, 1);
});

// #4021: the reload can come before the row of the tab's own last typed command does. The tab keeps
// the id each leaves with, so the row is known as its own although its log id never was.
test('reload right after an Update: a row the tab sent and never heard back is still its own', async () => {
  const { p, follow } = await reloaded([typedRow(10, 'a1', 2), typedRow(15, 'a2', 3)], { sent: { Results: ['a2'] } });
  p.state.tree = { match: { round: 5 } };
  passWith(p, follow);
  assert.deepEqual(p.sent, [], 'not before the lock');
  follow.alone(true);
  passWith(p, follow);
  assert.deepEqual(p.sent.map((s) => s.typed.values), [{ title: 'Final', round: 5 }]);

  const taken = await reloaded([typedRow(15, 'b2', 3), typedRow(12, 'a1', 2)].reverse(), { sent: { Results: ['a1'] } });
  taken.follow.alone(true);
  taken.p.state.tree = { match: { round: 5 } };
  passWith(taken.p, taken.follow);
  assert.deepEqual(taken.p.sent, [], 'a newer one from another page still hands it over');

  const copy = await reloaded([typedRow(15, 'a2', 3)], { sent: { Results: ['a2'] } });
  copy.follow.alone(false);
  copy.p.state.tree = { match: { round: 5 } };
  passWith(copy.p, copy.follow);
  assert.deepEqual(copy.p.sent, [], 'nor does a duplicated tab follow it');
});

test('reload right after the first Take: with no row ever heard back, the newest rows are read', async () => {
  const { p, follow, reads, memory } = await reloaded([typedRow(15, 'a1', 3), typedRow(25, 'z1', 4)], { kept: {}, sent: { Results: ['a1'] } });
  assert.deepEqual(reads, ['Results>null']);
  await restoreServed(follow, memory, ['Results'], 20, async () => assert.fail('the tab memory already read it'));
  follow.alone(true);
  p.state.tree = { match: { round: 5 } };
  passWith(p, follow);
  assert.equal(p.sent.length, 1, 'a row past the head is the live follow\'s to say');
});

test('a command sent before the reload whose row lands after the boot read is still the tab\'s, once its lock is held', async () => {
  for (const [alone, sends] of [[true, 1], [false, 0]]) {
    const { p, follow } = await reloaded([typedRow(10, 'a1', 2)], { sent: { Results: ['a2'] } });
    follow.heard([typedRow(30, 'a2', 3)], () => false);
    follow.alone(alone);
    p.state.tree = { match: { round: 5 } };
    passWith(p, follow);
    assert.equal(p.sent.length, sends);
  }
});

test('a row known only by its command id gives the tab its log id, for the next reload', async () => {
  const boot = await reloaded([typedRow(10, 'a1', 2), typedRow(15, 'a2', 3)], { sent: { Results: ['a2'] } });
  assert.deepEqual([boot.memory.kept(), boot.memory.sent()], [{ Results: 15 }, { Results: [] }]);
  const late = await reloaded([typedRow(10, 'a1', 2)], { sent: { Results: ['a2'] } });
  late.follow.heard([typedRow(30, 'a2', 3)], () => false);
  assert.deepEqual(late.memory.kept(), { Results: 30 });
});

test('a full page short of the head still finds a row the tab sent, in the newest rows', async () => {
  const memory = memoryOf({ Results: 10 }, { Results: ['a2'] });
  const p = page({ published: true });
  const follow = createTypedFollow(memory);
  const steps = Array.from({ length: 500 }, (_, i) => (i === 0 ? typedRow(10, 'a1', 2) : { graphic: 'Results', id: 10 + i, msg: { t: 'next' } }));
  await restoreTab(follow, memory, 5000, async (_graphic, after) => (after === null ? [typedRow(4999, 'a2', 3)] : steps));
  follow.alone(true);
  p.state.tree = { match: { round: 5 } };
  passWith(p, follow);
  assert.equal(p.sent.length, 1);
});

test('the tab keeps the id of an unmarked typed command as it leaves, until its row or a later one is heard', async () => {
  const { tabMemory, openTabPage } = await import('../src/control/typedFollow.ts');
  const storage = new Map();
  const tab = { storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) }, on: () => () => {} };
  const memory = tabMemory('s1', tab);
  const follow = createTypedFollow(memory);
  const [a, b] = [typedRow(10, 'a1', 2), typedRow(11, 'a2', 3)];
  const marked = { ...typedRow(12, 'm1', 3), msg: { ...typedRow(12, 'm1', 3).msg, follow: { v: 1, nodes: {} } } };
  follow.sending([a, b, marked, { graphic: 'Results', msg: { t: 'play', oid: 'p1' } }]);
  assert.deepEqual(memory.sent(), { Results: ['a1', 'a2'] }, 'nor the server\'s, nor an untyped command');
  follow.heard([{ graphic: 'Results', msg: a.msg }], () => true);
  assert.deepEqual(memory.sent(), { Results: ['a1', 'a2'] }, 'the broadcast has no log id yet');
  follow.heard([a], () => true);
  assert.deepEqual([memory.kept(), memory.sent()], [{ Results: 10 }, { Results: ['a2'] }]);
  follow.sending(Array.from({ length: 80 }, (_, i) => typedRow(20 + i, `c${i}`, 2)));
  assert.equal(memory.sent().Results.length, 64, 'bounded, the newest kept');
  assert.equal(memory.sent().Results.at(-1), 'c79');
  // A graphic named as an object's own machinery is only a name.
  follow.sending([{ ...a, graphic: 'constructor' }]);
  assert.deepEqual(memory.sent().constructor, ['a1']);
  follow.heard([{ ...b, graphic: 'toString' }], () => false);
  // A page still open left its mark: a duplicated tab drops both.
  openTabPage('s1', tab);
  openTabPage('s1', tab);
  assert.deepEqual([memory.kept(), memory.sent()], [{}, {}]);
});

test('a duplicated tab drops the memory it copied from a page still open; a reload keeps it', async () => {
  const { tabMemory, openTabPage } = await import('../src/control/typedFollow.ts');
  const storage = new Map();
  const listeners = { pagehide: new Set(), pageshow: new Set() };
  const tab = {
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
    on: (event, listener) => (listeners[event].add(listener), () => listeners[event].delete(listener)),
  };
  const fire = (event) => [...listeners[event]].forEach((l) => l());
  openTabPage('s1', tab);
  tabMemory('s1', tab).keep('Results', 10);
  // A reload: the old page goes (pagehide), the new one opens in the same storage.
  fire('pagehide');
  openTabPage('s1', tab);
  assert.deepEqual(tabMemory('s1', tab).kept(), { Results: 10 }, 'a reload keeps it');
  // A duplicate: a copy of the storage while this page is still open.
  const copy = { ...tab, storage: (() => { const m = new Map(storage); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; })() };
  openTabPage('s1', copy);
  assert.deepEqual(tabMemory('s1', copy).kept(), {}, 'the copy drops what its tab never aired');
  // Into the back-forward cache and back: still the same open page.
  fire('pagehide');
  fire('pageshow');
  assert.equal(storage.get('noacg-typed-follow:s1:open'), '1');
});

test('a duplicated tab takes its own follow lock, and keeps it through its own reload (#3098)', async () => {
  const { tabMemory, openTabPage } = await import('../src/control/typedFollow.ts');
  const page = (storage) => {
    const listeners = { pagehide: new Set(), pageshow: new Set() };
    return {
      storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
      on: (event, listener) => (listeners[event].add(listener), () => listeners[event].delete(listener)),
      fire: (event) => [...listeners[event]].forEach((l) => l()),
    };
  };
  // A reload: the old page goes (pagehide, then its listeners with it), the new one opens.
  const reload = (tab, open) => {
    tab.fire('pagehide');
    open.close();
    return openTabPage('s1', tab);
  };
  const storage = new Map();
  const tab = page(storage);
  let original = openTabPage('s1', tab);
  tabMemory('s1', tab).keep('Results', 10);
  const first = original.lock;
  assert.match(first, /^noacg-typed-follow:s1:[a-z0-9]{8,32}$/);
  original = reload(tab, original);
  assert.equal(original.lock, first, 'a reload keeps its lock');
  // A duplicate of the page still open: a copy of its storage.
  const copyStorage = new Map(storage);
  const copyTab = page(copyStorage);
  let copy = openTabPage('s1', copyTab);
  assert.notEqual(copy.lock, first, 'the copy takes its own lock');
  assert.deepEqual(tabMemory('s1', copyTab).kept(), {}, 'and drops what its tab never aired');
  const copyLock = copy.lock;
  tabMemory('s1', copyTab).keep('Results', 20);
  copy = reload(copyTab, copy);
  assert.equal(copy.lock, copyLock, 'a reload of the copy keeps its own lock');
  assert.deepEqual(tabMemory('s1', copyTab).kept(), { Results: 20 }, 'and its own memory');
  original = reload(tab, original);
  assert.equal(original.lock, first, 'the original keeps its lock');
  assert.deepEqual(tabMemory('s1', tab).kept(), { Results: 10 });
  // A copy whose storage cannot remove: it keeps the memory, so it keeps the copied lock too.
  const stuck = page(new Map(storage));
  stuck.storage.removeItem = () => {
    throw new Error('denied');
  };
  assert.equal(openTabPage('s1', stuck).lock, first, 'a copy that kept the memory shares the lock');
  // No storage to keep it in: a lock for this page alone.
  const bare = openTabPage('s1', null);
  assert.match(bare.lock, /^noacg-typed-follow:s1:[a-z0-9]{8,32}$/);
  bare.close();
});

// THE SERVER FOLLOWS WHAT A PAGE MARKS (#3085, migration 0139). A marked typed command (`follow`)
// is the server's to follow: no page sends for it, its own or another's, live or restored, so page
// and server never both write for one command. An unmarked one stays its page's, as above. What
// the server writes is supabase/migrations/0139_typed_follow.sql's, proven by its own self-check;
// scripts/typed-follow-migration.test.mjs holds its text to the page's rule.
const { typedFollowMark, TYPED_FOLLOW_MAX_BYTES, withServerFollow, serverFollowMark, watchServerFollow, restoreServed } = await import('../src/control/typedFollow.ts');
const mark = { v: 1, nodes: { round: { type: 'integer', minimum: 0 } } };

test('server follow: a marked command of this page is not followed here, an unmarked one is', () => {
  const p = page({ published: true });
  p.hear({ t: 'update', data: {}, oid: 'm1', typed: envelope({ title: 'Final', round: 2 }), follow: mark }, true);
  p.state.tree = { match: { round: 3 } };
  p.pass();
  assert.deepEqual(p.sent, [], 'the server sends it; the page that took the cue does not');
  // The next Take of this page goes unmarked (the backend lost its follow): the page follows it.
  p.hear({ t: 'update', data: {}, oid: 'm2', typed: envelope({ title: 'Final', round: 2 }) }, true);
  p.pass();
  assert.deepEqual(p.sent.map((s) => s.typed.values), [{ title: 'Final', round: 3 }]);
});

test('server follow: a row the server wrote (marked, `src: follow`) keeps every page out, the one that followed included', () => {
  const p = page({ published: true });
  p.hear({ t: 'update', data: {}, oid: 'u1', typed: envelope({ title: 'Final', round: 2 }) }, true);
  p.hear({ t: 'update', data: {}, typed: envelope({ title: 'Final', round: 2 }), follow: mark, src: 'follow' }, false);
  p.state.tree = { match: { round: 4 } };
  p.pass();
  assert.deepEqual(p.sent, []);
});

test('server follow: an open page still says why the newest tree cannot go to a marked graphic, once, and sends nothing', () => {
  const p = page({ published: true });
  p.hear({ t: 'update', data: {}, oid: 'm1', typed: envelope({ title: 'Final', round: 2 }), follow: mark }, true);
  p.state.tree = { match: { round: -1 } };
  p.pass();
  p.pass();
  assert.equal(p.refused.length, 1);
  assert.match(p.refused[0], /^Results: round: /);
  assert.deepEqual(p.sent, []);
});

test('server follow: a reload never restores a marked command, nor keeps its id', async () => {
  const marked = { graphic: 'Results', id: 10, msg: { t: 'update', data: {}, oid: 'a1', typed: envelope({ title: 'Final', round: 2 }), follow: mark } };
  const memory = memoryOf({});
  const live = createTypedFollow(memory);
  live.heard([marked], () => true);
  assert.deepEqual(memory.kept(), {}, 'a marked command is not the tab\'s to restore');
  const { p, follow } = await reloaded([marked], { kept: { Results: 10 } });
  follow.alone(true);
  p.state.tree = { match: { round: 5 } };
  passWith(p, follow);
  assert.deepEqual(p.sent, [], 'restored as the server\'s');
});

test('server follow: a marked command heard live beats an older unmarked one the restore reads', async () => {
  const { p, follow } = await reloaded(null, { kept: { Results: 10 } });
  follow.heard([{ graphic: 'Results', id: 30, msg: { t: 'update', data: {}, oid: 'z9', typed: envelope({ title: 'Final', round: 2 }), follow: mark } }], () => true);
  await restoreTab(follow, memoryOf({ Results: 10 }), 20, async () => [typedRow(10, 'a1', 2)]);
  follow.alone(true);
  p.state.tree = { match: { round: 6 } };
  passWith(p, follow);
  assert.deepEqual(p.sent, []);
});

test('the mark: every declared field\'s node, the bounds and never the words; nothing declared or too large is no mark', () => {
  const titled = { ...manifest, schema: { ...manifest.schema, properties: { ...manifest.schema.properties, round: { type: 'integer', minimum: 0, title: 'Round', description: 'which round' } } } };
  assert.deepEqual(typedFollowMark(readOgrafDeclared({ v: 1, manifest: titled })), { v: 1, nodes: { title: { type: 'string' }, round: { type: 'integer', minimum: 0 } } });
  assert.equal(typedFollowMark({ status: 'absent' }), null);
  const long = { ...manifest, schema: { ...manifest.schema, properties: { ...manifest.schema.properties, round: { type: 'object', properties: Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [`part${i}`, { type: 'string', maxLength: 40 }])) } } } };
  assert.equal(typedFollowMark(readOgrafDeclared({ v: 1, manifest: long })), null, `over ${TYPED_FOLLOW_MAX_BYTES} bytes`);
});

test('a Take is handed to the server only published, with the probe answered and the page\'s tree settled', () => {
  const ok = { status: 'ok', typed: envelope({ title: 'Final', round: 2 }) };
  const facts = { published: true, serverFollows: true, optimistic: false, schemaPublished: true, declared };
  assert.deepEqual(withServerFollow(ok, facts).follow, typedFollowMark(declared));
  assert.equal(withServerFollow(ok, { ...facts, published: false }), ok);
  assert.equal(withServerFollow(ok, { ...facts, serverFollows: false }), ok);
  assert.equal(withServerFollow(ok, { ...facts, optimistic: true }), ok, 'a Take from an unanswered write stays the page\'s');
  assert.equal(withServerFollow(ok, { ...facts, schemaPublished: false }), ok, 'a Take of a declaration the published panel does not name stays the page\'s (#3287)');
  const refused = { status: 'refused', reason: 'x' };
  assert.equal(withServerFollow(refused, facts), refused);
});

test('the probe says false until the backend answers, and nothing once cancelled', async () => {
  const answers = [];
  watchServerFollow(async () => true, (ready) => answers.push(ready));
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(answers, [false, true]);
  const late = [];
  let release;
  const stop = watchServerFollow(() => new Promise((r) => (release = r)), (ready) => late.push(ready));
  stop();
  release(true);
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(late, [false]);
  const failed = [];
  watchServerFollow(async () => { throw new Error('no function'); }, (ready) => failed.push(ready));
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(failed, [false, false]);
});

test('server follow: a mark of another version, or on no values envelope, is not the server\'s: the page follows its own', () => {
  const p = page({ published: true });
  p.hear({ t: 'update', data: {}, oid: 'v2', typed: envelope({ title: 'Final', round: 2 }), follow: { v: 2, nodes: {} } }, true);
  p.state.tree = { match: { round: 3 } };
  p.pass();
  assert.equal(p.sent.length, 1);
});

test('server follow: an open page says an output it sees cannot read typed data, once the tree moved', () => {
  const p = page({ published: true });
  p.hear({ t: 'update', data: {}, oid: 'm1', typed: envelope({ title: 'Final', round: 2 }), follow: mark }, true);
  p.state.presence = { showId: 's1', status: 'joined', peers: [{ kind: 'output', name: 'Old', typed: 0 }] };
  p.pass();
  assert.deepEqual(p.refused, [], 'nothing moved, nothing to say');
  p.state.tree = { match: { round: 3 } };
  p.pass();
  assert.deepEqual(p.refused, ['Results: Reload Old: it cannot read typed data yet.']);
  assert.deepEqual(p.sent, []);
});

test('the mark keeps a declared field named __proto__ as its own node, so the server follows it too', () => {
  const properties = JSON.parse('{"__proto__": {"type": "integer", "minimum": 0}, "title": {"type": "string"}}');
  const odd = { ...manifest, schema: { type: 'object', properties } };
  const mark = typedFollowMark(readOgrafDeclared({ v: 1, manifest: odd }));
  assert.deepEqual(Object.keys(mark.nodes).sort(), ['__proto__', 'title']);
  assert.deepEqual(JSON.parse(JSON.stringify(mark)).nodes, JSON.parse('{"__proto__": {"type": "integer", "minimum": 0}, "title": {"type": "string"}}'));
});

test('the follow\'s own send is marked under the Take\'s conditions, so a graphic taken before the probe answered goes to the server', () => {
  const facts = { published: true, serverFollows: true, optimistic: false, schemaPublished: true, declared };
  assert.deepEqual(serverFollowMark(facts), typedFollowMark(declared));
  assert.equal(serverFollowMark({ ...facts, published: false }), null);
  assert.equal(serverFollowMark({ ...facts, serverFollows: false }), null, 'a failed probe marks nothing');
  assert.equal(serverFollowMark({ ...facts, optimistic: true }), null);
  // Its marked send, heard back, hands the graphic over: the page sends nothing more for it.
  const p = page({ published: true });
  p.hear({ t: 'update', data: {}, oid: 'own', typed: envelope({ title: 'Final', round: 2 }) }, true);
  p.state.tree = { match: { round: 3 } };
  p.pass();
  assert.equal(p.sent.length, 1);
  p.hear({ t: 'update', data: {}, oid: 'marked', typed: p.sent[0].typed, follow: serverFollowMark(facts) }, true);
  p.state.tree = { match: { round: 4 } };
  p.pass();
  assert.equal(p.sent.length, 1, 'the server follows it now');
});

test('server follow: a mark the server cannot write for (no nodes) is the page\'s, so the graphic is never left to nobody', () => {
  const p = page({ published: true });
  p.hear({ t: 'update', data: {}, oid: 'bare', typed: envelope({ title: 'Final', round: 2 }), follow: { v: 1 } }, true);
  p.state.tree = { match: { round: 3 } };
  p.pass();
  assert.equal(p.sent.length, 1);
});

test('server follow: a reloaded page with nothing in its tab memory still learns the server follows a graphic, and says why the tree cannot go', async () => {
  const p = page({ published: true });
  const rows = [
    { id: 7, graphic: 'Results', msg: { t: 'update', data: {}, oid: 'other-take', typed: envelope({ title: 'Final', round: 1 }) } },
    { id: 9, graphic: 'Results', msg: { t: 'update', data: {}, oid: 'marked-take', typed: envelope({ title: 'Final', round: 2 }), follow: mark } },
  ];
  const asked = [];
  await restoreServed(p.follow, null, ['Results'], 9, async (graphic) => (asked.push(graphic), rows));
  assert.deepEqual(asked, ['Results']);
  p.state.presence = { showId: 's1', status: 'joined', peers: [{ kind: 'output', name: 'Old', typed: 0 }] };
  p.state.tree = { match: { round: 3 } };
  p.pass();
  assert.deepEqual(p.refused, ['Results: Reload Old: it cannot read typed data yet.']);
  assert.deepEqual(p.sent, [], 'the server sends it, never this page');
});

test('server follow: the boot read never makes a reloaded page a writer, and skips what the tab memory restores', async () => {
  const p = page({ published: true });
  const unmarked = [{ id: 7, graphic: 'Results', msg: { t: 'update', data: {}, oid: 'someone', typed: envelope({ title: 'Final', round: 2 }) } }];
  await restoreServed(p.follow, null, ['Results'], 9, async () => unmarked);
  p.state.tree = { match: { round: 3 } };
  p.pass();
  assert.deepEqual(p.sent, []);
  const asked = [];
  await restoreServed(p.follow, memoryOf({ Results: 7 }), ['Results'], 9, async (graphic) => (asked.push(graphic), unmarked));
  assert.deepEqual(asked, [], 'a graphic in the tab memory is restoreTab\'s');
});

// A RE-IMPORT WITH A NEW SCHEMA STOPS THE SERVER'S FOLLOW (#3278, migration 0143). Every publish
// writes each graphic's declared schema hash on its panel entry (`typedSchema`); the server writes
// nothing for an envelope made for another, and the page refuses it and says so. Neither writes
// until a new Take. supabase/migrations/0143_typed_follow_schema.sql proves the server's half in
// its self-check; scripts/typed-follow-schema-migration.test.mjs holds its text.
const { typedPublishedSchema } = await import('../src/model/ografTyped.ts');
const reimported = { v: 1, manifest: { ...manifest, schema: { ...manifest.schema, properties: { ...manifest.schema.properties, venue: { type: 'string' } } } } };

test('re-import: the published schema is the one a Take\'s envelope carries, and another after a re-import with a new schema', () => {
  assert.equal(typedPublishedSchema({ v: 1, manifest }), envelope({}).schema, 'the server follows the Take\'s envelope');
  assert.notEqual(typedPublishedSchema(reimported), envelope({}).schema, 'the server stops for it once the re-import is published');
  const schemaless = Object.fromEntries(Object.entries(manifest).filter(([key]) => key !== 'schema'));
  assert.equal(typedPublishedSchema({ v: 1, manifest: schemaless }), null, 'a graphic that takes no typed data any more');
  assert.equal(typedPublishedSchema(undefined), null, 'a native graphic: no envelope can be its');
  assert.equal(typedPublishedSchema({ v: 2, manifest }), undefined, 'a declaration this build cannot read says nothing: a newer build may follow it');
});

test('re-import: a page on a graphic the server follows says the envelope was made for another version, and sends nothing', () => {
  const p = page({ published: true });
  p.hear({ t: 'update', data: {}, oid: 'm1', typed: envelope({ title: 'Final', round: 2 }), follow: mark }, true);
  p.state.declared = readOgrafDeclared(reimported);
  p.state.tree = { match: { round: 3 } };
  p.pass();
  p.pass();
  assert.deepEqual(p.refused, ['Results: This typed data was made for another version of its graphic.']);
  assert.deepEqual(p.sent, [], 'the marked command stays the server\'s; the page never writes for it');
});

// THE MARK IS DECIDED PER GRAPHIC (#3287): a Take is marked only when the published panel names the
// page's declared schema for that graphic. A Take of a graphic re-imported with a new schema and not
// yet published is the page's to follow, and its next send after the publish hands it over.
const { readPublishedSchemas, schemaPublished, createPublishedSchemas, RETRY_MS } = await import('../src/control/publishedSchemas.ts');
const v = (n, h = `h${n}`) => ({ n, h });
const reimportedDeclared = readOgrafDeclared(reimported);
const reimportedEnvelope = (values) => ({ ...envelope(values), schema: describeOgraf(reimported.manifest).schema });
const markFacts = (known, newest, graphicDeclared) => ({
  published: true,
  serverFollows: true,
  optimistic: false,
  schemaPublished: schemaPublished(known, newest, 'Results', graphicDeclared),
  declared: graphicDeclared,
});

test('#3287: a Take whose declared schema the published panel does not name is unmarked, and the page follows it', () => {
  const known = readPublishedSchemas(v(5), [{ name: 'Results', typedSchema: schema }]);
  const facts = markFacts(known, v(5), reimportedDeclared);
  const take = withServerFollow({ status: 'ok', typed: reimportedEnvelope({ title: 'Final', round: 2 }) }, facts);
  assert.equal(take.follow, undefined, 'the server would skip it: the published panel still names the old schema');
  const p = page({ published: true });
  p.state.declared = reimportedDeclared;
  p.state.typedAired = { Results: take.typed };
  p.hear({ t: 'update', data: {}, oid: 'take', typed: take.typed }, true);
  p.state.tree = { match: { round: 3 } };
  p.pass();
  assert.deepEqual(p.sent.map((s) => s.typed.values.round), [3], 'the page writes the bound value itself');
  assert.deepEqual(p.refused, []);
  assert.equal(serverFollowMark(facts), null, 'its own sends stay unmarked until the publish');
});

test('#3287: a Take whose declared schema the published panel names is marked, and the page does not write for it', () => {
  const known = readPublishedSchemas(v(5), [{ name: 'Results', typedSchema: schema }]);
  const facts = markFacts(known, v(5), declared);
  const take = withServerFollow({ status: 'ok', typed: envelope({ title: 'Final', round: 2 }) }, facts);
  assert.deepEqual(take.follow, typedFollowMark(declared));
  const p = page({ published: true });
  p.hear({ t: 'update', data: {}, oid: 'take', typed: take.typed, follow: take.follow }, true);
  p.state.tree = { match: { round: 3 } };
  p.pass();
  assert.deepEqual(p.sent, [], 'the server follows it; the page never writes too');
  assert.equal(schemaPublished(readPublishedSchemas(v(5), [{ name: 'Results' }]), v(5), 'Results', declared), true, 'an entry an older build published is followed as before');
  assert.equal(schemaPublished(readPublishedSchemas(v(5), [{ name: 'Other', typedSchema: schema }]), v(5), 'Results', declared), false, 'a graphic the panel does not carry yet');
  assert.equal(schemaPublished(null, v(5), 'Results', declared), false, 'nothing read yet');
});

test('#3287: another page\'s publish moves the published schema, and the mark follows it', () => {
  // Published with the old schema; this page's copy already holds the re-import.
  let known = readPublishedSchemas(v(5), [{ name: 'Results', typedSchema: schema }]);
  assert.equal(serverFollowMark(markFacts(known, v(5), reimportedDeclared)), null);
  // Another page publishes the re-import as version 6: announced before this page reads its panel.
  assert.equal(serverFollowMark(markFacts(known, v(6), declared)), null, 'a panel read behind the newest publication decides nothing');
  const read = readPublishedSchemas(v(6), [{ name: 'Results', typedSchema: describeOgraf(reimported.manifest).schema }]);
  known = read;
  assert.deepEqual(serverFollowMark(markFacts(known, v(6), reimportedDeclared)), typedFollowMark(reimportedDeclared), 'the re-import is published: its Takes go to the server');
  assert.equal(serverFollowMark(markFacts(known, v(6), declared)), null, 'a page still on the old copy keeps its Take');
  assert.equal(serverFollowMark(markFacts(readPublishedSchemas(v(5), [{ name: 'Results', typedSchema: schema }]), v(6), declared)), null, 'a late read of an older panel decides nothing');
  // The page that followed its unmarked Take hands it over at its next send.
  const p = page({ published: true });
  p.state.declared = reimportedDeclared;
  p.state.typedAired = { Results: reimportedEnvelope({ title: 'Final', round: 2 }) };
  p.hear({ t: 'update', data: {}, oid: 'take', typed: p.state.typedAired.Results }, true);
  p.state.tree = { match: { round: 3 } };
  p.pass();
  assert.equal(p.sent.length, 1);
  p.hear({ t: 'update', data: {}, oid: 'next', typed: p.sent[0].typed, follow: serverFollowMark(markFacts(known, v(6), reimportedDeclared)) }, true);
  p.state.tree = { match: { round: 4 } };
  p.pass();
  assert.equal(p.sent.length, 1, 'the server follows it from there');
});

/** The store with a read the test answers and a clock it runs. */
function schemaStore() {
  const reads = [];
  const waits = [];
  const store = createPublishedSchemas({
    read: () => new Promise((resolve, reject) => reads.push({ resolve, reject })),
    later: (ms, run) => {
      const wait = { ms, run, cancelled: false };
      waits.push(wait);
      return () => (wait.cancelled = true);
    },
  });
  return { store, reads, waits };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
const oldPanel = [{ name: 'Results', typedSchema: schema }];
const newPanel = [{ name: 'Results', typedSchema: describeOgraf(reimported.manifest).schema }];

test('#3287 store: the boot read decides, a newer publication is read, and a failed or behind read is tried again', async () => {
  const { store, reads, waits } = schemaStore();
  store.held(v(5), oldPanel);
  store.newest(v(5), true);
  assert.equal(reads.length, 0, 'the boot read is of the newest publication');
  assert.equal(store.published('Results', declared), true);
  store.newest(v(6), true);
  assert.equal(store.published('Results', declared), false, 'another page published: unknown until read');
  assert.equal(reads.length, 1);
  reads[0].reject(new Error('offline'));
  await tick();
  assert.deepEqual(waits.map((w) => w.ms), [RETRY_MS[0]], 'a failed read is tried again');
  waits[0].run();
  assert.equal(reads.length, 2);
  reads[1].resolve({ ver: v(5), panel: oldPanel });
  await tick();
  assert.deepEqual(waits.map((w) => w.ms), [RETRY_MS[0], RETRY_MS[1]], 'a read behind the newest is tried again, later');
  assert.equal(store.published('Results', declared), false);
  waits[1].run();
  reads[2].resolve({ ver: v(6), panel: newPanel });
  await tick();
  assert.equal(store.published('Results', reimportedDeclared), true, 'the re-import is published: its Takes go to the server');
  assert.equal(store.published('Results', declared), false);
  assert.equal(waits.length, 2, 'nothing more to read');
});

test('#3287 store: publication numbers that start again after an unpublish are a new publication', async () => {
  const { store, reads } = schemaStore();
  store.held(v(7, 'a'), oldPanel);
  store.newest(v(7, 'a'), true);
  store.newest(v(1, 'b'), true);
  assert.equal(store.published('Results', declared), false, 'the old panel no longer decides');
  reads[0].resolve({ ver: v(1, 'b'), panel: newPanel });
  await tick();
  assert.equal(store.published('Results', reimportedDeclared), true);
});

test('#3341 store: a peer still announcing a higher number from before an unpublish does not hold the current panel back', async () => {
  const { store, reads, waits } = schemaStore();
  // Republished as 1 after an unpublish; an output open from before still announces 7.
  store.held(v(1, 'new'), newPanel);
  store.newest([v(1, 'new'), v(7, 'old')], true);
  assert.equal(store.published('Results', reimportedDeclared), false, 'unknown until read');
  reads[0].resolve({ ver: v(1, 'new'), panel: newPanel });
  await tick();
  assert.equal(store.published('Results', reimportedDeclared), false, 'one read behind is only tried again');
  assert.deepEqual(waits.map((w) => w.ms), [RETRY_MS[0]]);
  waits[0].run();
  reads[1].resolve({ ver: v(1, 'new'), panel: newPanel });
  await tick();
  assert.equal(store.published('Results', reimportedDeclared), false, 'two reads are still only tried again');
  waits[1].run();
  reads[2].resolve({ ver: v(1, 'new'), panel: newPanel });
  await tick();
  assert.equal(store.published('Results', reimportedDeclared), true, 'the read answers the current publication three times: the old announcement is stale');
  assert.equal(store.published('Results', declared), false);
  assert.deepEqual(waits.slice(2).map((w) => w.ms), [RETRY_MS[RETRY_MS.length - 1]], 'only a slow recheck while the stale stamp is announced');
  store.newest([v(1, 'new'), v(7, 'old')], true);
  assert.equal(reads.length, 3, 'the stale announcement heard again starts nothing');
  // A real publication after it still closes the gate until read.
  store.newest([v(2, 'next'), v(7, 'old')], true);
  assert.equal(store.published('Results', reimportedDeclared), false, 'a newer publication: unknown until read');
  reads[3].resolve({ ver: v(2, 'next'), panel: oldPanel });
  await tick();
  assert.equal(store.published('Results', declared), true);
});

test('#3341 store: a stamp found stale is read again, and becomes current when a later publish repeats it', async () => {
  const { store, reads, waits } = schemaStore();
  store.held(v(6, 'six'), oldPanel);
  store.newest([v(6, 'six'), v(7, 'old')], true);
  for (let i = 0; i < 3; i++) {
    reads[i].resolve({ ver: v(6, 'six'), panel: oldPanel });
    await tick();
    if (i < 2) waits[i].run();
  }
  assert.equal(store.published('Results', declared), true, '7 is stale; 6 decides');
  // The production is published again as 7 with the same content: the same stamp, and nothing new
  // is announced. The slow recheck reads it, and 7 decides again.
  const recheck = waits[waits.length - 1];
  assert.equal(recheck.ms, RETRY_MS[RETRY_MS.length - 1]);
  recheck.run();
  reads[3].resolve({ ver: v(7, 'old'), panel: newPanel });
  await tick();
  assert.equal(store.published('Results', declared), false, "6's schema no longer decides");
  assert.equal(store.published('Results', reimportedDeclared), true, "7's does");
});

test('#3341 store: reads that answer a publication nothing announces never make an announcement stale', async () => {
  const { store, reads, waits } = schemaStore();
  store.held(v(5), oldPanel);
  store.newest([v(6)], true);
  for (let i = 0; i < 4; i++) {
    reads[i].resolve({ ver: v(5), panel: oldPanel });
    await tick();
    waits[i].run();
  }
  assert.equal(store.published('Results', declared), false, 'only the announced 6 decides');
  reads[4].resolve({ ver: v(6), panel: newPanel });
  await tick();
  assert.equal(store.published('Results', reimportedDeclared), true);
});

test('#3341 store: a failed read breaks the run, and a tie on the number is read before it decides', async () => {
  const { store, reads, waits } = schemaStore();
  store.held(v(1, 'new'), newPanel);
  store.newest([v(1, 'new'), v(7, 'old')], true);
  reads[0].resolve({ ver: v(1, 'new'), panel: newPanel });
  await tick();
  waits[0].run();
  reads[1].reject(new Error('offline'));
  await tick();
  waits[1].run();
  reads[2].resolve({ ver: v(1, 'new'), panel: newPanel });
  await tick();
  waits[2].run();
  reads[3].resolve({ ver: v(1, 'new'), panel: newPanel });
  await tick();
  assert.equal(store.published('Results', reimportedDeclared), false, 'two answers since the failure are not yet three');
  const tie = schemaStore();
  tie.store.held(v(3, 'aa'), newPanel);
  tie.store.newest([v(3, 'aa'), v(3, 'zz')], true);
  assert.equal(tie.store.published('Results', reimportedDeclared), false, 'the other publication of the same number may be the current one');
  assert.equal(tie.reads.length, 1);
  tie.reads[0].resolve({ ver: v(3, 'zz'), panel: oldPanel });
  await tick();
  assert.equal(tie.store.published('Results', declared), true, 'it was: its panel decides');
});

test('#3287 store: a read for a publication the page has moved past, or for a production it left, is dropped', async () => {
  const { store, reads, waits } = schemaStore();
  store.held(v(5), oldPanel);
  store.newest(v(6), true);
  store.newest(v(7), true);
  assert.equal(reads.length, 2, 'the newer publication is read at once');
  reads[1].resolve({ ver: v(7), panel: newPanel });
  await tick();
  reads[0].resolve({ ver: v(6), panel: oldPanel });
  await tick();
  assert.equal(store.published('Results', reimportedDeclared), true, 'the late read of 6 never replaces 7');
  store.newest(v(8), false);
  assert.equal(reads.length, 2, 'nothing to read for: no typed graphic, or unpublished');
  store.reset();
  assert.equal(store.published('Results', reimportedDeclared), false);
  assert.equal(waits.length, 0);
});

test('an untouched seed: only a field connected or pointed elsewhere since the page started from it is followed (#4066)', () => {
  const start = { Results: { title: 'match.name', round: 'match.round' }, Other: { round: 'match.round' } };
  assert.deepEqual(connectedSince(start, start), {}, 'nothing connected since: the seed moves nothing by itself');
  assert.deepEqual(connectedSince(start, { Results: { title: 'match.name' } }), {}, 'a disconnected field is not followed');
  assert.deepEqual(connectedSince(start, { ...start, Results: { ...start.Results, round: 'final.round' } }), { Results: { round: 'final.round' } }, 'the field, not its neighbour');
  assert.deepEqual(connectedSince(undefined, start), start, 'nothing was connected at the start');
  assert.deepEqual(connectedSince({}, { constructor: { valueOf: 'a.b' } }), { constructor: { valueOf: 'a.b' } }, 'names Object already has');
  assert.deepEqual(connectedSince(start, undefined), {});

  // Pointed elsewhere and back, or disconnected and connected again: still the operator's.
  for (const between of [{ ...start, Results: { ...start.Results, round: 'final.round' } }, { Results: { title: 'match.name' }, Other: start.Other }, undefined]) {
    const kept = stillConnected(start, between);
    assert.equal(connectedSince(kept, start).Results.round, 'match.round');
    assert.equal(connectedSince(stillConnected(kept, start), start).Results.round, 'match.round');
  }
  assert.deepEqual(stillConnected(start, start), start);
  assert.deepEqual(stillConnected(undefined, start), {});

  // As the page asks: the title's shared value is another than the one on air, and stays there.
  const p = page();
  const now = { Results: { title: 'match.name', round: 'match.round' } };
  p.state.tree = { match: { name: 'Seeded', round: 5 } };
  p.state.typedAired = { Results: envelope({ title: 'On air', round: 2 }) };
  const pass = (bound) =>
    p.follow.pass(
      {
        typedAired: p.state.typedAired,
        unpublished: true,
        readable: true,
        decide: (graphic, aired) => (bound[graphic] ? typedSendFor({ typed: aired }, { declared, bindings: bound[graphic], tree: p.state.tree, treeRead: true, published: false, presence: joined, showId: 's1' }) : { status: 'none' }),
        outputs: () => null,
      },
      { send: async (graphic, typed) => (p.sent.push(typed.values), (p.state.typedAired = { [graphic]: typed }), true), refused: () => assert.fail('refused') },
    );
  pass(connectedSince({ Results: { title: 'match.name' } }, { Results: { title: 'match.name' } }));
  assert.deepEqual(p.sent, []);
  pass(connectedSince({ Results: { title: 'match.name' } }, now));
  pass(connectedSince({ Results: { title: 'match.name' } }, now));
  assert.deepEqual(p.sent, [{ title: 'On air', round: 5 }], 'the connected field, once');
  pass(now);
  assert.deepEqual(p.sent.at(-1), { title: 'Seeded', round: 5 }, 'a changed value makes every field follow again');
});
