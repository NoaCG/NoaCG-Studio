// guards: src/model/decodeText.ts, src/components/home/ProductionDataWorkspace.tsx
//
// A text file's bytes as text (issue #4059), as the file source, the rundown import and the Data
// tab's table import all read them.

import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { decodeText } = await import('../src/model/decodeText.ts');
const { parseTableFile } = await import('../src/model/csv.ts');

const NAME = 'Järvinen €5 – Öst';
const utf8 = (text) => new TextEncoder().encode(text);
const utf16 = (text) => new Uint8Array(Buffer.from(`\uFEFF${text}`, 'utf16le'));
const swapped = (bytes) => new Uint8Array(Buffer.from(bytes).swap16());
/** Windows-1252, whose € and – are not where Latin-1 has them. */
const cp1252 = (text) => Uint8Array.from(text, (ch) => ({ '€': 0x80, '–': 0x96 })[ch] ?? ch.charCodeAt(0));

test('every usual encoding gives the same text, without its mark', () => {
  for (const bytes of [utf8(NAME), utf8(`\uFEFF${NAME}`), utf16(NAME), swapped(utf16(NAME)), cp1252(NAME)]) assert.equal(decodeText(bytes), NAME);
  assert.equal(decodeText(utf8(NAME).buffer), NAME);
  assert.equal(decodeText(new Uint8Array()), '');
  assert.equal(decodeText(utf8('plain')), 'plain');
});

test('UTF-8 is never taken for Windows-1252: not with one broken byte, nor by a U+FFFD of its own', () => {
  assert.equal(decodeText(Uint8Array.from([...utf8('ä'), 0xe4, 0x61])), 'ä\uFFFDa');
  assert.equal(decodeText(Uint8Array.from([...utf8('🏆 Jos'), 0xe9, 0x20])), '🏆 Jos\uFFFD ');
  assert.equal(decodeText(utf8('a\uFFFDb')), 'a\uFFFDb');
  assert.equal(decodeText(utf8('a\uFFFDbä').slice(0, -1)), null);
  assert.equal(decodeText(Uint8Array.from([0xef, 0xbb, 0xbf, 0xe4, 0x61])), '\uFFFDa');
});

test('two Windows-1252 letters that happen to make one UTF-8 letter do not hide the rest', () => {
  assert.equal(decodeText(Uint8Array.from([...cp1252('Järvinen;'), 0x93, ...cp1252('CAFÉ'), 0x94])), 'Järvinen;“CAFÉ”');
});

test('a file cut inside its last letter is refused at every cut', () => {
  for (const letter of ['ä', '€', '🎉']) {
    const bytes = utf8(`Milj${letter}`);
    for (let cut = 1; cut < utf8(letter).length; cut += 1) assert.equal(decodeText(bytes.slice(0, -cut)), null, `${letter} less ${cut}`);
  }
  assert.equal(decodeText(utf16('Miljä').slice(0, -1)), null);
  assert.equal(decodeText(utf16('A🎉').slice(0, -2)), null);
  // A Windows-1252 file that proved itself earlier may end in such a letter.
  assert.equal(decodeText(cp1252('Järvi;Miljä')), 'Järvi;Miljä');
});

test('a table imported on the Data tab keeps its letters', () => {
  assert.deepEqual(parseTableFile('guests.csv', decodeText(cp1252('Name;Town\r\nJärvinen;Åbo\r\n'))).rows, [['Järvinen', 'Åbo']]);
});
