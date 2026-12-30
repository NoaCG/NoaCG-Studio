// Where the window opens, how large everything is, and what the right mouse button offers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitting, nextSize, roomFor, sizeKey } from '../app/place.mjs';
import { rowsFor } from '../app/right-click.mjs';

const screens = [{ x: 0, y: 0, width: 1920, height: 1040 }];
const kept = { x: 100, y: 50, width: 1200, height: 800, maximized: true, zoom: 1.25 };

test('the window opens where it was, and never where nobody can reach it', () => {
  assert.deepEqual(fitting(kept, screens), { bounds: { x: 100, y: 50, width: 1200, height: 800 }, maximized: true, zoom: 1.25 });
  assert.deepEqual(fitting({ ...kept, x: -1800 }, [...screens, { x: -1920, y: 0, width: 1920, height: 1080 }]).bounds.x, -1800);
  for (const away of [{ x: -1800 }, { x: 1850 }, { y: -400 }, { y: 1030 }]) assert.deepEqual(fitting({ ...kept, ...away }, screens).bounds, { width: 1200, height: 800 });
  assert.deepEqual(fitting({ ...kept, width: 10, height: 10 }, screens).bounds, { x: 100, y: 50, width: 960, height: 620 });
  assert.deepEqual(fitting({ ...kept, width: 3840, height: 2000 }, screens).bounds, { x: 100, y: 50, width: 1920, height: 1040 });
  for (const bad of [null, 5, {}, { ...kept, width: 'wide' }, { ...kept, x: 1.5 }]) assert.deepEqual(fitting(bad, screens).bounds, { width: 1440, height: 900 });
  assert.equal(fitting({ ...kept, zoom: 40 }, screens).zoom, 1);
});

test('Ctrl and + or − change the size, within the room that there is', () => {
  const press = (key, more = {}) => sizeKey({ type: 'keyDown', key, control: true, meta: false, alt: false, ...more }, false);
  assert.deepEqual(['+', '=', '-', '0', 'a'].map((key) => press(key)), [1, 1, -1, 0, null]);
  assert.deepEqual([press('+', { alt: true }), press('+', { control: false }), press('+', { type: 'keyUp' }), press('0', { control: false, meta: true })], [null, null, null, null]);
  assert.equal(sizeKey({ type: 'keyDown', key: '+', control: false, meta: true, alt: false }, true), 1);
  assert.deepEqual([nextSize(1, 1), nextSize(1.5, 1), nextSize(0.8, -1), nextSize(1.5, 0)], [1.1, 1.5, 0.8, 1]);
  assert.deepEqual([[960, 620], [1366, 700], [1920, 1040]].map(([width, height]) => roomFor(1.5, { width, height })), [1, 1.25, 1.5]);
  assert.equal(roomFor(0.8, { width: 960, height: 620 }), 0.8);
});

test('the right mouse button offers what can be done there, and nothing elsewhere', () => {
  const flags = { canCut: true, canCopy: true, canPaste: true, canSelectAll: true };
  const names = (on) => rowsFor({ isEditable: false, selectionText: '', linkURL: '', editFlags: flags, ...on }, () => {}).map(({ label }) => label);
  assert.deepEqual(names({}), []);
  assert.deepEqual(names({ isEditable: true }), ['Cut', 'Copy', 'Paste', undefined, 'Select all']);
  assert.deepEqual(names({ selectionText: 'a' }), ['Copy']);
  for (const linkURL of ['https://noacg.studio', 'http://example.com/a']) assert.deepEqual(names({ linkURL }), ['Copy link']);
  assert.deepEqual(names({ linkURL: 'http://127.0.0.1:5000/x' }), []);
  let copied;
  rowsFor({ isEditable: false, selectionText: '', linkURL: 'mailto:a@b.test', editFlags: flags }, (text) => { copied = text; })[0].click();
  assert.equal(copied, 'a@b.test');
});
