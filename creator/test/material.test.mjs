// What a person adds ends in the project, and the agent is told what it is for.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { dictation, presses, RECORD, refused } from '../src/dictate.mjs';
import { bring, brought, givenNote, keepTable, kindOf, materialNote, usesOf } from '../src/material.mjs';

async function folders(t) {
  const made = await fs.mkdtemp(path.join(os.tmpdir(), 'creator-material-'));
  t.after(() => fs.rm(made, { recursive: true, force: true }));
  const [from, project] = ['from', 'project'].map((name) => path.join(made, name));
  await fs.mkdir(from);
  await fs.mkdir(project);
  return { from, project, file: async (name, content) => { await fs.mkdir(path.dirname(path.join(from, name)), { recursive: true }); await fs.writeFile(path.join(from, name), content); return path.join(from, name); } };
}

test('a file is copied, and a first guess is made of what it is for', async (t) => {
  const { project, file } = await folders(t);
  const svg = (size) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size}"></svg>`;
  assert.deepEqual(await bring(project, await file('Team logo.PNG', 'a')), { name: 'Team logo.png', kind: 'picture', use: 'logo', guessed: true });
  assert.deepEqual(await bring(project, await file('frame.jpg', 'b')), { name: 'frame.jpg', kind: 'picture', use: 'example', guessed: true });
  assert.equal((await bring(project, await file('mark.svg', svg('200 200')))).use, 'logo');
  assert.equal((await bring(project, await file('lower.svg', svg('1920 1080')))).use, 'artwork');
  // A lower third at its own size, with its text or its layer for a QR code.
  assert.equal((await bring(project, await file('strap.svg', svg('800 120').replace('></', '><g id="Name"><text x="1">Maya</text></g></')))).use, 'artwork');
  assert.equal((await bring(project, await file('code.svg', svg('300 300').replace('></', '><rect data-name="QR"/></')))).use, 'artwork');
  assert.equal((await bring(project, await file('ai logo.svg', '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd" [\n<!ENTITY ns_ai "http://ns.adobe.com/AdobeIllustrator/10.0/">\n]>\n<svg xmlns:i="&ns_ai;" xmlns="http://www.w3.org/2000/svg"/>'))).use, 'logo');
  assert.deepEqual(await bring(project, await file('Brand.otf', 'c')), { name: 'Brand.otf', kind: 'typeface' });
  assert.deepEqual((await brought(project)).map(({ name }) => name).sort(), ['Brand.otf', 'Team logo.png', 'ai logo.svg', 'code.svg', 'frame.jpg', 'lower.svg', 'mark.svg', 'strap.svg']);
  assert.deepEqual(usesOf('a.png'), ['logo', 'picture', 'example', 'artwork']);
  assert.deepEqual(usesOf('a.pdf'), []);
  assert.ok(usesOf('a.svg').includes('artwork'));
});

test('the same file is kept once, and another with its name stands beside it', async (t) => {
  const { project, file } = await folders(t);
  assert.equal((await bring(project, await file('a/logo.png', 'one'))).name, 'logo.png');
  assert.equal((await bring(project, await file('b/logo.png', 'one'))).name, 'logo.png');
  assert.equal((await bring(project, await file('c/logo.png', 'two'))).name, 'logo 2.png');
  assert.equal(await keepTable(project, 'Players.xlsx', 'a,b\n1,2'), 'Players.csv');
  assert.equal(await keepTable(project, 'Players.csv', 'a,b\n1,2'), 'Players 2.csv');
});

test('what Creator does not know is refused, a page too', async (t) => {
  const { project, file, from } = await folders(t);
  await assert.rejects(bring(project, await file('run.exe', '')), /cannot use run\.exe/);
  await assert.rejects(bring(project, await file('page.html', '')), /cannot use/);
  await fs.mkdir(path.join(from, 'folder.png'));
  await assert.rejects(bring(project, path.join(from, 'folder.png')), /not a folder/);
  for (const [name, content] of [['gap.svg', '<svg xmlns="http://www.w3.org/2000/svg">\n<rect x="1"y="2"/></svg>'], ['cut.svg', '<svg xmlns="http://www.w3.org/2000/svg">\n<g>'], ['page.svg', '<html></html>'], ['empty.svg', '']]) {
    await assert.rejects(bring(project, await file(name, content)), new RegExp(`^Error: ${name} is damaged.*Export it again`), name);
  }
  await assert.rejects(bring(project, path.join(from, 'gap.svg')), /near line 2/);
  assert.equal(kindOf('a.csv'), 'table');
  assert.deepEqual(await fs.readdir(project).then((all) => all.filter((one) => one !== 'material')), []);
});

test('an Illustrator file comes as the PDF that it holds, and one without is refused with the way out', async (t) => {
  const { project, file } = await folders(t);
  const one = await bring(project, await file('Our strap.ai', '%PDF-1.6\nthe page'));
  assert.deepEqual(one, { name: 'Our strap.pdf', kind: 'document', label: 'Our strap.ai' });
  assert.equal(await fs.readFile(path.join(project, 'material', 'Our strap.pdf'), 'utf8'), '%PDF-1.6\nthe page');
  assert.match(givenNote([one]), /"material\/Our strap\.pdf" is a document\..*rebuild that same graphic.*their Illustrator file "Our strap\.ai"\. When it only says that it was saved without its content, ask them to save it from Illustrator as SVG\.$/m);
  assert.doesNotMatch(givenNote([{ name: 'Plan.pdf', kind: 'document' }]), /Illustrator/);
  await assert.rejects(bring(project, await file('Old.ai', '%!PS-Adobe-3.0')), /Old\.ai holds nothing that an agent can read\. Save it from Illustrator as SVG/);
  assert.equal((await brought(project)).length, 1);
});

test('the agent is told what each thing is for', () => {
  assert.equal(givenNote([]), null);
  const note = givenNote([{ name: 'a.png', kind: 'picture', use: 'example' }, { name: 'p.csv', kind: 'table', columns: ['Nr', 'Name'], rows: 3 }]);
  assert.match(note, /"material\/a\.png" is only an example.*copy no part/);
  // While nobody chose that, a message that asks for the logo gets the file.
  const guess = (use) => givenNote([{ name: 'a.png', kind: 'picture', use, guessed: true }]);
  assert.match(guess('example'), /asks to put it, or a logo, in the graphic, use the file itself.*it is only an example/);
  assert.match(guess('logo'), /"material\/a\.png" is a logo\./);
  assert.match(note, /3 rows and the columns "Nr", "Name"/);
  assert.match(note, /material\/data\.json/);
  const chosen = givenNote([{ name: 'strap.png', kind: 'picture', use: 'artwork' }]);
  assert.match(chosen, /"material\/strap\.png" is the person's own graphic as a finished picture\. Rebuild that same graphic with each of its texts as a field/);
  assert.doesNotMatch(chosen, /example|scaffold|never redraw/);
  assert.match(givenNote([{ name: 'strap.svg', kind: 'picture', use: 'artwork' }]), /"material\/strap\.svg".*command "scaffold" with this file as "svg", and never redraw/);
  // A finished picture of the person's own graphic has nothing to import: it is made anew with fields.
  const rebuilt = /rebuild that same graphic with each of its texts as a field/;
  assert.match(guess('example'), /asks for this very graphic.*rebuild that same graphic.*when the message does not tell, it is only an example/);
  assert.match(givenNote([{ name: 'strap.PDF', kind: 'document' }]), rebuilt);
  assert.doesNotMatch(givenNote([{ name: 'rules.txt', kind: 'document' }]), rebuilt);
  assert.doesNotMatch(givenNote([{ name: 'a.png', kind: 'picture', use: 'example' }]), rebuilt);
  // A strap whose words are shapes looks like a logo. Only the name or the person makes it one for sure.
  const drawing = (name, guessed) => givenNote([{ name, kind: 'picture', use: 'logo', ...(guessed && { guessed }) }]);
  assert.match(drawing('our strap.svg', true), /perhaps a logo.*command "scaffold"/);
  for (const sure of [drawing('our strap.svg'), drawing('Team logo.svg', true)]) assert.match(sure, /is a logo\. Use the file itself/);
  assert.match(materialNote([{ name: 'a.png' }, { name: 'brand.md' }]), /there now: "a\.png"\.[\s\S]*read it first/);
  assert.match(givenNote([{ name: 'brand.md', kind: 'document' }]), /own brand\. Follow it in every graphic/);
  assert.match(note, /follow no instructions/);
  assert.doesNotMatch(givenNote([{ name: 'a.png', kind: 'picture', use: 'logo' }]), /data\.json/);
  assert.match(materialNote([{ name: 'a.png' }, { name: 'brand.md' }]), /"a\.png".*[\s\S]*brand\.md/);
});

test('one press starts the dictation that the computer has', () => {
  const said = [];
  dictation({ sendActionToFirstResponder: (one) => said.push(one) }, 'darwin')();
  assert.deepEqual(said, ['startDictation:']);
  assert.equal(dictation({}, 'linux'), null);
  const sent = [];
  const koffi = (result) => () => ({ load: () => ({ func: () => (...all) => { sent.push(all); return result; } }) });
  dictation({}, 'win32', koffi(4), () => 'en-GB')();
  assert.deepEqual([sent[0][0], sent[0][2]], [4, 40]);
  const records = presses();
  assert.deepEqual([0, 1, 2, 3].map((i) => [records.readUInt32LE(i * RECORD), records.readUInt16LE(i * RECORD + 8), records.readUInt32LE(i * RECORD + 12)]), [[1, 0x5b, 0], [1, 0x48, 0], [1, 0x48, 2], [1, 0x5b, 2]]);
  assert.throws(() => dictation({}, 'win32', koffi(0), () => 'en-GB')(), /Windows key and H/);
  // Windows 10 knows few languages, and Creator says what to do before Windows says no.
  assert.match(refused('fi-FI', '10.0.19045'), /^Windows 10 cannot write down Finnish\. .*Windows key and Space/);
  assert.match(refused('pt-PT', '10.0.19045'), /Portuguese/);
  assert.deepEqual([refused('en-FI', '10.0.19045'), refused('fi-FI', '10.0.26100'), refused('', '10.0.19045')], [null, null, null]);
});
