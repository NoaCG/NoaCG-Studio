// `screenshot --against`: a frame measured against the picture it was made from. Offline: the frames
// are small drawings, so each expected number is known. Run `npm run build` first.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { compareWith, describeAgainst, readPicture } from '../dist/against.js';
import { closeBrowser, launchBrowser } from '../dist/browser.js';
import { UsageError } from '../dist/output.js';

const svg = (width, height, inner) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${inner}</svg>`;
const url = (markup) => `data:image/svg+xml;base64,${Buffer.from(markup).toString('base64')}`;
const rect = (x, y, width, height, fill = '#123456') => `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}"/>`;

let dir;
let page;
/** What a graphic looks like on air: a PNG with nothing behind it. */
async function frame(inner) {
  await page.setContent(`<body style="margin:0">${svg(1920, 1080, inner)}`);
  return page.screenshot({ omitBackground: true });
}
before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-against-'));
  page = await (await launchBrowser()).newPage({ viewport: { width: 1920, height: 1080 } });
});
after(async () => {
  await closeBrowser();
  await fs.rm(dir, { recursive: true, force: true });
});

test('a cropped picture is laid on what the graphic draws, wherever it stands and whatever its size', async () => {
  const ours = await frame(rect(120, 800, 800, 100));
  const { result, image } = await compareWith(ours, url(svg(1600, 200, rect(0, 0, 1600, 200))));
  assert.deepEqual(result, { wholeFrame: false, box: { x: 120, y: 800, width: 800, height: 100 }, scale: { x: 0.5, y: 0.5 }, seeThrough: false, share: 0, places: [] });
  assert.deepEqual([...image.subarray(1, 4)], [...Buffer.from('PNG')]);
  assert.match(describeAgainst(result).join('\n'), /under 0\.1 %.*no place stands out[\s\S]*x 120 to 920, y 800 to 900, which is 50 %/);
});

test('a bar that is too long is found where it ends, and a picture of the whole frame at any size keeps its places', async () => {
  const theirs = svg(3840, 2160, rect(200, 1600, 1600, 200) + rect(200, 1800, 800, 100, '#fff'));
  const { result } = await compareWith(await frame(rect(100, 800, 800, 100) + rect(100, 900, 600, 50, '#fff')), url(theirs));
  assert.equal(result.wholeFrame, true);
  // 200 of 50 px too many, in 800 by 100 and 600 by 50.
  assert.ok(Math.abs(result.share - 10_000 / 110_000) < 0.01, String(result.share));
  const [place] = result.places;
  assert.ok(Math.abs(place.x - 500) <= 32 && Math.abs(place.x + place.width - 700) <= 32 && Math.abs(place.y - 900) <= 32, JSON.stringify(place));
  // The same graphic in another place is not the same.
  assert.ok((await compareWith(await frame(rect(900, 100, 800, 100)), url(theirs))).result.share > 0.9);
});

test('another shape is said, and what cannot be compared is refused in words', async () => {
  const ours = await frame(rect(0, 0, 800, 100));
  assert.match(describeAgainst((await compareWith(ours, url(svg(400, 100, rect(0, 0, 400, 100))))).result).join('\n'), /another one: 200 % across and 100 % down/);
  await assert.rejects(compareWith(await frame(''), url(svg(40, 10, rect(0, 0, 40, 10)))), (e) => e instanceof UsageError && /graphic shows nothing/.test(e.message));
  await assert.rejects(compareWith(ours, url(svg(40, 10, ''))), /see-through everywhere/);
  await assert.rejects(compareWith(ours, 'data:image/png;base64,AAAA'), /cannot be read/);
  await assert.rejects(readPicture(path.join(dir, 'page.pdf')), /takes a picture/);
  await assert.rejects(readPicture(path.join(dir, 'gone.png')), /no picture at/);
});
