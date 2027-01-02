// guards: src/model/staysOn.ts, src/model/publishedRecord.ts, src/templates/pictureTarget.ts
//
// A LOGO STAYS WHEN THE NEXT PICTURE COMES (#5423). Every uploaded picture is a cue of one graphic,
// so a photo took the logo off. Ticked, the logo plays from a graphic of its own above the photos;
// unticked, it shares their layer and is replaced again. Pure, in Node.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { newPictureLayer, setStaysOn } = await import('../src/model/staysOn.ts');
const { addPictureToTemplate, createPictureTemplate } = await import('../src/templates/picture.ts');
const { pictureUploadRefusal, pictureUploadTarget } = await import('../src/templates/pictureTarget.ts');
const { publishedRecordDigest } = await import('../src/model/publishedRecord.ts');
const { parseDefinition } = await import('../src/model/spxDefinition.ts');
const { layerPeers } = await import('../src/control/ografOutcome.ts');
const { mergeTeamShow } = await import('../src/model/teamShowMerge.ts');

const DATA = 'data:image/png;base64,AA==';

/** A production of `files` uploaded pictures, one cue each, on `layer`. */
function production(files, { layer = 20, others = [], ...more } = {}) {
  let template = { ...createPictureTemplate(), name: 'Pictures' };
  const cues = files.map((fileName) => {
    const added = addPictureToTemplate(template, { fileName, data: `${DATA}#${fileName}` });
    template = added.template;
    return { id: fileName, sourceId: 'pics', label: fileName, values: { f0: added.path } };
  });
  return { id: 's', name: 'S', graphics: [{ id: 'pics', name: 'Pictures', type: 'picture', savedAt: 't', layer, template }, ...others], cues, ...more };
}
const tick = (show, cue, on = true, onAir = false) => setStaysOn(show, cue, on, { id: 'own', onAir });
const graphicOf = (show, cue) => show.graphics.find((g) => g.id === show.cues.find((c) => c.id === cue).sourceId);
/** What a Take of one cue takes off: the other graphics on its layer. */
const takesOff = (show, cue) => layerPeers(show.graphics.map((g) => ({ name: g.name, layer: g.layer, foreign: false })), graphicOf(show, cue).name);

test('a ticked logo gets a graphic of its own above the photos, with its picture only', () => {
  const show = production(['logo.png', 'a.png', 'b.png'], { layer: 22, others: [{ id: 'lt', name: 'Strap', type: 'lower-third', layer: 23, template: {} }] });
  const photos = structuredClone(show.graphics[0]);
  assert.equal(tick(show, 'logo.png'), true);
  const logo = graphicOf(show, 'logo.png');
  // 20 and 21 are free, but a picture there would be under the photos.
  assert.deepEqual([logo.id, logo.layer, logo.staysOn], ['own', 24, true]);
  assert.deepEqual(logo.template.assets.map((a) => a.path), ['images/logo.png']);
  assert.deepEqual(graphicOf(show, 'a.png'), photos, 'the photos are as they were');
  assert.deepEqual(takesOff(show, 'a.png'), []);
  assert.equal(pictureUploadTarget(show.graphics, [], 'Pictures').existing.id, 'pics', 'a later upload goes to the photos');
});

test('the copy opens on its own picture, in its definition and its fields', () => {
  const show = production(['a.png', 'logo.png']);
  tick(show, 'logo.png');
  const { html, fields } = graphicOf(show, 'logo.png').template;
  assert.equal(parseDefinition(html).fields[0].value, 'images/logo.png');
  assert.equal(fields[0].value, 'images/logo.png');
});

test('the copy\'s definition is right however the one before was laid out', () => {
  const show = production(['a.png', 'logo.png']);
  const pics = show.graphics[0].template;
  pics.html = pics.html.replace(/"field": "f0"/, '"field":"f0"').replace(/"value":\s*/, '"value" : ');
  tick(show, 'logo.png');
  const { html, fields, settings } = graphicOf(show, 'logo.png').template;
  assert.deepEqual(parseDefinition(html).fields, fields);
  assert.deepEqual(parseDefinition(html).settings, settings);
});

test('an upload never replaces a graphic that was ticked or made while it came in', () => {
  const show = production(['logo.png']);
  const first = pictureUploadTarget([], [], 'Pictures');
  assert.equal(pictureUploadRefusal([], first), null);
  assert.match(pictureUploadRefusal(show.graphics, first), /changed meanwhile/, 'another tab made "Pictures" first');
  const more = pictureUploadTarget(show.graphics, [], 'Pictures');
  assert.equal(pictureUploadRefusal(show.graphics, more), null);
  assert.equal(pictureUploadRefusal([], more), null, 'taken out meanwhile, it is made again');
  assert.match(pictureUploadRefusal(production(['logo.png', 'a.png']).graphics, more), /changed meanwhile/, 'another upload came in first');
  tick(show, 'logo.png');
  assert.match(pictureUploadRefusal(show.graphics, more), /changed meanwhile/);
  assert.match(pictureUploadRefusal(show.graphics, first), /changed meanwhile/);
});

test('unticked, it shares the photos\' layer again, and keeps its picture, place and size', () => {
  const show = production(['logo.png', 'a.png']);
  tick(show, 'logo.png');
  graphicOf(show, 'logo.png').adjust = { v: 1, scale: 0.25 };
  const before = structuredClone(graphicOf(show, 'logo.png'));
  assert.equal(tick(show, 'logo.png', false), true);
  delete before.staysOn;
  assert.deepEqual(graphicOf(show, 'logo.png'), { ...before, layer: 20 });
  assert.deepEqual(takesOff(show, 'a.png'), ['Pictures 2']);
  // And ticked once more it goes back above them, in place.
  assert.equal(tick(show, 'logo.png'), true);
  assert.deepEqual([show.graphics.length, graphicOf(show, 'logo.png').layer], [2, 21]);
});

test('a logo that is the only picture is marked in place, and photos uploaded later come under it', () => {
  const show = production(['logo.png'], { others: [{ id: 'lt', name: 'Strap', type: 'lower-third', layer: 19, template: {} }] });
  const digest = publishedRecordDigest(structuredClone(show));
  assert.equal(tick(show, 'logo.png', true, true), true, 'also while it is on air');
  assert.equal(graphicOf(show, 'logo.png').layer, 20);
  assert.equal(publishedRecordDigest(structuredClone(show)), digest, 'nothing to publish');
  assert.deepEqual(pictureUploadTarget(show.graphics, [], 'Pictures'), { existing: null, name: 'Pictures 2' });
  assert.equal(newPictureLayer(show), 18);
  assert.equal(newPictureLayer({ graphics: show.graphics.map((g) => ({ ...g, layer: 1 })) }), null, 'never over the logo');
});

test('a server template\'s layer counts as taken', () => {
  const show = production(['logo.png', 'a.png'], { playoutItems: [{ id: 'i', kind: 'template', name: 'X', layer: 21 }] });
  tick(show, 'logo.png');
  assert.equal(graphicOf(show, 'logo.png').layer, 22);
});

test('a picture a connected field chooses keeps every picture', () => {
  const show = production(['logo.png', 'a.png'], { bindings: { Pictures: { f0: 'show.sponsor' } } });
  tick(show, 'logo.png');
  assert.equal(graphicOf(show, 'logo.png').template.assets.length, 2);
  assert.deepEqual(show.bindings['Pictures 2'], { f0: 'show.sponsor' });
});

test('refused, and nothing changed: on air, with no layer above, and on any other graphic', () => {
  const shared = production(['logo.png', 'a.png']);
  const was = structuredClone(shared);
  assert.match(tick(shared, 'logo.png', true, true), /off air/);
  assert.deepEqual(shared, was);
  assert.match(tick(production(['logo.png', 'a.png'], { layer: 100 }), 'logo.png'), /No layer is free/);
  const library = production(['logo.png']);
  library.graphics[0].graphicId = 'lib';
  assert.equal(tick(library, 'logo.png'), false);
});

test('a tick cleared on one computer loses nothing of what another did meanwhile', () => {
  const base = { ...production(['logo.png', 'a.png']), updatedAt: '2027-01-01T00:00:00.000Z' };
  tick(base, 'logo.png');
  const ours = structuredClone(base);
  tick(ours, 'logo.png', false);
  const theirs = structuredClone(base);
  theirs.cues[0].note = 'After the opening';
  const pictures = theirs.graphics.find((g) => g.id === 'pics');
  const { template, path } = addPictureToTemplate(pictures.template, { fileName: 'b.png', data: DATA });
  Object.assign(pictures, { template, savedAt: 't2' });
  theirs.cues.push({ id: 'b.png', sourceId: 'pics', label: 'b', values: { f0: path } });
  const { doc, lost } = mergeTeamShow(base, ours, theirs, '2027-01-01T01:00:00.000Z');
  assert.deepEqual(lost, []);
  const logo = graphicOf(doc, 'logo.png');
  assert.deepEqual([logo.staysOn, logo.layer, logo.template.assets.length], [undefined, 20, 1]);
  assert.equal(doc.cues[0].note, 'After the opening');
  assert.ok(graphicOf(doc, 'b.png').template.assets.some((a) => a.path === path));
});
