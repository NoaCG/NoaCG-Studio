// SPIKE: turn a layered SVG from an image model into one the normal SVG import can use.
//
// Not product code and not called by anything. It answers one question: which defects of
// model-made SVGs can fixed rules repair, and which must be refused? Every step is general
// (no step knows a sample by name) and the picture is compared before and after.
//
//   node scripts/ai-svg-prepare-spike.mjs in.svg out.svg [--overlay] [--min-text 20]
//
// --overlay says the graphic goes over video, so an opaque full-frame background is a defect:
// a flat one is removed, a picture is refused.
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const [input, output, ...rest] = process.argv.slice(2);
const overlay = rest.includes('--overlay');
const minText = Number(rest[rest.indexOf('--min-text') + 1]) || 20;

/** Runs in the page: DOM work needs a real renderer for boxes and computed sizes. */
function prepare({ source, overlay, minText }) {
  const report = { done: [], refuse: [], googleFonts: [] };
  const XLINK = 'http://www.w3.org/1999/xlink';
  // 1. A whole @import goes, quotes and all. Google Fonts addresses hold semicolons, so
  //    cutting at the first one leaves half an address that disables the next style rule.
  const imports = /@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^\s;)]+))\s*\)?[^;]*;?/gi;
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
  if (doc.querySelector('parsererror')) return { report: { ...report, refuse: ['not valid XML'] } };
  for (const style of doc.querySelectorAll('style')) {
    style.textContent = style.textContent.replace(imports, (_, a, b, c) => {
      for (const m of (a ?? b ?? c ?? '').matchAll(/family=([^:&]+)/g)) report.googleFonts.push(decodeURIComponent(m[1]).replace(/\+/g, ' '));
      report.done.push('removed a web font link');
      return '';
    });
  }
  document.body.innerHTML = '';
  document.body.style.margin = '0';
  const svg = document.importNode(doc.documentElement, true);
  document.body.append(svg);

  // 2. A 16:9 drawing of any size becomes 1920x1080 by scaling one wrapper. Other shapes are refused.
  const vb = svg.viewBox.baseVal;
  const [w, h] = vb?.width ? [vb.width, vb.height] : [svg.width.baseVal.value, svg.height.baseVal.value];
  const wide = Math.abs(w / h / (16 / 9) - 1) < 0.02;
  if (!wide) report.refuse.push(`the drawing is ${w} x ${h}, not 16:9`);
  else if (w !== 1920 || h !== 1080 || vb.x || vb.y) {
    const wrap = document.createElementNS(svg.namespaceURI, 'g');
    wrap.setAttribute('transform', `scale(${1920 / w} ${1080 / h}) translate(${-(vb?.x || 0)} ${-(vb?.y || 0)})`);
    const drawn = [...svg.childNodes].filter((n) => !(n.nodeType === 1 && ['defs', 'style', 'metadata', 'title', 'desc'].includes(n.localName)));
    svg.append(wrap);
    wrap.append(...drawn);
    svg.setAttribute('viewBox', '0 0 1920 1080');
    svg.setAttribute('width', '1920');
    svg.setAttribute('height', '1080');
    report.done.push(`scaled ${w} x ${h} to 1920 x 1080`);
  }

  // 3. Text parked in <defs> and painted by <use> copies cannot be a field. The front copy
  //    becomes the text itself and the others point at it, so all follow one value.
  const ref = (u) => (u.getAttribute('href') ?? u.getAttributeNS(XLINK, 'href') ?? '').slice(1);
  for (const text of [...svg.querySelectorAll('defs text[id]')]) {
    const uses = [...svg.querySelectorAll('use')].filter((u) => ref(u) === text.id && !u.closest('defs'));
    const front = uses.filter((u) => getComputedStyle(u).fill !== 'none').at(-1);
    if (!front) continue;
    const g = document.createElementNS(svg.namespaceURI, 'g');
    for (const a of [...front.attributes]) if (!['href', 'xlink:href', 'x', 'y', 'width', 'height', 'id'].includes(a.name)) g.setAttribute(a.name, a.value);
    const [x, y] = [front.getAttribute('x') || 0, front.getAttribute('y') || 0];
    if (+x || +y) g.setAttribute('transform', `${g.getAttribute('transform') ?? ''} translate(${x} ${y})`.trim());
    front.replaceWith(g);
    g.append(text);
    report.done.push(`made "${text.textContent.trim()}" real text (${uses.length} copies follow it)`);
  }

  // 4. A full-frame opaque layer hides the video under an overlay.
  const frame = svg.getBoundingClientRect();
  if (overlay) for (const el of [...svg.querySelectorAll('rect, image, path')]) {
    if (el.closest('defs')) continue;
    const box = el.getBoundingClientRect();
    if (box.width < frame.width * 0.95 || box.height < frame.height * 0.95) continue;
    if (el.localName === 'image') report.refuse.push('a full-frame picture covers the video');
    else if (getComputedStyle(el).fill !== 'none') { el.remove(); report.done.push('removed a full-frame background'); }
  }

  // The import guesses the alignment of a line that states none and can move it. In SVG no
  // text-anchor means start, so write that down.
  for (const text of svg.querySelectorAll('text')) {
    if (!text.hasAttribute('text-anchor')) text.setAttribute('text-anchor', getComputedStyle(text).textAnchor);
  }

  // Layer names switch behaviours on: a decorative group the model called "Row-1-Meter" became a live
  // meter. Only the names the brief asks for stay; other drawn shapes and groups lose theirs.
  const asked = /^(Panel|Portrait|.+ box)$/;
  const used = new Set([...source.matchAll(/(?:url\(\s*['"]?|href=")#([^'")]+)/g)].map((m) => m[1]));
  for (const el of svg.querySelectorAll('[id]:not(text)')) {
    if (el.closest('defs, text') || asked.test(el.id) || used.has(el.id)) continue;
    el.removeAttribute('id');
  }

  // 5. Text too small to read on air is decoration, never an operator field.
  let fields = 0, fixed = 0;
  for (const text of svg.querySelectorAll('text')) {
    const m = text.getScreenCTM(), s = svg.getScreenCTM();
    const size = parseFloat(getComputedStyle(text).fontSize) * Math.hypot(m.a, m.b) / Math.hypot(s.a, s.b);
    const name = text.getAttribute('data-name') ?? text.id;
    if (size < minText && !/^(static|f|field):/.test(name)) { text.setAttribute('data-name', `static:${name || text.textContent.trim().slice(0, 24)}`); fixed++; }
    else fields++;
  }
  report.fields = fields;
  report.fixedText = fixed;
  if (!fields) report.refuse.push('no live text large enough to be a field');
  return { report, markup: new XMLSerializer().serializeToString(svg) };
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  // The file is untrusted: no script, no network.
  await page.route('**/*', (route) => (route.request().url().startsWith('data:') ? route.continue() : route.abort()));
  await page.setContent('<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src \'none\'"><body></body>');
  const { report, markup } = await page.evaluate(prepare, { source: readFileSync(input, 'utf8'), overlay, minText });
  if (markup) writeFileSync(output, markup);
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.refuse.length ? 1 : 0;
} finally {
  await browser.close();
}
