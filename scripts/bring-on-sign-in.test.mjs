// "Sign in and bring this production" (#2948): which productions offer it, and the carry-over rule
// that makes only the noted production move, only on the account load that follows the sign-in.
// guards: src/components/home/bringOnSignIn.ts, src/components/home/signInBringNote.ts, src/components/home/useSignInBring.ts
import assert from 'node:assert/strict';
import test from 'node:test';

import { bootBring, bringFor, bringSettings, offersBring, readBringNote, readBringStash } from '../src/components/home/bringOnSignIn.ts';

const work = { graphics: [{}] };
const offer = (over = {}) => offersBring({ show: work, backendConfigured: true, authStatus: 'signed-out', library: null, ...over });

test('a signed-out production that holds work offers the bring', () => {
  assert.equal(offer(), true);
});

test('nothing else offers it: empty, a team, signed in, an account library, no backend, auth unresolved', () => {
  assert.equal(offer({ show: { graphics: [] } }), false);
  assert.equal(offer({ show: { graphics: [{}], teamId: 't1' } }), false);
  assert.equal(offer({ show: null }), false);
  assert.equal(offer({ authStatus: 'signed-in' }), false);
  assert.equal(offer({ authStatus: 'loading' }), false);
  assert.equal(offer({ library: 'account-a' }), false);
  assert.equal(offer({ backendConfigured: false }), false);
});

const note = { id: 'p1', token: 't-1', publish: false };

test('the account load that comes back to the noted production keeps the note', () => {
  assert.deepEqual(bootBring({ note, library: 'account-a', hash: '#/production/p1' }), note);
  assert.deepEqual(bootBring({ note, library: 'account-a', hash: '#/production/p1/data' }), note);
});

test('any other load spends it, so a later plain sign-in never brings anything', () => {
  // A signed-out load: the dialog was closed, or the page reloaded before a sign-in.
  assert.equal(bootBring({ note, library: null, hash: '#/production/p1' }), null);
  // An account load somewhere else (a sign-in redirect that lost the route).
  assert.equal(bootBring({ note, library: 'account-a', hash: '#/home' }), null);
  assert.equal(bootBring({ note, library: 'account-a', hash: '#/production/p2' }), null);
  assert.equal(bootBring({ note: null, library: 'account-a', hash: '#/production/p1' }), null);
});

test('a plain sign-in carries nothing over: no note, no move', () => {
  assert.equal(bringFor({ pending: null, routeId: 'p1', found: false, authoring: true }), null);
});

test('the noted production installs once the account may write and does not already hold it', () => {
  const at = (over = {}) => bringFor({ pending: note, routeId: 'p1', found: false, authoring: true, ...over });
  assert.deepEqual(at(), note);
  assert.equal(at({ authoring: false }), null);
  assert.equal(at({ found: true }), null);
  assert.equal(at({ routeId: 'p2' }), null);
});

test('the settings the package leaves out travel beside it, and only those', () => {
  const look = { primary: '#123456' };
  const show = {
    id: 'p1', name: 'Friday', graphics: [], look, lookApplied: true, brandId: 'b1', hostedSlug: 'friday',
    outputSetup: { destinations: [] }, loudnessTarget: -23, rundownColors: { output: '#ff0000' },
  };
  const settings = bringSettings(show);
  assert.deepEqual(settings, { look, lookApplied: true, outputSetup: { destinations: [] }, loudnessTarget: -23, rundownColors: { output: '#ff0000' } });
  // Copies, not the record's own objects; a brand reference and a published slug never travel.
  assert.notEqual(settings.look, look);
  assert.deepEqual(bringSettings({ id: 'p2', name: 'Plain', graphics: [] }), {});
});

test('place and size travel by graphic name and in the package cue order, skipping cues it leaves out', () => {
  const show = {
    id: 'p1', name: 'Friday',
    graphics: [{ id: 'g1', name: 'Guest', adjust: { v: 1, x: 40 } }, { id: 'g2', name: 'Strap' }],
    cues: [
      { id: 'c1', sourceId: 'g1', adjust: { v: 1, scale: 1.2 } },
      { id: 'osc', sourceId: 'control-1', adjust: { v: 1, x: 9 } },
      { id: 'c2', sourceId: 'g2' },
    ],
  };
  assert.deepEqual(bringSettings(show), {
    graphicAdjust: { Guest: { v: 1, x: 40 } },
    cueAdjust: [{ v: 1, scale: 1.2 }, null],
  });
});

test('an unreadable note or a package for another request is nothing', () => {
  assert.equal(readBringNote(null), null);
  assert.equal(readBringNote('not json'), null);
  assert.equal(readBringNote('{"id":"p1"}'), null);
  assert.deepEqual(readBringNote('{"id":"p1","token":"t-1","publish":true}'), { id: 'p1', token: 't-1', publish: true });
  const stash = JSON.stringify({ token: 't-1', pack: '{"format":"noacg-pack"}', settings: {} });
  assert.deepEqual(readBringStash(stash, 't-1'), { pack: '{"format":"noacg-pack"}', settings: {} });
  // Another tab filled the one slot since: its token does not match this note's.
  assert.equal(readBringStash(stash, 't-2'), null);
  assert.equal(readBringStash(null, 't-1'), null);
  assert.equal(readBringStash('{', 't-1'), null);
});
