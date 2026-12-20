// Local protocol tests. The browser really records, stops and decodes the synthetic
// Chromium microphone. Neither test sends audio to a provider or validates recognition quality.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { build } from 'vite';
import { fileURLToPath } from 'node:url';
import { transcribe } from './transcribe.mjs';

function pcm(seconds) {
  const n = seconds * 16000 * 2;
  const bytes = Buffer.alloc(44 + n);
  bytes.write('RIFF');
  bytes.writeUInt32LE(36 + n, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16000, 24);
  bytes.writeUInt32LE(32000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(n, 40);
  bytes[44] = 1;
  return { audio: bytes.toString('base64'), mime: 'audio/wav', consent: true };
}

test('consent, bounded WAV and abort checks precede any paid request', async (t) => {
  const key = process.env.OPENAI_API_KEY;
  t.after(() => {
    if (key === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = key;
  });
  const intercepted = t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions');
    assert.equal(request.headers.Authorization, 'Bearer test-key');
    assert.equal(request.redirect, 'error');
    assert.equal(request.body.get('file').type, 'audio/wav');
    assert.equal(request.body.get('model'), 'gpt-4o-mini-transcribe');
    return Response.json({ text: '  Short note  ' });
  });
  const sample = pcm(1);
  delete process.env.OPENAI_API_KEY;
  await assert.rejects(transcribe(sample), /OPENAI_API_KEY/);
  process.env.OPENAI_API_KEY = 'test-key';
  for (const consent of [undefined, false, 1, 'true'])
    await assert.rejects(transcribe({ ...sample, consent }), /Confirm/);
  await assert.rejects(transcribe(pcm(46)), /45 seconds/);
  await assert.rejects(transcribe({ ...sample, mime: 'audio/webm' }), /recording/);
  await assert.rejects(transcribe({ ...sample, audio: 'garbage' }), /Invalid/);
  const spoof = Buffer.from(sample.audio, 'base64');
  spoof.writeUInt32LE(100, 24);
  await assert.rejects(transcribe({ ...sample, audio: spoof.toString('base64') }), /Invalid/);
  await assert.rejects(transcribe(sample, AbortSignal.abort()), /cancelled/);
  assert.equal(intercepted.mock.callCount(), 0);
  assert.deepEqual(await transcribe(pcm(45)), { text: 'Short note' });
  assert.equal(intercepted.mock.callCount(), 1);
  intercepted.mock.mockImplementation(async () => new Response('private provider error text', { status: 401 }));
  await assert.rejects(transcribe(sample), (e) => e.message.includes('API key') && !e.message.includes('private'));
});

test('recording can be discarded or explicitly uploaded once, and only fills the editable draft', async (t) => {
  const entry = 'virtual:creator-voice-test';
  const modulePath = fileURLToPath(new URL('./Voice.jsx', import.meta.url));
  const { output } = await build({
    configFile: false,
    publicDir: false,
    envFile: false,
    logLevel: 'error',
    plugins: [
      {
        name: 'voice-test',
        resolveId(id) {
          if (id === entry) return id;
          if (id === 'voice') return modulePath;
        },
        load(id) {
          if (id === entry)
            return `
          import React from 'react';
          import {createRoot} from 'react-dom/client';
          import Voice from 'voice';
          const root=createRoot(document.querySelector('main'));
          const draft=document.querySelector('textarea');
          window.show=bill=>root.render(React.createElement(Voice,{onClose:()=>root.render(null),onText:t=>draft.value=t,canBill:bill}));
          window.show(true);`;
        },
      },
    ],
    build: { write: false, target: 'es2022', rolldownOptions: { input: entry } },
  });
  const js = output.find((f) => f.type === 'chunk' && f.isEntry).code;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const uploads = [];
  await page.route('**/*', async (r) => {
    const route = new URL(r.request().url()).pathname;
    if (route === '/transcribe') {
      uploads.push(r.request().postDataJSON());
      await r.fulfill({ json: { text: 'New lower third' } });
    } else if (route === '/voice.js') await r.fulfill({ contentType: 'text/javascript', body: js });
    else if (route === '/')
      await r.fulfill({
        contentType: 'text/html',
        body: '<meta name="creator-token" content="test"><main></main><textarea></textarea><script type="module" src="/voice.js"></script>',
      });
    else await r.abort();
  });
  await page.goto('https://creator.test/');
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  async function record() {
    await click('Record for OpenAI');
    await page.getByText('Stop recording', { exact: true }).waitFor();
    await page.waitForTimeout(900);
    await click('Stop recording');
    await page.getByText('Discard recording', { exact: true }).waitFor();
  }
  await record();
  await click('Discard recording');
  assert.equal(uploads.length, 0);
  await page.evaluate(() => window.show(true));
  await record();
  assert.equal(uploads.length, 0);
  await click('Transcribe with OpenAI');
  await page.waitForFunction(() => document.querySelector('textarea').value === 'New lower third');
  assert.equal(uploads.length, 1);
  const [{ audio, mime, consent }] = uploads;
  assert.equal(mime, 'audio/wav');
  assert.equal(consent, true);
  const bytes = Buffer.from(audio, 'base64');
  assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
  assert.equal(bytes.readUInt32LE(24), 16000);
  assert(bytes.length > 8000 && bytes.length <= 44 + 45 * 32000);
  await page.evaluate(() => {
    window.SpeechRecognition = class {
      start() {
        this.onstart();
        this.onresult({ results: [[{ transcript: 'Edit the name' }]] });
        this.onend();
      }
      abort() {}
    };
    window.show(false);
  });
  await page.getByText('Start browser dictation', { exact: true }).waitFor();
  assert.equal(await page.getByText('Record for OpenAI', { exact: true }).count(), 0);
  await click('Start browser dictation');
  await page.waitForFunction(() => document.querySelector('textarea').value === 'Edit the name');
  assert.equal(uploads.length, 1);
});
