// Edits by hand change one thing in a graphic's files and nothing else.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from 'parse5';
import { find, styleOf, typefacesIn, withStyle, withText } from '../src/handedit.mjs';

const PAGE = `<!DOCTYPE html>
<html><head><script id="spx-template-definition" type="text/javascript">
window.SPXGCTemplateDefinition = {
    "description": "Strap",
    "DataFields": [
        { "field": "f0", "ftype": "textfield", "title": "Name",  "value": "Maya" },
        { "value": "Reporter", "field": "f1", "title": "Role" },
        { "field": "f2", "title": "Score", "value": 3 }
    ]
};
</script></head>
<body>
  <!-- Maya stays here -->
  <div class="strap"><div class="tag"><span class="dot"></span><span class="tag-text">STUDIO &amp; NEWS</span></div>
    <p><span id="f0" class="name">Maya</span></p><p class="b 1st"><span id="f1">Reporter</span> now</p></div>
<script>document.title = "Maya";</script>
</body></html>
`;

test('a fixed text changes in its one place', () => {
  const next = withText(PAGE, 'body > div.strap > div.tag > span.tag-text:nth-of-type(2)', 'A < B & "C"');
  assert.equal(next, PAGE.replace('STUDIO &amp; NEWS', 'A &lt; B &amp; "C"'));
});

test('a field changes in the page and in the list of fields', () => {
  const next = withText(PAGE, '#f0', 'Lena "L" $& </script>');
  assert.ok(next.includes('class="name">Lena "L" $&amp; &lt;/script&gt;</span>'));
  const list = JSON.parse(/Definition = (\{[\s\S]*?\});\n<\/script>/.exec(next)[1]).DataFields;
  assert.deepEqual(list.map((one) => one.value), ['Lena "L" $& </script>', 'Reporter', 3]);
  assert.ok(next.includes('"title": "Name",  "value"'), 'the form of the list stays');
  assert.ok(next.includes('<!-- Maya stays here -->') && next.includes('document.title = "Maya"'));
  assert.equal(JSON.parse(/Definition = (\{[\s\S]*?\});\n<\/script>/.exec(withText(PAGE, '#f1', 'Host'))[1]).DataFields[1].value, 'Host');
});

test('what is not one plain text is left alone', () => {
  for (const selector of ['#nothing', 'body > div.strap > p:nth-of-type(2)', 'body > div.other', 'body > div.strap > p', 'div', 'body > div.strap:hover', '']) assert.equal(withText(PAGE, selector, 'x'), null, selector);
});

test('names that need an escape are found', () => {
  assert.equal(find(parse(PAGE), 'body > div.strap > p.b.\\31 st:nth-of-type(2)').tagName, 'p');
});

test('a style is written once for each element and property, in a part of its own', () => {
  const css = '.name { font-family: var(--font-heading); }\n';
  const one = withStyle(css, '#f0', 'font-family', '"Oswald", Arial, sans-serif');
  assert.ok(one.startsWith(css));
  const two = withStyle(withStyle(one, '#f0', 'font-size', '40px'), '#f0', 'font-family', '"Anton", Arial, sans-serif');
  assert.equal(two, `${css}\n/* Set by hand in NoaCG Creator. */\n#f0 { font-family: "Anton", Arial, sans-serif; }\n#f0 { font-size: 40px; }\n/* End of what was set by hand. */\n`);
  assert.equal(withStyle(`${two}.later {}\n`, '#f0', 'font-size', '41px'), `${two.replace('40px', '41px')}.later {}\n`);
  assert.equal(styleOf(two, '#f0', 'font-size'), '40px');
  assert.equal(styleOf(css, '.name', 'font-family'), null);
  assert.throws(() => withStyle(css, '#f0', 'color', 'red; } body { display: none'));
});

test('the typefaces a graphic brings', () => {
  assert.deepEqual(typefacesIn('@font-face {\n font-family: "Inter";\n src: x; }\n@font-face { font-family: Inter; }\n@font-face { font-family: \'IBM Plex Sans\'; }'), ['Inter', 'IBM Plex Sans']);
});
