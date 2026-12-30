// PREVIEW's document is made again only when a part it is made of changed (preview/keptDocument.ts).
import test from 'node:test';
import assert from 'node:assert/strict';

const { keptDocuments } = await import('../src/preview/keptDocument.ts');

const graphic = (over = {}) => ({ html: '<p>', css: 'p{}', js: 'x', resolution: { width: 1920, height: 1080 }, assets: [{ path: 'a.png', data: 'data:1' }], ...over });

test('a document is given again for equal parts, and made again for every changed one', () => {
  let made = 0;
  const doc = keptDocuments(() => `doc ${++made}`);
  assert.equal(doc(graphic()), 'doc 1');
  assert.equal(doc(graphic({ name: 'Renamed' })), 'doc 1');
  const changes = [
    { html: '<b>' }, { css: 'b{}' }, { js: 'y' }, { resolution: { width: 1080, height: 1080 } }, { resolution: { width: 1920, height: 1920 } },
    { assets: [] }, { assets: [{ path: 'b.png', data: 'data:1' }] }, { assets: [{ path: 'a.png', data: 'data:2' }] },
    { assets: [{ path: 'a.png', data: 'data:1', audio: { hash: 'h' } }] },
  ];
  changes.forEach((change, i) => assert.equal(doc(graphic(change)), `doc ${i + 2}`, JSON.stringify(change)));
});

test('a picture changed in the graphic itself is seen, and only the last few documents are kept', () => {
  let made = 0;
  const doc = keptDocuments(() => `doc ${++made}`, 2);
  const own = graphic();
  doc(own);
  own.assets[0].data = 'data:new';
  assert.equal(doc(own), 'doc 2');
  doc(graphic({ js: 'third' }));
  assert.equal(doc(own), 'doc 2');
  assert.equal(doc(graphic()), 'doc 4');
});
