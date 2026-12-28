// guards: src/control/dockPick.ts
//
// THE PERMANENT DOCK LINK (docs/work-specs/obs-scene-operations/spec.md AC-9, ruling R2): the pick
// kept per account, what a pick resolves to (deleted, unpublished, revoked, another account), the
// switch refusal and the question it asks. Pure, in Node.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { dockRecordDeleted, readDockPick, writeDockPick, resolveDockPick, goneWords, reportingLinks, switchRefusal, switchQuestion, NO_LINKS, LIST_LINE } = await import('../src/control/dockPick.ts');

const PICK = { account: 'acct-a', id: 'show-1', name: 'Friday Show', teamId: null };
const TEAM_PICK = { account: 'acct-a', id: 'show-2', name: 'Team Show', teamId: 'team-1' };
const choice = (id, teamId = null) => ({ id, name: id, teamId });
const held = (...ids) => (id) => ids.includes(id);

test('AC-9: a pick is stored per account and read back only by that account', () => {
  const text = writeDockPick(PICK);
  assert.deepEqual(readDockPick(text, 'acct-a'), PICK);
  // Another account on the same profile reads no pick, whatever the text holds.
  assert.equal(readDockPick(text, 'acct-b'), null);
  assert.deepEqual(readDockPick(writeDockPick(TEAM_PICK), 'acct-a'), TEAM_PICK);
  // Nothing stored, or text that is not a pick, is no pick: the list shows.
  for (const bad of [null, '', 'not json', 'null', '[]', '{"account":"acct-a"}', '{"account":"acct-a","id":""}', '{"account":"acct-a","id":7}']) {
    assert.equal(readDockPick(bad, 'acct-a'), null, String(bad));
  }
  // A record without a name or team still opens: its name is empty, it has no team.
  assert.deepEqual(readDockPick('{"account":"acct-a","id":"x","teamId":""}', 'acct-a'), { account: 'acct-a', id: 'x', name: '', teamId: null });
});

test('AC-9: no pick lists; a listed pick opens; nothing opens before the list is read', () => {
  assert.deepEqual(resolveDockPick({ pick: null, listed: null, teams: null, held: held() }), { kind: 'none' });
  assert.deepEqual(resolveDockPick({ pick: PICK, listed: null, teams: new Set(), held: held('show-1') }), { kind: 'reading' });
  assert.deepEqual(resolveDockPick({ pick: PICK, listed: [choice('show-1')], teams: null, held: held() }), { kind: 'open', id: 'show-1' });
  // A team pick still listed opens before the teams are read: the server's list is the answer.
  assert.deepEqual(resolveDockPick({ pick: TEAM_PICK, listed: [choice('show-2', 'team-1')], teams: null, held: held() }), { kind: 'open', id: 'show-2' });
});

test('AC-9: a pick that is deleted, unpublished or revoked is named as such', () => {
  // Deleted: not published, and the account holds no record of it.
  const deleted = resolveDockPick({ pick: PICK, listed: [choice('other')], teams: new Set(), held: held() });
  assert.deepEqual(deleted, { kind: 'gone', why: 'deleted', name: 'Friday Show' });
  assert.equal(goneWords(deleted), 'Friday Show was deleted.');
  // Unpublished: the record is still the account's, with no published output.
  const unpublished = resolveDockPick({ pick: PICK, listed: [], teams: new Set(), held: held('show-1') });
  assert.deepEqual(unpublished, { kind: 'gone', why: 'unpublished', name: 'Friday Show' });
  assert.equal(goneWords(unpublished), 'Friday Show is not published.');
  // Revoked: a team pick, not listed, and this account is no longer in its team.
  const revoked = resolveDockPick({ pick: TEAM_PICK, listed: [], teams: new Set(['team-9']), held: held('show-2') });
  assert.deepEqual(revoked, { kind: 'gone', why: 'revoked', name: 'Team Show' });
  assert.match(goneWords(revoked), /no longer shared with you/);
  // Still in the team: a team production unpublished or deleted reads as such, not as revoked.
  assert.equal(resolveDockPick({ pick: TEAM_PICK, listed: [], teams: new Set(['team-1']), held: held('show-2') }).why, 'unpublished');
  assert.equal(resolveDockPick({ pick: TEAM_PICK, listed: [], teams: new Set(['team-1']), held: held() }).why, 'deleted');
  // A team pick waits for the teams; teams that could not be read name no cause they do not know.
  assert.deepEqual(resolveDockPick({ pick: TEAM_PICK, listed: [], teams: null, held: held() }), { kind: 'reading' });
  assert.equal(resolveDockPick({ pick: TEAM_PICK, listed: [], teams: 'unread', held: held() }).why, 'unavailable');
  // A pick stored with no name is still named.
  assert.equal(goneWords(resolveDockPick({ pick: { ...PICK, name: '' }, listed: [], teams: new Set(), held: held() })), 'The production was deleted.');
});

test('a listed pick whose record has not arrived is not called deleted (#4774)', () => {
  const at = (over) => resolveDockPick({ pick: PICK, listed: [choice('show-1')], teams: new Set(), held: held(), missing: 'show-1', ...over });
  assert.deepEqual(at({}), { kind: 'gone', why: 'not-here', name: 'Friday Show' });
  assert.match(goneWords(at({})), /^Friday Show is published, but its rundown has not reached this browser yet\./);
  // The mark is about that production alone, and a new pick clears it.
  assert.deepEqual(at({ missing: 'other' }), { kind: 'open', id: 'show-1' });
  assert.deepEqual(at({ missing: null }), { kind: 'open', id: 'show-1' });
  // No longer listed: the rules above decide.
  assert.equal(at({ listed: [] }).why, 'deleted');
  assert.equal(at({ listed: [], held: held('show-1') }).why, 'unpublished');
});

test('a record is deleted when it was open here, or is known as deleted and has no team (#4774)', () => {
  assert.equal(dockRecordDeleted({ wasHeld: true, teamId: null, marked: false }), true);
  assert.equal(dockRecordDeleted({ wasHeld: true, teamId: 'team-1', marked: false }), true);
  assert.equal(dockRecordDeleted({ wasHeld: false, teamId: null, marked: true }), true);
  assert.equal(dockRecordDeleted({ wasHeld: false, teamId: 'team-1', marked: true }), false, 'a move to a team leaves the mark too');
  assert.equal(dockRecordDeleted({ wasHeld: false, teamId: null, marked: false }), false);
});

test("AC-9: another account's pick on this profile opens nothing for this one", () => {
  // The stored record is acct-a's; acct-b reads no pick from it, so it resolves to the list.
  const stored = writeDockPick(PICK);
  const pick = readDockPick(stored, 'acct-b');
  assert.deepEqual(resolveDockPick({ pick, listed: [choice('show-1')], teams: new Set(), held: held('show-1') }), { kind: 'none' });
});

const peer = (id, extra = {}) => ({ kind: 'output', id, at: 1, engine: 'obs', ...extra });

test('R2: the links reporting, a scene link by its scene, any other link at an unknown position', () => {
  const names = new Map([['s1', 'Desk']]);
  const links = reportingLinks(
    [
      peer('a', { scene: { id: 's1', known: true, obs: 'program' } }),
      // The same output twice: the newer entry counts once.
      peer('b', { at: 1, scene: { id: 's2', known: true, obs: 'program' }, name: 'Old' }),
      peer('b', { at: 2, scene: { id: 's2', known: true }, name: 'Wide' }),
      peer('c', { name: 'Whole' }),
      peer('d'),
      { kind: 'operator', id: 'op', at: 1 },
    ],
    (id) => names.get(id),
  );
  assert.deepEqual(links, [
    { name: 'Desk', position: 'program' },
    { name: 'Wide', position: 'unknown' },
    { name: 'Whole', position: 'unknown' },
    { name: 'The output link', position: 'unknown' },
  ]);
  assert.deepEqual(reportingLinks([], () => undefined), []);
});

const FREE = { sending: false, airRead: true, linksRead: true, links: [] };

test('R2: a switch is refused while a send is pending, air is unread, or a link is on Program or unknown', () => {
  assert.equal(switchRefusal(FREE), null);
  // No link reporting does not block: the production has nothing in OBS to lose control of.
  assert.equal(switchRefusal({ ...FREE, links: [{ name: 'Desk', position: 'hidden' }, { name: 'Wide', position: 'preview' }] }), null);
  assert.match(switchRefusal({ ...FREE, sending: true }), /still being sent or is not confirmed/);
  assert.match(switchRefusal({ ...FREE, airRead: false }), /has not been read/);
  assert.match(switchRefusal({ ...FREE, linksRead: false }), /cannot be heard/);
  assert.equal(switchRefusal({ ...FREE, links: [{ name: 'Wide', position: 'preview' }, { name: 'Desk', position: 'program' }] }), 'Desk is on Program in OBS.');
  assert.match(switchRefusal({ ...FREE, links: [{ name: 'Whole', position: 'unknown' }] }), /^Whole reports no OBS position/);
  // Program is named before an unknown link, a send before everything.
  assert.match(switchRefusal({ ...FREE, links: [{ name: 'Whole', position: 'unknown' }, { name: 'Desk', position: 'program' }] }), /^Desk/);
  assert.match(switchRefusal({ sending: true, airRead: false, linksRead: false, links: [{ name: 'Desk', position: 'program' }] }), /still being sent/);
});

test('R2: a production no longer published can be left once nothing is pending', () => {
  // Deleted or swept while the dock was open: its air and Presence cannot be read any more, and
  // nothing can be sent through it, so they do not hold the operator in it.
  const gone = { sending: false, airRead: false, linksRead: false, links: [{ name: 'Desk', position: 'program' }], unlisted: true };
  assert.equal(switchRefusal(gone), null);
  assert.equal(switchRefusal({ ...FREE, links: [{ name: 'Desk', position: 'program' }], unlisted: true }), null);
  assert.match(switchRefusal({ ...gone, sending: true }), /still being sent/);
  assert.match(switchRefusal({ ...gone, unlisted: false }), /has not been read/);
});

test('R2: the question names both productions and what stays on in the one left', () => {
  assert.equal(switchQuestion('Friday', 'Monday', 0), 'Leave Friday and open Monday? Nothing is on air in it. Nothing is sent to either.');
  assert.match(switchQuestion('Friday', 'Monday', 1), /1 graphic stays on in it\./);
  assert.match(switchQuestion('Friday', 'Monday', 3), /3 graphics stay on in it\./);
  assert.equal(NO_LINKS, 'No links reporting for this production');
  assert.match(LIST_LINE, /Only published productions/);
});

test('R2: a dock press sending or not confirmed counts as a pending send; landed and refused do not', async () => {
  const { pressesUnsettled } = await import('../src/control/dockPick.ts');
  assert.equal(pressesUnsettled([]), false);
  assert.equal(pressesUnsettled([{ phase: 'landed' }, { phase: 'refused' }]), false);
  assert.equal(pressesUnsettled([{ phase: 'landed' }, { phase: 'sending' }]), true);
  assert.equal(pressesUnsettled(new Map([['c', { phase: 'unconfirmed' }]]).values()), true);
});
