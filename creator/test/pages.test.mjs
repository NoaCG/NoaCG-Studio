import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checked, faceOf, hasNothing } from '../src/pages.mjs';

const png = (width, height) => { const bytes = Buffer.alloc(40); bytes.write('\x89PNG\r\n\x1a\n\0\0\0\rIHDR', 'latin1'); bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20); return bytes; };
const PICTURE = `data:image/png;base64,${png(20, 10).toString('base64')}`;
const svg = (inside) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080">${inside}</svg>`;
const report = (more) => JSON.stringify({ width: 1920, height: 1080, texts: [], faces: [{ name: 'Inter-Bold', texts: ['Anna'] }], pictures: [], hidden: [], share: { whole: 0 }, ...more });
const take = (inside, more) => checked({ drawing: svg(inside), picture: png(1920, 1080), report: report(more) }, { label: 'Strap.ai', page: null });

test('what the closed window draws goes through', () => {
  const { drawing } = take(`<defs><linearGradient id="noacg-colour-1" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ff0000"/></linearGradient><clipPath id="noacg-cut-1"><path d="M0 0L1 1Z"/></clipPath></defs>
<g id="Bar &amp; words" opacity="0.5" style="mix-blend-mode:multiply"><rect x="1" y="2" width="3" height="4" fill="url(#noacg-colour-1)"/><path d="M1 2C1 2 3 4 5 6Z" fill="#1a3380" clip-path="url(#noacg-cut-1)"/></g>
<image x="0" y="0" width="20" height="10" href="${PICTURE}"/><text id="Anna" x="1" y="2" font-size="60" font-family="face 0">Anna &lt;script&gt;</text>`);
  assert.match(drawing, /font-family="Inter" font-weight="700"/);
});

test('a name cannot end where the typeface is filled in', () => {
  const { drawing } = take(`<g id=' font-family="face 0" onload=alert(1) '><rect x="1"/></g>`, { faces: [{ name: 'Evil' }] });
  assert.match(drawing, /<g id='[^']*'>/);
});

test('whatever it never draws stops the file', () => {
  for (const inside of [
    '<script>1</script>', '<foreignObject/>', '<style>a{}</style>', '<a href="https://example.org"><text>x</text></a>', '<use href="#x"/>', '<animate/>', '<svg/>',
    '<rect onclick="1"/>', '<rect xlink:href="x"/>', '<rect fill="url(https://example.org/a)"/>', '<rect fill="url(#other)"/>', '<rect style="background:url(x)"/>', '<path d="M0 0 javascript"/>',
    '<image href="https://example.org/a.png"/>', '<image href="data:image/svg+xml;base64,PHN2Zz4="/>', '<image href="data:image/png;base64,aaaa"/>', `<image href="data:image/png;base64,${png(20, 90_000).toString('base64')}"/>`, `<image href="${PICTURE}&quot;"/>`,
    '<!-- x -->', '<?x y?>', '<![CDATA[x]]>', 'loose words', '<g>', '<rect x="1" x="2"/>', '<g id="a&#1;b"/>', '<text font-family="Arial">x</text>', '<text font-family="face 7">x</text>',
    '<g>'.repeat(70) + '</g>'.repeat(70),
  ]) assert.throws(() => take(inside), inside);
  assert.throws(() => checked({ drawing: `<!DOCTYPE svg [<!ENTITY a "b">]>${svg('')}`, picture: png(1, 1), report: report() }, { label: 'a.ai', page: null }));
  assert.throws(() => checked({ drawing: svg(''), picture: Buffer.from('<html>'), report: report() }, { label: 'a.ai', page: null }));
  assert.throws(() => checked({ drawing: svg(''), picture: png(1, 1), report: '{' }, { label: 'a.ai', page: null }));
});

test('the report says what is no longer live, in short plain words', () => {
  const { report: said } = take('', { texts: ['a\u202Eb\nc', 7], hidden: ['Notes', 'x'.repeat(500)], pictures: [{ words: 'LEANING' }, { photo: true }, null, { text: true, words: ' \uE001 ' }], faces: [{ name: 'Anton-Black' }, null], share: 'no', pictureOpaque: 'yes' });
  assert.deepEqual([said.texts, said.pictures, said.pictureOpaque, said.comparison], [['a b c', '7'], 4, false, { result: 'shapes agree', share: 0 }]);
  assert.deepEqual(said.layers.map(({ name, state }) => [name.slice(0, 7), state]), [['LEANING', 'picture'], ['Some wo', 'picture'], ['Notes', 'not kept'], ['xxxxxxx', 'not kept'], ['Anton-B', 'editable']]);
  assert.ok(said.layers.every(({ name }) => name.length <= 120));
});

test('the name of a typeface gives its family and weight', () => {
  const short = (face) => { const { family, weight, italic, carried, unsure } = faceOf(face); return [family, weight, italic, carried, unsure]; };
  assert.deepEqual(short({ name: 'Inter-SemiBold' }), ['Inter', 600, false, true, false]);
  assert.deepEqual(short({ name: 'InterBold' }), ['Inter', 700, false, true, false]);
  assert.deepEqual(short({ name: 'MyriadPro-BoldIt' }).slice(0, 2), ['Myriad Pro', 700]);
  assert.deepEqual(short({ name: 'Arial-BoldItalicMT' }), ['Arial', 700, true, false, false]);
  assert.deepEqual(short({ name: "Evil'Font;}-Bold" }).slice(0, 2), ['Evil Font', 700]);
  assert.deepEqual(short({ name: '', bold: true }), ['Arial', 700, false, false, false]);
  assert.deepEqual(short({ name: 'Inter-Thin', drawn: true }), ['Inter', 400, false, true, true]);
});

test('an Illustrator file without its PDF is known by its words', () => {
  assert.ok(hasNothing({ texts: ['This is an Adobe® Illustrator® File that was', 'saved without PDF Content.'] }));
  assert.ok(!hasNothing({ texts: ['Aino Virtanen'] }));
});
