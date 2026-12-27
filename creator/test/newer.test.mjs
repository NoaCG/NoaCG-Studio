import assert from 'node:assert/strict';
import test from 'node:test';
import { askForNewer, PAGE, whereTo, compare as compareFor } from '../src/newer.mjs';

const compare = (version, list) => compareFor(version, list, { platform: 'win32' });

const release = (version, more = {}) => ({ tag_name: `creator-v${version}`, name: `NoaCG Creator ${version}`, draft: false, assets: [{ name: `NoaCG-Creator-${version}-Setup.exe` }], ...more });
const other = { tag_name: 'bridge-v9.0.0', name: 'NoaCG Bridge 9.0.0', draft: false, assets: [{ name: 'NoaCG-Bridge-9.0.0.exe' }] };

test('the newest version counts, by number and not by place in the list', () => {
  const list = [other, release('0.1.0-alpha.2'), release('0.1.0-alpha.10'), release('0.1.0-alpha.9')];
  assert.deepEqual(compare('0.1.0-alpha.2', list), { newer: '0.1.0-alpha.10', withdrawn: false });
  assert.deepEqual(compare('0.1.0-alpha.10', list), { newer: null, withdrawn: false });
  assert.equal(compare('0.1.0-alpha.10', [...list, release('0.1.0')]).newer, '0.1.0');
  assert.equal(compare('0.1.0', list).newer, null);
});

test('a withdrawn version is told, and is offered to nobody', () => {
  const list = [release('0.1.0-alpha.2', { name: 'NoaCG Creator 0.1.0-alpha.2 (withdrawn)', assets: [] }), release('0.1.0-alpha.1')];
  assert.deepEqual(compare('0.1.0-alpha.2', list), { newer: null, withdrawn: true });
  assert.deepEqual(compare('0.1.0-alpha.1', list), { newer: null, withdrawn: false });
  // The word alone is enough, also before the files are gone.
  assert.equal(compare('0.1.0-alpha.1', [release('0.1.0-alpha.2', { name: 'Withdrawn' })]).newer, null);
});

test('a draft, one without its file and a version that was never released change nothing', () => {
  const list = [release('0.2.0', { draft: true }), release('0.3.0', { assets: [] })];
  assert.deepEqual(compare('0.1.0', list), { newer: null, withdrawn: false });
  assert.deepEqual(compare('45.8.2', list), { newer: null, withdrawn: false });
  assert.deepEqual(compare('odd', [release('0.2.0')]), { newer: null, withdrawn: false });
});

test('a version counts only where it has a file for this computer', () => {
  const list = [release('0.3.0', { assets: [{ name: 'NoaCG-Creator-0.3.0-Setup.exe' }, { name: 'NoaCG-Creator-0.3.0-Setup.exe.sha256' }] }), release('0.2.0', { assets: [{ name: 'NoaCG-Creator-0.2.0-mac-arm64.zip' }, { name: 'NoaCG-Creator-0.2.0-amd64.deb' }] })];
  const newer = (platform, arch) => compareFor('0.1.0', list, { platform, arch }).newer;
  assert.deepEqual([newer('win32', 'x64'), newer('darwin', 'arm64'), newer('darwin', 'x64'), newer('linux', 'x64'), newer('freebsd', 'x64')], ['0.3.0', '0.2.0', null, '0.2.0', null]);
  assert.equal(compareFor('0.1.0', [release('0.4.0', { assets: [{ name: 'NoaCG-Creator-0.4.0-mac-universal.dmg' }] })], { platform: 'darwin', arch: 'x64' }).newer, '0.4.0');
});

test('no internet and an answer of another kind are no news', async () => {
  const nothing = { newer: null, withdrawn: false };
  assert.deepEqual(await askForNewer('0.1.0', async () => { throw new Error('ENOTFOUND'); }), nothing);
  assert.deepEqual(await askForNewer('0.1.0', async () => ({ ok: false })), nothing);
  assert.deepEqual(await askForNewer('0.1.0', async () => ({ ok: true, json: async () => ({ message: 'rate limit' }) })), nothing);
});

test('faults and newer versions lead to the page of Creator, or on GitHub while that page is not there', async () => {
  assert.equal(await whereTo('report', async () => ({ ok: true })), `${PAGE}#report`);
  assert.equal(await whereTo('get', async () => ({ ok: true })), PAGE);
  for (const answer of [async () => ({ ok: false }), async () => { throw new Error('ENOTFOUND'); }]) {
    assert.match(await whereTo('report', answer), /^https:\/\/github\.com\/NoaCG\/NoaCG-Studio\/issues\/new/);
    assert.match(await whereTo('get', answer), /\/releases$/);
  }
});
