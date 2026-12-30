import assert from 'node:assert/strict';
import test from 'node:test';
import { compare as compareFor, filesOf, releasesOf, whereTo } from '../src/newer.mjs';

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

test('no internet and an answer of another kind are no list', async () => {
  assert.equal(await releasesOf(async () => { throw new Error('ENOTFOUND'); }), null);
  assert.equal(await releasesOf(async () => ({ ok: false })), null);
  assert.equal(await releasesOf(async () => ({ ok: true, json: async () => ({ message: 'rate limit' }) })), null);
  assert.deepEqual(await releasesOf(async () => ({ ok: true, json: async () => [other] })), [other]);
});

test('a version installs by itself only with its installer and its proof, and never when it was withdrawn', () => {
  const setup = { name: 'NoaCG-Creator-0.2.0-Setup.exe', browser_download_url: 'https://x.test/setup', size: 5 };
  const proof = { name: 'NoaCG-Creator-0.2.0-Setup.exe.sigstore.json', browser_download_url: 'https://x.test/proof', size: 1 };
  const whole = release('0.2.0', { assets: [proof, setup] });
  assert.deepEqual(filesOf('0.2.0', [other, whole]), { name: setup.name, from: setup.browser_download_url, size: 5, proof: proof.browser_download_url });
  for (const one of [{ ...whole, assets: [setup] }, { ...whole, assets: [proof] }, { ...whole, assets: [proof, { ...setup, name: 'NoaCG-Creator-0.1.0-Setup.exe' }] }, { ...whole, draft: true }, { ...whole, name: '(withdrawn)' }]) assert.equal(filesOf('0.2.0', [one]), null);
  assert.equal(filesOf('0.3.0', [whole]), null);
});

test('faults, newer versions and what changed lead to the site, or to GitHub while the page is not there', async () => {
  assert.equal(await whereTo('report', async () => ({ ok: true })), 'https://noacg.studio/creator#report');
  assert.equal(await whereTo('get', async () => ({ ok: true })), 'https://noacg.studio/creator');
  assert.equal(await whereTo('guide', async () => ({ ok: true })), 'https://noacg.studio/creator');
  assert.equal(await whereTo('changes', async () => ({ ok: true })), 'https://noacg.studio/changelog#creator');
  for (const answer of [async () => ({ ok: false }), async () => { throw new Error('ENOTFOUND'); }]) {
    assert.match(await whereTo('report', answer), /^https:\/\/github\.com\/NoaCG\/NoaCG-Studio\/issues\/new/);
    assert.match(await whereTo('get', answer), /\/releases$/);
    assert.match(await whereTo('changes', answer), /\/creator\/CHANGELOG\.md$/);
  }
});
