#!/usr/bin/env node
// The real speech engine and model in the real window, with a recording as the microphone: downloaded, checked, started
// and heard. By hand, since the download is large (.github/workflows/creator-speech.yml).
//   node test/speech-real.mjs <files> <recording.wav, 16-bit> <a word that has to come out>
// The files are those of scripts/speech-parts.mjs, for a list that is not released yet, or - for the addresses in the list.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { _electron } from 'playwright-core';

const [files, recording, word] = process.argv.slice(2);
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator real speech ')));
const list = JSON.parse(fs.readFileSync(new URL('../src/speech.json', import.meta.url), 'utf8'));
const server = http.createServer(({ url, headers }, answer) => {
  const start = Number(/\d+/.exec(headers.range ?? '0')[0]);
  answer.writeHead(start ? 206 : 200);
  fs.createReadStream(path.join(files, path.basename(url)), { start }).pipe(answer);
});
await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
if (files !== '-') list.model.from = `http://127.0.0.1:${server.address().port}/`;
// Where the registry of npm cannot be reached.
if (fs.existsSync(path.join(files, 'engine.tgz'))) list.engine[`${process.platform}-${process.arch}`].url = `${list.model.from}engine.tgz`;

// Silence before it, and so much after it that it does not begin again.
const sound = fs.readFileSync(recording);
const rate = sound.readUInt32LE(24);
const data = sound.indexOf('data') + 8;
const [before, after] = [2, 60].map((seconds) => Buffer.alloc(seconds * rate * 2));
const whole = Buffer.concat([sound.subarray(0, data), before, sound.subarray(data, data + sound.readUInt32LE(data - 4)), after]);
whole.writeUInt32LE(whole.length - data, data - 4);
whole.writeUInt32LE(whole.length - 8, 4);
const voice = path.join(root, 'voice.wav');
fs.writeFileSync(voice, whole);
const long = (whole.length - data - after.length) / rate / 2;

fs.writeFileSync(path.join(root, 'signed.txt'), 'yes');
let app;
try {
  app = await _electron.launch({
    executablePath: electron,
    args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), fileURLToPath(new URL('window-start.mjs', import.meta.url))],
    env: { ...process.env, CREATOR_TEST: root, SPEECH_LIST: JSON.stringify(list), SPEECH_VOICE: voice },
  });
  const window = await app.firstWindow();
  window.setDefaultTimeout(30_000);
  await window.waitForURL((url) => url.protocol === 'noacg-creator:');
  await window.click('#newproject');
  await window.fill('#name', 'Speech');
  await window.press('#name', 'Enter');
  const began = Date.now();
  const since = (then) => `${((Date.now() - then) / 1000).toFixed(1)} s`;
  await window.click('#transcribe');
  await window.click('#dictation button:has-text("Download dictation")');
  let speech;
  do {
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    ({ speech } = await window.evaluate(() => window.creator.do('view')));
  } while (!speech.has && !speech.trouble && Date.now() - began < 300_000);
  assert.equal(speech.trouble, null);
  assert.ok(speech.has);
  console.log(`Downloaded and checked in ${since(began)}`);
  // Twice: the second one needs no start.
  for (const time of ['first', 'second']) {
    await window.fill('#message', '');
    await window.click('#transcribe');
    await window.waitForSelector('#hearing.on');
    if (time === 'first') await new Promise((resolve) => { setTimeout(resolve, (long + 1) * 1000); });
    const ended = Date.now();
    await window.click('#transcribe');
    await window.waitForSelector('#hearing', { state: 'hidden', timeout: 90_000 });
    console.log(`The ${time} time, the last words after ${since(ended)}: ${await window.inputValue('#message')}`);
    if (time === 'first') {
      const said = await window.inputValue('#message');
      assert.ok(said.toLowerCase().includes(word.toLowerCase()), said);
    }
  }
} finally {
  await app?.close().catch(() => {});
  server.closeAllConnections();
  server.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 });
}
