// gate: factory
// needs: browser
// guards: src/assets/svgImport.ts, src/templates/importedDesign/svgBind.ts, src/templates/importedDesign/svg.ts, src/templates/importedDesign/shared.ts, src/model/spxDefinition.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';

const SVG = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';
const cases = [
  ['prefixed script', `<s:script xmlns:s="${SVG}">window.svgSentinel++</s:script>`],
  ['prefixed foreign content', `<s:foreignObject xmlns:s="${SVG}"><iframe xmlns="http://www.w3.org/1999/xhtml" srcdoc="&lt;script&gt;parent.svgSentinel++&lt;/script&gt;"/></s:foreignObject>`],
  ['foreign namespace iframe', '<iframe xmlns="http://www.w3.org/1999/xhtml" srcdoc="&lt;script&gt;parent.svgSentinel++&lt;/script&gt;"/>'],
  ['HTML parser breakout', '<p><iframe srcdoc="&lt;script&gt;parent.svgSentinel++&lt;/script&gt;"/></p>'],
  ['prefixed animation', `<s:set xmlns:s="${SVG}" attributeName="href" to="javascript:window.svgSentinel++"/>`],
  ['aliased executable URL', `<a xmlns:link="${XLINK}" link:href="jav&#x09;ascript:window.svgSentinel++"><text x="2" y="20">Click</text></a>`],
  ['encoded URL whitespace', '<a href="java&#x0a;script:window.svgSentinel++"><text x="2" y="20">Click</text></a>'],
  ['aliased HTML data navigation', `<a xmlns:link="${XLINK}" link:href="data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;"><text x="2" y="20">Click</text></a>`],
  ['local file navigation', '<a href="file:///tmp/untrusted.html"><text x="2" y="20">Click</text></a>'],
  ['CDATA at an HTML integration point', '<title><style><![CDATA[</style><img src="data:," onerror="window.svgSentinel++">]]></style></title>'],
  ['description integration point', '<desc><style>&lt;/style&gt;&lt;img src="data:," onerror="window.svgSentinel++"&gt;</style></desc>'],
  ['HTML font breakout', '<font COLOR="red"><form action="javascript:window.svgSentinel++"><input type="submit"/></form></font>'],
  ['aliased event handler', '<path xmlns:events="urn:events" events:onload="window.svgSentinel++"/>'],
  ['XML short comment reparsing', '<!---><img src="data:," onerror="window.svgSentinel++">-->'],
  ['XML comment reparsing', '<!--><img src="data:," onerror="window.svgSentinel++">-->'],
  ['XML processing instruction reparsing', '<?probe ><img src="data:," onerror="window.svgSentinel++">?>'],
];
const FONT_ADDRESS = 'https://fonts.googleapis.com/css2?family=Oswald:wght@400;700&display=swap';
// Each statement, and what the stylesheet keeps in its place.
const importStatements = [
  [`@import url('${FONT_ADDRESS}');`],
  [`@import url("${FONT_ADDRESS}") screen;`],
  [`@import url(${FONT_ADDRESS});`],
  [`@import '${FONT_ADDRESS}';`],
  [`@IMPORT "${FONT_ADDRESS}";`],
  [`@import url( '${FONT_ADDRESS}' );@import url(${FONT_ADDRESS});`],
  [`/* don't; */@import '${FONT_ADDRESS}';`, "/* don't; */"],
];
// Spellings meant to slip past the removal. Whatever text is left, nothing may be requested.
const hiddenImports = [
  "@\\69mport 'https://import.invalid/a.css';",
  "@\\i\\00004dport/**/'https://import.invalid/a.css';",
  "@import/**/'https://import.invalid/a.css';",
  "@im@import 'a';port 'https://import.invalid/a.css';",
  `@x xurl(a ")" );@import 'https://import.invalid/a.css';/*"*/`,
  `@x '\r;@import "https://import.invalid/a.css";/*'*/`,
];
const REMOTE = 'https://import.invalid/p.png';
// Styles that load a picture from elsewhere. Each has what the root carries, and what stands inside it.
const remoteStyles = [
  ['the style of the drawing', `style="background-image:url(${REMOTE})"`, ''],
  ['the style of a shape', '', `<rect width="9" height="9" style="filter:url(${REMOTE}#a)"/>`],
  ['a quoted address in a style', `style="background-image:url( '${REMOTE}' )"`, ''],
  ['a style address without its scheme', 'style="background-image:url(//import.invalid/p.png)"', ''],
  ['a style address with other slashes', 'style="background-image:url(https:\\\\import.invalid/p.png)"', ''],
  ['a style address with one slash', 'style="background-image:url(http:/import.invalid/p.png)"', ''],
  ['an escaped style address', 'style="background-image:u\\72l(\\68ttps://import.invalid/p.png)"', ''],
  ['an image set', `style="background-image:image-set('${REMOTE}' 1x)"`, ''],
  ['an image set through a variable', `style="--p:'${REMOTE}';background-image:image-set(var(--p) 1x)"`, ''],
  ['a stylesheet', '', `<style>svg{background-image:url(${REMOTE})}</style>`],
  ['an image set in a stylesheet', '', `<style>svg{background-image:image-set("${REMOTE}" 1x)}</style>`],
  ['two styles that join up', '', `<g style="x:y/*"/><g style="a:'*/}svg{background-image:url(${REMOTE})}'"/>`],
  ['a mask attribute', '', `<rect width="9" height="9" mask="url(${REMOTE})"/>`],
  ['a fill attribute', '', `<rect width="9" height="9" fill="url(${REMOTE}#a)"/>`],
  ['a cursor attribute', '', `<rect width="9" height="9" cursor="url(${REMOTE}), auto"/>`],
  ['a filter attribute', '', `<rect width="9" height="9" filter="url(${REMOTE}#a)"/>`],
];
// What a file may keep, to the letter.
const localStyles = [
  'fill:url(#paint)', "fill:url('#paint') red", 'background-image:url(data:image/png;base64,AA==)', 'background-image:url( "data:image/svg+xml,%3Csvg/%3E" )',
  'background-image:url(p.png)', "font-family:'DM Sans', \"Arial\"", '--a:"b \\"c\\" url(#d)"',
];
const NAMESPACES = `@namespace s "${SVG}";@namespace url(${SVG});`;
const observations = await withBundledPage([
  { entry: fileURLToPath(new URL('../src/assets/svgImport.ts', import.meta.url)), globalName: 'SVG_IMPORT' },
  { entry: fileURLToPath(new URL('../src/templates/importedDesign/svg.ts', import.meta.url)), globalName: 'SVG_TEMPLATE' },
  { entry: fileURLToPath(new URL('../src/model/spxDefinition.ts', import.meta.url)), globalName: 'SPX_DEFINITION' },
], async page => {
  const requested = [];
  await page.route('**/*', route => { requested.push(route.request().url()); return route.abort(); });
  const rows = [];
  for (const [name, markup] of cases) {
    rows.push(await page.evaluate(async ({ name, markup, SVG }) => {
      window.svgSentinel = 0;
      const observed = [];
      const append = document.body.append;
      const inspect = root => Array.from(root.querySelectorAll('*')).filter(node =>
        ['script', 'iframe', 'foreignobject', 'animate', 'set', 'form', 'input'].includes(node.localName.toLowerCase()) ||
        Array.from(node.attributes).some(attr => /^on/i.test(attr.localName) || (attr.localName.toLowerCase() === 'href' && (/^javascript:/i.test(attr.value.replace(/[\t\r\n]/g, '').trim()) || (node.localName === 'a' && !attr.value.startsWith('#')))))
      ).map(node => node.outerHTML);
      document.body.append = function (...nodes) {
        for (const node of nodes) if (node instanceof Element) observed.push(...inspect(node));
        return append.apply(this, nodes);
      };
      let result;
      try { result = window.SVG_IMPORT.importSvgMarkup(`<svg xmlns="${SVG}" width="100" height="40">${markup}<path d="M1 1L20 20"/></svg>`); }
      finally { document.body.append = append; }
      const rendered = document.createElement('div');
      rendered.innerHTML = result.markup;
      const reparsed = inspect(rendered);
      document.body.append(rendered);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const executed = window.svgSentinel;
      rendered.remove();
      return { name, observed, reparsed, executed };
    }, { name, markup, SVG }));
  }
  const control = await page.evaluate(({ SVG, XLINK }) => {
    const source = `<svg xmlns="${SVG}" xmlns:xlink="${XLINK}" width="200" height="100"><defs><linearGradient id="paint"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient><path id="curve" d="M5 50L180 50"/></defs><style>.label{fill:green}</style><rect width="200" height="100" fill="url(#paint)"/><use xlink:href="#curve"/><text class="label"><textPath href="#curve">Ordinary artwork</textPath></text><image href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4XcAAAAASUVORK5CYII=" width="1" height="1"/></svg>`;
    const result = window.SVG_IMPORT.importSvgMarkup(source);
    const doc = new DOMParser().parseFromString(result.markup, 'image/svg+xml');
    return { notices: result.notices, sample: result.candidates.map(row => row.sample), gradient: doc.querySelector('rect').getAttribute('fill'), use: doc.querySelector('use').getAttributeNS(XLINK, 'href'), textPath: doc.querySelector('textPath').getAttribute('href'), images: result.images.length, style: doc.querySelector('style').textContent, size: [result.width, result.height] };
  }, { SVG, XLINK });
  const aliases = await page.evaluate(({ SVG, XLINK }) => {
    const source = `<svg xmlns="${SVG}" xmlns:link="${XLINK}" width="100" height="40" xml:base="https://example.invalid/"><defs><path id="curve" d="M0 20H80"/></defs><use link:href="#curve"/><text><textPath link:href="#curve">Local text</textPath></text><image link:href="data:image/png;base64,AA==" width="1" height="1"/><a href="#primary" link:href="#fallback"/></svg>`;
    const result = window.SVG_IMPORT.importSvgMarkup(source);
    const doc = new DOMParser().parseFromString(result.markup, 'image/svg+xml');
    return { use: doc.querySelector('use').getAttribute('href'), textPath: doc.querySelector('textPath').getAttribute('href'), images: result.images.length, primary: doc.querySelector('a').getAttribute('href'), fallback: doc.querySelector('a').getAttributeNS(XLINK, 'href'), base: doc.documentElement.getAttribute('xml:base') };
  }, { SVG, XLINK });
  const envelope = await page.evaluate(source => {
    const result = window.SVG_IMPORT.importSvgMarkup(source);
    const doc = new DOMParser().parseFromString(result.markup, 'image/svg+xml');
    const rect = doc.querySelector('rect');
    return { text: result.candidates.map(row => row.sample), panel: ['x', 'y', 'width', 'height', 'fill'].map(name => rect.getAttribute(name)), privatePayloads: doc.getElementsByTagNameNS('*', 'pgf').length };
  }, readFileSync(new URL('../e2e/fixtures/svg-corpus/illustrator-save-as-foreignobject.svg', import.meta.url), 'utf8'));
  const precedence = await page.evaluate(({ SVG, XLINK }) => {
    return [
      'href="#curve" link:href="https://example.invalid/fallback"',
      'link:href="https://example.invalid/fallback" href="#curve"',
    ].map(attributes => {
      const source = `<svg xmlns="${SVG}" xmlns:link="${XLINK}" width="100" height="40"><defs><path id="curve" d="M0 20H80"/></defs><use ${attributes}/></svg>`;
      const result = window.SVG_IMPORT.importSvgMarkup(source);
      const use = new DOMParser().parseFromString(result.markup, 'image/svg+xml').querySelector('use');
      return use ? { href: use.getAttribute('href'), fallback: use.getAttributeNS(XLINK, 'href') } : null;
    });
  }, { SVG, XLINK });
  const labels = await page.evaluate(({ SVG }) => {
    const label = 'Guest --><b data-svg-label-marker>Example</b></script><b data-svg-definition-marker>Text</b>';
    const attribute = label.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const read = window.SVG_IMPORT.importSvgMarkup(`<svg xmlns="${SVG}" width="100" height="40"><text data-name="${attribute}" x="0" y="30">5:00</text></svg>`);
    return ['clock', 'credits'].map(mode => {
      const designSvg = { ...read, fields: read.candidates.map(candidate => ({ candidateId: candidate.id, title: candidate.label, sample: candidate.sample, numeric: candidate.numeric, countdown: mode === 'clock' })), images: [], outlines: [], fonts: [], behaviour: mode === 'credits' ? { kind: 'recipe', recipe: 'credits', fields: { credits: 0 }, layers: {} } : undefined };
      const template = window.SVG_TEMPLATE.IMPORTED_SVG.create({ designSvg });
      const document = new DOMParser().parseFromString(template.html, 'text/html');
      const definition = window.SPX_DEFINITION.parseDefinition(document.documentElement.outerHTML);
      return { mode, title: definition?.fields[0]?.title, markerCount: document.querySelectorAll('[data-svg-label-marker], [data-svg-definition-marker]').length, holder: document.getElementById('f0')?.tagName };
    });
  }, { SVG });
  const attributeText = await page.evaluate(({ SVG, XLINK }) => {
    const read = window.SVG_IMPORT.importSvgMarkup(`<svg xmlns="${SVG}" xmlns:link="${XLINK}" width="100" height="40"><a link:href="#&quot;&gt;&lt;b data-svg-link-marker&gt;"><text x="0" y="20">Local link</text></a></svg>`);
    const xml = new DOMParser().parseFromString(read.markup, 'image/svg+xml');
    const html = document.createElement('div');
    html.innerHTML = read.markup;
    return { xml: xml.querySelector('a').getAttribute('href'), html: html.querySelector('a').getAttribute('href'), markerCount: html.querySelectorAll('[data-svg-link-marker]').length };
  }, { SVG, XLINK });
  const imports = await page.evaluate(({ SVG, statements }) => statements.map(statement => {
    const read = window.SVG_IMPORT.importSvgMarkup(`<svg xmlns="${SVG}" width="100" height="40"><style><![CDATA[${statement}.name{font-family:'Oswald';font-size:46px}.role{font-family:'DM Sans'}]]></style><text class="name" x="0" y="30">Name</text></svg>`);
    const holder = document.createElement('div');
    holder.innerHTML = read.markup;
    document.body.append(holder);
    const observed = { style: holder.querySelector('style').textContent, size: getComputedStyle(holder.querySelector('text')).fontSize, fonts: read.fonts.map(font => font.family), notices: read.notices.length };
    holder.remove();
    return observed;
  }), { SVG, statements: importStatements.map(([statement]) => statement) });
  const show = markup => page.evaluate(async markup => {
    const holder = document.createElement('div');
    holder.innerHTML = markup;
    document.body.append(holder);
    await new Promise(resolve => setTimeout(resolve, 100));
    holder.remove();
  }, markup);
  const importRequests = [];
  for (const css of hiddenImports) {
    // `&#13;` keeps the carriage return through the XML parser.
    const source = `<svg xmlns="${SVG}" width="100" height="40"><style>${css.replace(/\r/g, '&#13;')}</style><path d="M1 1L20 20"/></svg>`;
    const read = await page.evaluate(source => window.SVG_IMPORT.importSvgMarkup(source).markup, source);
    requested.length = 0;
    await show(source);
    const raw = requested.length;
    requested.length = 0;
    await show(read);
    importRequests.push({ raw, imported: requested.length });
  }
  const styleRequests = [];
  for (const [, root, inside] of remoteStyles) {
    const source = `<svg xmlns="${SVG}" width="100" height="40" ${root}>${inside}<path d="M1 1L20 20"/></svg>`;
    const read = await page.evaluate(source => { const { markup, notices } = window.SVG_IMPORT.importSvgMarkup(source); return { markup, notices: notices.length }; }, source);
    requested.length = 0;
    await show(source);
    const raw = requested.length;
    requested.length = 0;
    await show(read.markup);
    styleRequests.push({ raw, imported: requested.length, named: read.markup.includes('import.invalid'), notices: read.notices });
  }
  const kept = await page.evaluate(({ SVG, styles, NAMESPACES }) => {
    const text = value => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const read = window.SVG_IMPORT.importSvgMarkup(`<svg xmlns="${SVG}" width="100" height="40"><style>${NAMESPACES}</style>${styles.map(style => `<g style="${text(style)}"/>`).join('')}<rect width="9" height="9" fill="url(#paint)" filter="url(#soft)" data-note="url(https://import.invalid/)"/></svg>`);
    const doc = new DOMParser().parseFromString(read.markup, 'image/svg+xml');
    const [own, hoisted] = Array.from(doc.querySelectorAll('style'), el => el.textContent);
    const rect = doc.querySelector('rect');
    return { own, styles: styles.filter(style => hoisted.includes(`{${style};}`)), attributes: ['fill', 'filter', 'data-note'].map(name => rect.getAttribute(name)), notices: read.notices };
  }, { SVG, styles: localStyles, NAMESPACES });
  const importTimes = await page.evaluate(({ SVG }) => Object.fromEntries([
    ['followed by spaces', `@import url(${' '.repeat(5000)}`],
    ['written over and over', '@import url('.repeat(100000)],
    ['with a string after each', 'url("a"'.repeat(100000)],
    ['holding a large picture', `a{b:url(data:image/png;base64,${'A'.repeat(8000000)})}`],
  ].map(([name, css]) => {
    const started = performance.now();
    window.SVG_IMPORT.importSvgMarkup(`<svg xmlns="${SVG}" width="100" height="40"><style>${css}</style><text x="0" y="30">Name</text></svg>`);
    return [name, performance.now() - started];
  })), { SVG });
  return { rows, control, aliases, envelope, precedence, labels, attributeText, imports, importRequests, importTimes, styleRequests, kept };
});

for (const row of observations.rows) test(`SVG import removes ${row.name} before live insertion and HTML reparse`, () => {
  assert.deepEqual(row, { name: row.name, observed: [], reparsed: [], executed: 0 },
    'imported SVG must not expose active content in either live DOM or execute code');
});
test('ordinary SVG artwork and internal image/definition references survive sanitization', () => {
  assert.deepEqual(observations.control, { notices: [], sample: ['Ordinary artwork'], gradient: 'url(#paint)', use: '#curve', textPath: '#curve', images: 1, style: '.label{fill:green}', size: [200, 100] });
});

test('aliased local references and image inventory survive, without a remote XML base', () => {
  assert.deepEqual(observations.aliases, { use: '#curve', textPath: '#curve', images: 1, primary: '#primary', fallback: null, base: null });
});

test('a safe SVG2 reference survives an unsafe XLink fallback in either attribute order', () => {
  assert.deepEqual(observations.precedence, [{ href: '#curve', fallback: null }, { href: '#curve', fallback: null }]);
});

test('uploaded layer titles stay text in exported clock and credits comments', () => {
  const label = 'Guest --><b data-svg-label-marker>Example</b></script><b data-svg-definition-marker>Text</b>';
  assert.deepEqual(observations.labels, [
    { mode: 'clock', title: `${label} (minutes)`, markerCount: 0, holder: 'DIV' },
    { mode: 'credits', title: label, markerCount: 0, holder: 'DIV' },
  ]);
});

test('aliased fragment meta-characters stay attribute text across XML serialization and HTML parsing', () => {
  const value = '#"><b data-svg-link-marker>';
  assert.deepEqual(observations.attributeText, { xml: value, html: value, markerCount: 0 });
});

test('removing the Illustrator private editing payload preserves its text and panel geometry', () => {
  assert.deepEqual(observations.envelope, { text: ['Aino Virtanen', 'Student editor'], panel: ['190', '760', '880', '180', '#0D1017'], privatePayloads: 0 });
});

for (const [i, [statement, kept = '']] of importStatements.entries()) test(`a stylesheet import is removed whole and the rules after it still apply: ${statement}`, () => {
  assert.deepEqual(observations.imports[i], {
    style: `${kept}.name{font-family:'Oswald';font-size:46px}.role{font-family:'DM Sans'}`,
    size: '46px', fonts: ['Oswald', 'DM Sans'], notices: 1,
  });
});

for (const [i, css] of hiddenImports.entries()) test(`a disguised stylesheet import requests nothing: ${JSON.stringify(css)}`, () => {
  assert.equal(observations.importRequests[i].imported, 0);
});

for (const [i, [name]] of remoteStyles.entries()) test(`a remote address in ${name} is removed, with a notice`, () => {
  const { imported, named, notices } = observations.styleRequests[i];
  assert.deepEqual({ imported, named, notices }, { imported: 0, named: false, notices: 1 });
});

test('the probe sees a request when a remote style is left in', () => {
  assert.ok(observations.styleRequests.filter(row => row.raw > 0).length >= 10, JSON.stringify(observations.styleRequests.map(row => row.raw)));
});

test('local and embedded addresses, plain text and namespaces in styles are kept to the letter', () => {
  assert.deepEqual(observations.kept, { own: NAMESPACES, styles: localStyles, attributes: ['url(#paint)', 'url(#soft)', 'url(https://import.invalid/)'], notices: [] });
});

for (const [name, ms] of Object.entries(observations.importTimes)) test(`an import whose address never closes, ${name}, does not hold the page up`, () => {
  assert.ok(ms < 5000, `${Math.round(ms)} ms`);
});

test('the probe sees a request when a disguised import is left in', () => {
  assert.ok(observations.importRequests.filter(row => row.raw > 0).length >= 5);
});
