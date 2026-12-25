// guards: src/export/fieldReference.ts, src/export/showExport.ts, src/export/targets/casparcg.ts, src/export/targets/h2r.ts, src/export/targets/htmlOverlay.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { rolldown } from 'rolldown';
const bundle = await rolldown({ input: new URL('../src/export/fieldReference.ts', import.meta.url).pathname, platform: 'neutral', logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
const { fieldReferenceMd, fieldTableMd, showFieldReferenceMd } = await import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);
const template = { name: 'Authored receiving graphic', html: '', fields: [
  { field: 'f0', title: 'Heading', ftype: 'textfield', value: 'Harbour' },
  { field: 'f5', title: 'Logo', ftype: 'filelist', value: 'images/harbour.svg' },
], settings: { steps: '2' } };

test('a single-file field contract never recommends a nonexistent image path as its default or input', () => {
  const before = JSON.stringify(template);
  const md = fieldReferenceMd(template, undefined, { inlineAssets: true });
  assert.match(md, /\| `f5` \| Logo \| image file \| _Kept when omitted_ \|/);
  assert.match(md, /omit it to keep the current image, or send an image data URL/);
  assert.match(md, /This HTML has no `images\/` folder/);
  assert.doesNotMatch(md, /`images\/harbour\.svg`|takes a file name/);
  assert.match(md, /"f0": "Harbour"/);
  assert.equal(JSON.stringify(template), before);
});

test('folder packages retain their real path contract, while production single-file flavours inherit the note', () => {
  const folder = fieldTableMd(template);
  assert.match(folder, /`images\/harbour\.svg`/);
  assert.match(folder, /takes a file name from this package's `images\/` folder/);
  assert.equal(fieldTableMd(template, { inlineAssets: false }), folder);
  const md = showFieldReferenceMd('Receiving production', [{ template, layer: 20, file: 'receiving/receiving.html' }], { inlineAssets: true });
  assert.match(md, /_Kept when omitted_/); assert.doesNotMatch(md, /`images\/harbour\.svg`|takes a file name/);
  const empty = fieldTableMd({ ...template, fields: [{ ...template.fields[1], value: '' }] }, { inlineAssets: true });
  assert.match(empty, /_\(empty\)_/);
});

// The "Sending values" examples are what an operator or agent pastes into a playout client, so
// they must parse and carry the real values (#3580): no table escaping, line breaks kept, an
// empty default sent empty.
const awkward = { name: 'Poll', html: '', settings: {}, fields: [
  { field: 'f0', title: 'Question', ftype: 'textfield', value: 'Which "snack" wins? <A & B>' },
  { field: 'f1', title: 'Options', ftype: 'textarea', value: 'Popcorn | Nachos\nChocolate\r\n\tFruit |' },
  { field: 'f2', title: 'Footer', ftype: 'textfield', value: '' },
  { field: 'f3', title: 'Logo', ftype: 'filelist', value: 'images/logo.png' },
  { field: 'f4', title: 'Call', ftype: 'textfield', value: 'VOTE NOW' },
] };
const expected = { f0: awkward.fields[0].value, f1: awkward.fields[1].value, f2: '', f4: 'VOTE NOW' };

function codeBlockAfter(md, heading) {
  const lines = md.slice(md.indexOf(heading) + heading.length).split('\n').slice(1);
  while (lines[0] === '') lines.shift();
  const block = [];
  for (const line of lines) { if (!line.startsWith('    ')) break; block.push(line.slice(4)); }
  return block.join('\n');
}

test('the JSON example parses and carries every value as it is', () => {
  const md = fieldReferenceMd(awkward);
  const json = codeBlockAfter(md, 'JSON (SPX, most CasparCG clients, the bundled control panel):');
  assert.deepEqual(JSON.parse(json), expected);
  assert.doesNotMatch(json, /…|\\\|/);
});

// Script tests launch no browser and the repo carries no XML parser, so the XML is read strictly
// here: every line must be one known element, and no raw `<`, `&` or `"` may sit in a value.
function decodeXmlAttr(raw) {
  assert.doesNotMatch(raw, /[<"]|&(?!(?:amp|lt|gt|quot|apos|#9|#10|#13);)/, `unescaped character in ${raw}`);
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return raw.replace(/&(amp|lt|gt|quot|apos|#9|#10|#13);/g, (_, e) => named[e] ?? String.fromCharCode(Number(e.slice(1))));
}

test('the XML example is well formed and carries the same values', () => {
  const md = fieldReferenceMd(awkward);
  const lines = codeBlockAfter(md, 'the same fields, same ids:').split('\n');
  assert.equal(lines.shift(), '<templateData>');
  assert.equal(lines.pop(), '</templateData>');
  const parsed = Object.fromEntries(lines.map((line) => {
    const m = /^ {2}<componentData id="([^"]*)"><data id="text" value="([^"]*)" \/><\/componentData>$/.exec(line);
    assert.ok(m, `not a componentData line: ${line}`);
    return [decodeXmlAttr(m[1]), decodeXmlAttr(m[2])];
  }));
  assert.deepEqual(parsed, expected);
});

test('the examples sit in code blocks while the table keeps its cell escaping', () => {
  const md = fieldReferenceMd(awkward);
  assert.match(md, /\| `f1` \| Options \| text \(multi-line\) \| `Popcorn \\\| Nachos Chocolate/);
  assert.match(md, /\| `f2` \| Footer \| text \| _\(empty\)_ \|/);
  assert.match(md, /\n {4}\{"f0": /);
  assert.match(md, /\n {4}<templateData>\n {6}<componentData id="f0">/);
});

test('a field that follows a CSV file says so, except where nothing reads the file (#4324)', () => {
  const follows = { ...template, html: '<meta name="noacg-data-file" content="results.csv" data-rows="f1">' };
  assert.match(fieldTableMd(follows), /`f1` follows the file `results\.csv`/);
  assert.doesNotMatch(fieldTableMd(follows, { noDataFile: true }), /results\.csv/);
  assert.doesNotMatch(fieldTableMd(template), /follows the file/);
});
