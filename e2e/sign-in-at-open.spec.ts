// covers: src/components/home/signInAtOpen.ts
// The account question when a production opens (#2128): asked once per device, only over an empty
// personal production, and the empty production's name follows the visitor into the account.
// The rendered flow is e2e/configured/anonymous.spec.ts ("opening an empty production asks once").
import { test, expect } from '@playwright/test';
import { asksSignInAtOpen, carriedProduction, carryNote, readCarry, type AskFacts, type CarryFacts } from '../src/components/home/signInAtOpen';

const ask = (over: Partial<AskFacts> = {}): boolean =>
  asksSignInAtOpen({ authStatus: 'signed-out', deviceOnly: true, emptyPersonal: true, offline: false, asked: false, ...over });

test('a signed-out visitor opening an empty production on this device is asked, once', () => {
  expect(ask()).toBe(true);
  expect(ask({ asked: true })).toBe(false);
});

test('nobody else is asked: auth unresolved, signed in, an expired session, work in it, a team, no network', () => {
  expect(ask({ authStatus: 'loading' })).toBe(false);
  expect(ask({ authStatus: 'signed-in' })).toBe(false);
  // An expired session reads 'resume', and a library still bound to an account is not device-only.
  expect(ask({ deviceOnly: false })).toBe(false);
  // A production that holds work, or a team production, is not offered a sign-in that would hide it.
  expect(ask({ emptyPersonal: false })).toBe(false);
  expect(ask({ offline: true })).toBe(false);
});

const empty = { id: 'p1', name: 'Friday show', empty: true };
const facts = (over: Partial<CarryFacts> = {}): CarryFacts =>
  ({ show: empty, backendConfigured: true, authStatus: 'signed-out', library: null, ...over });

test('the tab notes an empty signed-out production, and renames it with the production', () => {
  expect(carryNote(facts(), null)).toEqual({ id: 'p1', name: 'Friday show' });
  expect(carryNote(facts(), { id: 'p1', name: 'Friday show' })).toBe('keep');
  expect(carryNote(facts({ show: { ...empty, name: 'Saturday show' } }), { id: 'p1', name: 'Friday show' }))
    .toEqual({ id: 'p1', name: 'Saturday show' });
  // Another empty production opened in this tab takes the note over.
  expect(carryNote(facts({ show: { ...empty, id: 'p2' } }), { id: 'p1', name: 'Friday show' })).toEqual({ id: 'p2', name: 'Friday show' });
});

test('a production that holds work drops its note, and nothing else touches one', () => {
  const note = { id: 'p1', name: 'Friday show' };
  expect(carryNote(facts({ show: { ...empty, empty: false } }), note)).toBe('forget');
  expect(carryNote(facts({ show: { ...empty, id: 'p2', empty: false } }), note)).toBe('keep');
  // The moment a sign-in lands, before the reload onto the account library: the note stays for it.
  expect(carryNote(facts({ authStatus: 'signed-in' }), note)).toBe('keep');
  expect(carryNote(facts({ authStatus: 'signed-in' }), null)).toBe('keep');
  expect(carryNote(facts({ library: 'account-a' }), null)).toBe('keep');
  expect(carryNote(facts({ show: { ...empty, teamId: 't1' } }), null)).toBe('keep');
  expect(carryNote(facts({ backendConfigured: false }), null)).toBe('keep');
  expect(carryNote(facts({ authStatus: 'loading' }), null)).toBe('keep');
  expect(carryNote(facts({ show: null }), note)).toBe('keep');
});

test('after the reload, only the noted production is made in the account, and only once the account lacks it', () => {
  const note = { id: 'p1', name: 'Friday show' };
  const me = { id: 'account-a' };
  const at = (over: Partial<Parameters<typeof carriedProduction>[0]> = {}) =>
    carriedProduction({ routeId: 'p1', found: false, lookedUp: true, user: me, library: me.id, note, ...over });
  expect(at()).toEqual(note);
  expect(at({ found: true })).toBeNull();
  expect(at({ lookedUp: false })).toBeNull();
  expect(at({ user: null })).toBeNull();
  // Still the signed-out workspace (the reload has not happened), or another account's library.
  expect(at({ library: null })).toBeNull();
  expect(at({ library: 'account-b' })).toBeNull();
  expect(at({ routeId: 'p2' })).toBeNull();
  expect(at({ note: null })).toBeNull();
});

test('an unreadable note is no note', () => {
  expect(readCarry(null)).toBeNull();
  expect(readCarry('not json')).toBeNull();
  expect(readCarry('null')).toBeNull();
  expect(readCarry('{"id":1,"name":"x"}')).toBeNull();
  expect(readCarry('{"id":"p1","name":"Friday show"}')).toEqual({ id: 'p1', name: 'Friday show' });
});
