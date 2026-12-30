import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { proveAll } from '../scripts/prove.mjs';
import { MAKER, mustBeOurs, sumOf } from '../src/ours.mjs';
import { pretendSigstore } from './pretend-proof.mjs';

const file = { name: 'NoaCG-Creator-0.2.0-Setup.exe', sha256: 'a'.repeat(64) };
const { root, sign } = await pretendSigstore();

test('a file that our workflow made is ours, among others too', async () => {
  mustBeOurs(await sign(MAKER, [{ ...file, name: 'other.zip' }, file]), file, { root });
});

test('another content, an older file of ours and a mixture of two are not', async () => {
  const proof = await sign(MAKER, [{ ...file, name: 'NoaCG-Creator-0.1.0-Setup.exe' }, { ...file, sha256: 'b'.repeat(64) }]);
  assert.throws(() => mustBeOurs(proof, file, { root }), /another file/);
  assert.throws(() => mustBeOurs(proof, { ...file, sha256: 'c'.repeat(64) }, { root }), /another file/);
});

test('another workflow, branch, repository or issuer is not ours, also when it only looks alike', async () => {
  const others = [MAKER.replace('release-creator', 'release-bridge'), MAKER.replace('main', 'mine'), MAKER.replace('NoaCG/NoaCG', 'other/NoaCG'), `${MAKER}-2`, `https://x.test/${MAKER}`, MAKER.replace('github.com', 'github-com')];
  for (const maker of others) await assert.rejects(async () => mustBeOurs(await sign(maker, [file]), file, { root }), /made by/, maker);
  await assert.rejects(async () => mustBeOurs(await sign(MAKER, [file], { issuer: 'https://accounts.example.com' }), file, { root }), /made by/);
  await assert.rejects(async () => mustBeOurs(await sign(MAKER, [file], { predicateType: 'https://example.com/other' }), file, { root }), /another kind/);
});

test('a changed proof, one that somebody else signed and none at all are refused', async () => {
  const proof = await sign(MAKER, [{ ...file, sha256: 'b'.repeat(64) }]);
  const changed = JSON.parse(proof);
  changed.dsseEnvelope.payload = Buffer.from(Buffer.from(changed.dsseEnvelope.payload, 'base64').toString().replace('b'.repeat(64), file.sha256)).toString('base64');
  assert.throws(() => mustBeOurs(JSON.stringify(changed), file, { root }));
  const own = await sign(MAKER, [file]);
  assert.throws(() => mustBeOurs(own, file), 'with the real keys');
  for (const text of ['', '{}', '[]', 'null', 'Not Found']) assert.throws(() => mustBeOurs(text, file, { root }));
});

test('both files of a release get a proof of their own, and none is written when one fails', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-prove-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = ['NoaCG-Creator-0.2.0-Setup.exe', 'NoaCG-Creator-0.2.0-mac-arm64.zip'].map((name) => path.join(dir, name));
  for (const at of files) fs.writeFileSync(at, path.basename(at));
  const failing = async ([{ name, sha256 }]) => { if (/mac/.test(name)) throw new Error('No answer'); return sign(MAKER, [{ name, sha256 }]); };
  await assert.rejects(proveAll(files, { proves: failing, keys: { root } }), /No answer/);
  await assert.rejects(proveAll([], { keys: { root } }), /Name the files/);
  assert.equal(fs.readdirSync(dir).length, 2);
  await proveAll(files, { proves: (all) => sign(MAKER, all), keys: { root } });
  for (const at of files) mustBeOurs(fs.readFileSync(`${at}.sigstore.json`, 'utf8'), { name: path.basename(at), sha256: await sumOf(at) }, { root });
  // The step of the release names both.
  const workflow = fs.readFileSync(new URL('../../.github/workflows/release-creator.yml', import.meta.url), 'utf8');
  assert.match(workflow, /prove\.mjs "[^"]*-Setup\.exe" "[^"]*-mac-arm64\.zip"/);
});

// Of the command line tool, signed on GitHub by another workflow of this repository.
test('a real proof goes through the real keys as far as its maker', () => {
  const real = fs.readFileSync(new URL('real-proof.json', import.meta.url), 'utf8');
  const maker = MAKER.replace('release-creator', 'release-cli');
  assert.throws(() => mustBeOurs(real, file), { message: `It was made by ${maker}` });
  assert.throws(() => mustBeOurs(real, file, { maker }), /another file/);
});
