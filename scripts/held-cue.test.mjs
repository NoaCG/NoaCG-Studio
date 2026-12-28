// guards: src/model/heldCue.ts, src/model/controlCue.ts, src/control/controlSend.ts
//
// LOCKED DEVICE CUES (docs/work-specs/agent-whole-show/spec.md L1-L6, AC-1 to AC-4), run in Node. A cue
// that came with a delivery holds its message in a record no sender reads; a person's test of exactly
// that message, to exactly that address, is what turns it into an ordinary cue.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import './lib/tsResolve.mjs';

const { readControl, readLocked, controlReadOnly, controlKeep, controlFrozen, CONTROL_KEPT } = await import('../src/model/controlCue.ts');
const { allowedBy, holdControl, openedCue, seenNow, stillLocked, testAddress, testsLeft, unlockedBy } = await import('../src/model/heldCue.ts');
const { controlBlocker, neverSent, controlDetails, testBlocker, controlKindName, controlRowSummary } = await import('../src/control/controlSend.ts');
const { oscRequest, hasOscOut } = await import('../src/control/oscSend.ts');
const { cueToSend } = await import('../src/control/practiceCues.ts');
const { httpTake } = await import('../src/control/httpSend.ts');
const { midiTake } = await import('../src/control/midiSend.ts');
const { companionTake, companionPlaces } = await import('../src/control/companionSend.ts');
const { directBlocker, stepBlocker, takeBlockerFor } = await import('../src/control/takeBlockers.ts');
const { togetherPlan } = await import('../src/control/serverPlayout.ts');
const { copyClip, pasteCopies } = await import('../src/model/cueClipboard.ts');
const { mergeTeamShow } = await import('../src/model/teamShowMerge.ts');
const { heldTests, TEST_NOT_SAVED } = await import('../src/control/heldTest.ts');
const { liveRundownRefusal, replaceRundown, rundownSlice } = await import('../src/model/rundownHistory.ts');
const { throughMisfit } = await import('../src/model/showFolders.ts');

const osc = (extra = {}) => ({ v: 1, kind: 'osc', destinationId: 'desk', address: '/cue/go', args: [{ type: 's', value: '5' }], ...extra });
const http = { v: 1, kind: 'http', method: 'POST', url: 'http://192.168.1.50/api/go' };
const midi = { v: 1, kind: 'midi', port: 'Desk', type: 'note-on', channel: '1', data1: '60', data2: '127' };
const companion = { v: 1, kind: 'companion', address: '127.0.0.1:8000', page: 1, row: 0, column: 0, name: 'Cam 1', pageName: 'Cams' };
const out = { address: '/cue/release', args: [] };
const desk = { id: 'desk', name: 'Lighting desk', host: '192.168.1.40', port: 8830 };
const cue = (id, control) => ({ id, sourceId: '', source: 'control', label: id, values: {}, control });
const locked = (id, message = osc()) => cue(id, holdControl(message));
const show = (cues, extra = {}) => ({ id: 's', name: 'S', version: 2, graphics: [], cues, folders: [], playoutItems: [], oscDestinations: [desk], updatedAt: '2026-01-01T00:00:00.000Z', ...extra });
const sentTo = (message, d = [desk]) => ({ message, to: testAddress(message, d) });

test('no sender gets a message out of a locked cue, whatever its kind', async () => {
  const never = { sendId: () => 'x', send: () => assert.fail('nothing may leave') };
  for (const message of [osc({ out }), http, midi, companion]) {
    const c = locked('L', message);
    assert.equal(readControl(c.control), null);
    assert.equal(controlReadOnly(c), true, 'what a build from before the lock sees: a cue it cannot read');
    assert.equal(controlBlocker(c, [desk], true), stillLocked('L'));
    assert.equal(oscRequest(c, [desk], 'x').ok, false);
    assert.equal(oscRequest(c, [desk], 'x', 'out').ok, false);
    assert.equal(hasOscOut(c), false);
    for (const take of [httpTake, midiTake, companionTake]) assert.equal((await take(c, 'Take', 'take', never)).ok, false);
    assert.deepEqual(companionPlaces([c]), {}, 'nor is its button asked about');
  }
});

test('a send refuses a locked cue and one without its file, on the cue as stored, and no other', () => {
  assert.equal(neverSent(locked('L')), stillLocked('L'));
  assert.equal(neverSent(cue('Sting', { v: 1, kind: 'wanted', file: 'clip', name: 'Opening' })), 'Sting has no file yet. Choose one.');
  for (const message of [osc(), http, midi, companion]) assert.equal(neverSent(cue('A', message)), null);
});

test('the modules that send never name the reader of locked cues, but for the one that opens them in practice', () => {
  const dir = fileURLToPath(new URL('../src/control/', import.meta.url));
  const senders = readdirSync(dir).filter((f) => f.endsWith('.ts') && f !== 'controlSend.ts');
  assert.ok(senders.length > 50);
  const naming = senders.filter((f) => /readLocked|openedCue|shownControl|heldCue/.test(readFileSync(join(dir, f), 'utf8')));
  assert.deepEqual(naming, ['practiceCues.ts']);
});

test('a locked cue is opened for a send only with the proof of a practice page', () => {
  const cue = locked('Lights');
  assert.equal(cueToSend(cue), cue, 'an ordinary page has no proof');
  assert.equal(cueToSend(cue, null), cue);
  assert.equal(controlBlocker(cueToSend(cue), [desk], true), stillLocked('Lights'));
  assert.equal(controlBlocker(cueToSend(cue, {}), [desk], true), null);
});

test('an All together folder with a locked cue refuses the whole Take and names it', () => {
  const plan = togetherPlan([locked('Lights')], { items: [], addressOf: () => '', graphicOf: () => null, ability: null, controlBlockerOf: (c) => controlBlocker(c, [desk], true) });
  assert.match(JSON.stringify(plan), /Lights is locked until you test it or allow it/);
});

test('each place a Take is judged refuses it: the Take, a direct shortcut and a folder step', () => {
  const ctx = { controlBlocker: (c) => controlBlocker(c, [desk], true) };
  for (const judge of [takeBlockerFor, stepBlocker, (c) => directBlocker(c, ctx, {})]) assert.equal(judge(locked('L'), ctx), stillLocked('L'));
});

test('the message reaches a sender only through readControl', () => {
  for (const file of ['oscSend', 'httpSend', 'midiSend', 'companionSend']) {
    const text = readFileSync(new URL(`../src/control/${file}.ts`, import.meta.url), 'utf8').replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, '');
    assert.doesNotMatch(text.replaceAll('readControl(cue.control)', ''), /cue\.control/, file);
  }
});

test('its row and its test read the message in the open', () => {
  assert.equal(controlRowSummary(locked('L'), [desk]), 'Lighting desk  /cue/go  "5"');
  assert.equal(controlKindName(locked('L', midi)), 'MIDI cue');
  assert.equal(throughMisfit(locked('L', http), []), 'an HTTP cue');
  assert.equal(testBlocker(locked('L'), [desk], true), null);
  assert.equal(testBlocker(locked('L'), [{ ...desk, host: '' }], true), 'Lighting desk has no address yet.');
  assert.match(testBlocker(locked('L'), [desk], false), /Connect NoaCG Bridge/);
  const plain = cue('P', osc());
  assert.equal(openedCue(plain), plain);
});

test('a test unlocks the cue it tested, and an On Out needs its own', () => {
  assert.deepEqual(unlockedBy(holdControl(http), 'take', { message: http }, []), http);
  // A team's database hands a record back with its members in another order.
  assert.deepEqual(unlockedBy(holdControl(osc({ out: { args: [], address: '/r' } })), 'out', sentTo(osc({ out: { address: '/r', args: [] } })), [desk])?.kind, 'held');
  const both = osc({ out });
  const half = unlockedBy(holdControl(both), 'take', sentTo(both), [desk]);
  assert.deepEqual(testsLeft(half, [desk]), ['out']);
  assert.deepEqual(readLocked(half), half);
  assert.deepEqual(unlockedBy(half, 'out', sentTo(both), [desk]), both);
});

test('a message or an address changed since the press stays locked', () => {
  const held = holdControl(osc());
  assert.equal(unlockedBy(held, 'take', sentTo(osc({ address: '/other' })), [desk]), null);
  assert.equal(unlockedBy(held, 'take', sentTo(osc()), [{ ...desk, host: '10.0.0.9' }]), null);
  assert.equal(unlockedBy(held, 'take', sentTo(osc()), []), null, 'its destination is gone');
  // Take tested at the old address, by whichever build changed it, does not count for the new one.
  const both = osc({ out });
  const half = unlockedBy(holdControl(both), 'take', sentTo(both), [desk]);
  const moved = [{ ...desk, port: 9000 }];
  const after = unlockedBy(half, 'out', sentTo(both, moved), moved);
  assert.deepEqual(testsLeft(after, moved), ['take']);
});

test('the write gate: a locked cue is an ordinary row, and only its own message comes out', () => {
  const before = show([locked('L'), locked('M', http)]);
  const kept = controlKeep(before);
  const after = (cues) => show(cues);
  assert.equal(controlFrozen(kept, after([{ ...locked('L'), label: 'New', folderId: 'f' }, locked('M', http)])), null, 'renamed and moved');
  assert.equal(controlFrozen(kept, after([locked('M', http)])), null, 'deleted');
  assert.equal(controlFrozen(kept, after([locked('L'), locked('M', http), locked('copy')])), null, 'copied, still locked');
  assert.equal(controlFrozen(kept, after([locked('L'), locked('M', http), cue('copy', osc())])), CONTROL_KEPT, 'never copied open');
  assert.equal(controlFrozen(kept, after([cue('L', osc()), locked('M', http)])), CONTROL_KEPT, 'never opened by the way');
  const write = (control) => new Map([['L', JSON.stringify(control)]]);
  assert.equal(controlFrozen(kept, after([cue('L', osc()), locked('M', http)]), undefined, write(osc())), null);
  assert.equal(controlFrozen(kept, after([cue('L', http), locked('M', http)]), undefined, write(http)), CONTROL_KEPT, 'nor with another message');
  const later = { v: 2, kind: 'held', message: osc() };
  // As every build meets a kind it does not know, the ones before the lock included: no rename, copy or removal.
  const old = controlKeep(show([cue('X', later)]));
  for (const cues of [[], [{ ...cue('X', later), label: 'New' }], [cue('X', later), cue('Y', later)]]) assert.equal(controlFrozen(old, after(cues)), CONTROL_KEPT);
  assert.equal(controlFrozen(old, after([cue('X', later), { id: 'G', sourceId: 'g', label: 'G', values: {} }])), null, 'any other write keeps it');
});

test('copy and paste keep the lock', () => {
  const rec = show([locked('L')]);
  let n = 0;
  const pasted = pasteCopies(rec, copyClip(rec, ['L']), { after: 'L' }, () => `n${++n}`);
  assert.deepEqual(pasted.cues.map((c) => c.control), [holdControl(osc()), holdControl(osc())]);
});

test('undo of the unlock locks again, redo unlocks, and an owed On Out refuses it', () => {
  const was = show([locked('L')]);
  const now = show([cue('L', osc())]);
  const back = replaceRundown(now, rundownSlice(now), rundownSlice(was));
  assert.equal(back.refused, null);
  assert.deepEqual(back.show.cues[0].control, holdControl(osc()));
  assert.deepEqual(replaceRundown(back.show, rundownSlice(back.show), rundownSlice(now)).show.cues[0].control, osc());
  const live = { cues: new Set(), sources: new Set(), folders: new Set(), unidentifiedServer: false };
  assert.equal(liveRundownRefusal(rundownSlice(now), rundownSlice(was), live), null);
  assert.match(liveRundownRefusal(rundownSlice(now), rundownSlice(was), { ...live, owesOut: new Set(['L']) }), /On Out/);
});

test('a merge never opens a message nobody tested', () => {
  const base = show([locked('L')]);
  const ours = show([cue('L', osc())], { updatedAt: '2026-01-02T00:00:00.000Z' });
  const theirs = show([locked('L', osc({ address: '/edited' }))], { updatedAt: '2026-01-03T00:00:00.000Z' });
  for (const [a, b] of [[ours, theirs], [theirs, ours]]) {
    const { control } = mergeTeamShow(base, a, b).doc.cues[0];
    const open = readControl(control);
    assert.ok(open === null || open.address === '/cue/go', JSON.stringify(control));
  }
});

test('the writers of the store: an edit stays locked, and only the recorded test unlocks', async () => {
  const kept = new Map();
  globalThis.localStorage ??= { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, String(v)), removeItem: (k) => void kept.delete(k), key: (i) => [...kept.keys()][i] ?? null, get length() { return kept.size; } };
  const m = await import('../src/model/shows.ts');
  const { show: made } = m.createShowNamedChecked('Evening');
  const seeded = { ...structuredClone(made), oscDestinations: [desk], cues: [locked('L', osc({ out })), locked('C', companion), cue('P', companion)] };
  assert.equal(m.upsertShows([seeded]), null);
  const of = (id) => m.loadShows().find((s) => s.id === made.id).cues.find((c) => c.id === id).control;
  const test = (message) => sentTo(message);

  assert.equal(m.setCueControl(made.id, 'L', (c) => ({ ...c, address: '/new' }), 'osc').error, null);
  const edited = osc({ out, address: '/new' });
  assert.deepEqual(of('L'), holdControl(edited));
  assert.equal(m.setCueControl(made.id, 'L', edited).error, null, 'a whole message given is locked too');
  assert.deepEqual(of('L'), holdControl(edited));

  assert.match(m.recordCueTest(made.id, 'L', 'take', test(osc({ out }))).error, /stays locked/, 'the message before the edit');
  assert.equal(m.recordCueTest(made.id, 'L', 'take', test(edited)).error, null);
  assert.ok(readLocked(of('L')));
  assert.equal(m.saveOscDestination(made.id, { ...desk, host: '10.0.0.9' }).error, null);
  assert.match(m.recordCueTest(made.id, 'L', 'out', test(edited)).error, /stays locked/, 'the address before the change');
  const moved = [{ ...desk, host: '10.0.0.9' }];
  assert.equal(m.recordCueTest(made.id, 'L', 'out', sentTo(edited, moved)).error, null);
  assert.ok(readLocked(of('L')), 'its Take went to the old address');
  assert.equal(m.recordCueTest(made.id, 'L', 'take', sentTo(edited, moved)).error, null);
  assert.deepEqual(of('L'), edited);
  assert.match(m.recordCueTest(made.id, 'L', 'take', sentTo(edited, moved)).error, /stays locked/, 'an ordinary cue records no test');

  const twin = m.duplicateShowChecked(made.id).show;
  assert.deepEqual(twin.cues.find((c) => c.label === 'C').control, holdControl(companion), 'a copied production keeps the lock');
  assert.equal(m.setCompanionAddress(made.id, '127.0.0.1:8000', '10.0.0.5:8000').error, null);
  assert.deepEqual(of('C'), holdControl({ ...companion, address: '10.0.0.5:8000' }));
  assert.deepEqual(of('P'), { ...companion, address: '10.0.0.5:8000' });
  assert.equal(m.updateShowCueChecked(made.id, 'C', { label: 'Camera' }).error, null);
});

test('the list of locked cues shows every part of each message and where it goes (L8)', () => {
  const details = (message, d = [desk]) => controlDetails(message, d);
  assert.deepEqual(details(osc({ out })), [
    { when: 'Take', to: 'Lighting desk 192.168.1.40:8830', what: '/cue/go "5"' },
    { when: 'On Out', to: 'Lighting desk 192.168.1.40:8830', what: '/cue/release' },
  ]);
  assert.equal(details(osc(), [])[0].to, 'no destination');
  assert.deepEqual(details({ ...http, body: '{"go":\n1}' }), [{ when: 'Take', to: http.url, what: 'POST\n{"go":\n1}' }]);
  assert.deepEqual(details(midi), [{ when: 'Take', to: 'Desk', what: 'Note on, 60, 127, channel 1' }]);
  assert.equal(details({ v: 1, kind: 'midi', port: 'Desk', type: 'show', channel: '1', data1: '0', data2: '0', show: { device: '127', format: 'sound', command: 'go', cue: '12', list: '3' } })[0].what, 'Show Control, Go, cue 12, list 3, every device, sound');
  assert.equal(details({ v: 1, kind: 'midi', port: 'Desk', type: 'show', channel: '1', data1: '0', data2: '0', show: { device: '5', format: 'all', command: 'stop', cue: ' ', list: '' } })[0].what, 'Show Control, Stop, no cue named, device 5, all types');
  assert.equal(details(osc({ args: [{ type: 'i', value: '1' }, { type: 'f', value: '1' }] }))[0].what, '/cue/go 1 1 (decimal)');
  // What is read is what is sent: the host the request goes to, and no character that hides or reorders.
  assert.equal(details({ ...http, url: 'http://192.168.1.50\t.evil.com/x' })[0].to, 'http://192.168.1.50.evil.com/x');
  assert.equal(details({ ...http, url: 'http://3232235777/x' })[0].to, 'http://192.168.1.1/x');
  assert.equal(details(osc({ address: '/go\u202e/og', args: [] }))[0].what, '/go\\u{202e}/og');
  assert.deepEqual(details(companion), [{ when: 'Take', to: 'Companion 127.0.0.1:8000', what: '"Cam 1", on Cams, button 1/0/0' }]);
});

test('allowing opens the message that was shown, at the address that was shown, and no other (L8)', () => {
  const held = holdControl(osc({ out }));
  const [seen] = seenNow([cue('A', osc()), cue('L', held)], [desk]);
  assert.equal(seen.cueId, 'L');
  assert.deepEqual(allowedBy(held, seen, [desk]), osc({ out }), 'both messages at once');
  assert.equal(allowedBy(holdControl(osc({ out, address: '/other' })), seen, [desk]), null);
  assert.equal(allowedBy(held, seen, [{ ...desk, host: '10.0.0.9' }]), null);
  assert.equal(allowedBy(osc({ out }), seen, [desk]), null, 'a cue already open');
});

test('one press allows the chosen cues, or none when one of them changed (L8)', async () => {
  const m = await import('../src/model/shows.ts');
  const { show: made } = m.createShowNamedChecked('Allowed');
  assert.equal(m.upsertShows([{ ...structuredClone(made), oscDestinations: [desk], cues: [locked('A', osc({ out })), locked('B', http), locked('C', midi)] }]), null);
  const now = () => m.loadShows().find((s) => s.id === made.id);
  const of = (id) => now().cues.find((c) => c.id === id).control;
  const seen = seenNow(now().cues, now().oscDestinations).map(({ cueId, message, to }) => ({ cueId, message, to }));
  assert.equal(m.setCueControl(made.id, 'B', { ...http, url: 'http://192.168.1.50/api/other' }).error, null);
  assert.match(m.allowLockedCues(made.id, seen).error, /none was allowed/);
  assert.ok(readLocked(of('A')), 'nothing of a refused press is kept');
  const again = seenNow(now().cues, now().oscDestinations).filter((s) => s.cueId !== 'C');
  assert.equal(m.allowLockedCues(made.id, again).error, null);
  assert.deepEqual([of('A'), of('B').url, readLocked(of('C')) !== null], [osc({ out }), 'http://192.168.1.50/api/other', true]);
});

/** A page with one locked cue `L`, whose every wait the test ends by hand. */
function testPage() {
  const page = { alive: true, control: holdControl(osc()), sent: [], recorded: [], notes: [], settle: Promise.resolve(), answer: Promise.resolve({ ok: true, note: 'Sent' }) };
  const io = {
    locked: () => {
      const held = readLocked(page.control);
      return held && {
        blocked: () => null,
        send: () => (page.sent.push(held.message), page.answer),
        record: async () => void page.recorded.push(held.message),
      };
    },
    flush: () => {},
    settled: () => page.settle,
    alive: () => page.alive,
    note: (text) => void page.notes.push(text),
  };
  return { page, io, tests: heldTests() };
}
const deferred = () => {
  let end;
  const promise = new Promise((resolve) => (end = resolve));
  return { promise, end };
};

test('Send test sends what was saved, once, and records what it sent (L2)', async () => {
  const { page, io, tests } = testPage();
  const save = deferred();
  tests.saving('L', save.promise);
  const press = tests.run('L', io);
  assert.equal(await tests.run('L', io), true, 'a second press while the first is out does nothing');
  assert.deepEqual(page.sent, [], 'it waits for the save');
  page.control = holdControl(osc({ address: '/typed' }));
  save.end(true);
  assert.equal(await press, true);
  assert.deepEqual(page.sent, [osc({ address: '/typed' })]);
  assert.deepEqual(page.recorded, [osc({ address: '/typed' })]);
  page.control = osc();
  assert.equal(await tests.run('L', io), false, 'an ordinary cue is an ordinary send');
  assert.equal(page.sent.length, 1);
});

test('Send test sends nothing when the edit before it was not saved (L2)', async () => {
  const { page, io, tests } = testPage();
  const save = deferred();
  tests.saving('L', save.promise);
  tests.saving('other', Promise.resolve(false));
  const press = tests.run('L', io);
  save.end(false);
  await press;
  assert.deepEqual([page.sent, page.recorded, page.notes], [[], [], [TEST_NOT_SAVED]]);
  await tests.run('L', io);
  assert.equal(page.sent.length, 1, 'the next press sends what is stored, which is what is shown by then');
  // The save starts when the box is left, so it can fail before the press arrives.
  await tests.saving('L', Promise.resolve(false));
  await new Promise((resolve) => setTimeout(resolve));
  await tests.run('L', io);
  assert.deepEqual([page.sent.length, page.notes.at(-1)], [1, TEST_NOT_SAVED]);
  await tests.saving('L', Promise.resolve(false));
  await tests.saving('L', Promise.resolve(true));
  await tests.run('L', io);
  assert.equal(page.sent.length, 2, 'a later save that landed is what is sent');
});

test('Send test sends nothing once the production was left, and opens nothing after it (L2)', async () => {
  const { page, io, tests } = testPage();
  const slow = deferred();
  page.settle = slow.promise;
  const press = tests.run('L', io);
  page.alive = false;
  slow.end();
  await press;
  assert.deepEqual([page.sent, page.notes], [[], []]);
  page.alive = true;
  const answer = deferred();
  page.answer = answer.promise;
  const sent = tests.run('L', io);
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(page.sent.length, 1);
  page.alive = false;
  answer.end({ ok: true, note: 'Sent' });
  await sent;
  assert.deepEqual(page.recorded, []);
});
