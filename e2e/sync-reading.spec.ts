// covers: src/components/syncReading.ts
// The cloud chip's words (#2129): where the work is saved, and whose it is. Never the signed-in
// account over work that is not saved under it.
import { test, expect } from '@playwright/test';
import { readSync, type SyncContext } from '../src/components/syncReading';

const me = { id: 'account-a', email: 'a@example.invalid' };
const now = Date.parse('2026-12-06T12:00:00Z');
const at = (over: Partial<SyncContext> = {}): SyncContext => ({ now, offline: false, library: me.id, user: me, ...over });

test('a confirmed personal save says the cloud and names the account it is saved under', () => {
  const reading = readSync({ phase: 'synced', verifiedAt: new Date(now).toISOString() }, at());
  expect(reading.summary).toBe('Synced');
  expect(reading.detail).toMatch(/^Saved to the cloud at .+\.$/);
  expect(reading.account).toBe(me.email);
  expect(readSync({ phase: 'synced' }, at()).detail).toBe('Saved to the cloud.');
});

test('a device-only workspace names no account, signed out or not', () => {
  const signedOut = readSync({ phase: 'offline' }, at({ library: null, user: null }));
  expect(signedOut).toMatchObject({ tone: 'local', summary: 'Saved on this device only', account: null });
  expect(readSync({ phase: 'offline' }, at({ library: null })).account).toBeNull();
});

test('an expired session asks to resume and names nobody', () => {
  expect(readSync({ phase: 'offline' }, at({ user: null }))).toMatchObject({ tone: 'warn', action: 'resume', account: null });
  // The session timer ends the session before the auth state drops its user.
  expect(readSync({ phase: 'offline' }, at())).toMatchObject({ tone: 'warn', action: 'resume', account: null });
  expect(readSync({ phase: 'offline' }, at(), { save: { productionId: 'p', name: 'Crew' }, since: null })).toMatchObject({ action: 'resume', account: null });
});

test('another account signed in over a library it does not own is not named', () => {
  const other = { id: 'account-b', email: 'b@example.invalid' };
  expect(readSync({ phase: 'synced', verifiedAt: new Date(now).toISOString() }, at({ user: other })).account).toBeNull();
  expect(readSync({ phase: 'synced', verifiedAt: new Date(now).toISOString() }, at({ user: other, library: null })).account).toBeNull();
});

test('a save in flight or late still names the account; offline says the work stays here', () => {
  expect(readSync({ phase: 'pending', unconfirmedSince: now }, at())).toMatchObject({ summary: 'Syncing', account: me.email });
  const late = readSync({ phase: 'pending', unconfirmedSince: now - 61_000 }, at({ offline: true }));
  expect(late).toMatchObject({ summary: 'Not synced', account: me.email });
  expect(late.detail).toMatch(/^Offline/);
});

test('a team production names the team it is saved to, and who is saving', () => {
  const save = { productionId: 'p', name: 'Evening crew' };
  expect(readSync({ phase: 'synced' }, at({ library: 'someone-else' }), { save, since: null })).toMatchObject({ summary: 'Synced', detail: 'Saved to Evening crew.', account: me.email });
  expect(readSync({ phase: 'synced' }, at(), { save: { productionId: 'p' }, since: null }).detail).toBe('Saved to the team.');
  expect(readSync({ phase: 'synced' }, at(), { save: { productionId: 'p', name: 'Acme Inc.' }, since: null }).detail).toBe('Saved to Acme Inc.');
  expect(readSync({ phase: 'offline' }, at({ user: null }), { save, since: null })).toMatchObject({ action: 'resume', account: null });
});
