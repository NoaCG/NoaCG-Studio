// gate: factory
// needs: browser
// guards: src/templates/**
//
// THE CREDIT ROLLS WERE RENAMED, AND NOTHING ELSE ABOUT THEM MOVED.
//
// Four credit roll designs were named without a credits word ("Classic Roll", "Column Roll",
// "Roll of Remembrance", "Programme Roll"), so a person looking for credits read the shelf as
// "reels and crawls". They now say what they are. A design's name is written into what it
// emits (the template title, the definition and a css comment), so its emitted-code baseline row
// had to move with it. This file is the proof the move is the NAME and nothing else: put the old
// name back into today's output and it hashes to the row recorded before the rename. Their ids
// are what saved graphics, productions and agents refer to, so they must not move either.
// A saved graphic keeps its own html and never reads the catalog name, so it opens unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { emitCatalog, hash } from './catalog-emit.mjs';

/** id, the name before, the name now, and the emitted fingerprints recorded before the rename.
 *  The js fingerprints were re-taken for the empty-image comment in the shared field writer
 *  (#3218): only that one comment line moved; with main's graphicSourceContract.ts swapped back
 *  in, they hash to their previous values. Re-taken again for the sound runtime's dispose hook
 *  (#2854): only its two `unload` listener lines left the js; with them put back, they hash as before. Re-taken
 *  for the back-forward cache restore (#3554): with main's sound runtime put back, they hash as before.
 *  Re-taken for a one-cue graphic entered again (#2377): only the interpreter's test for the exit moved.
 *  Re-taken for the schedule's 12-hour time (#4008): only the shared parser's time rule and its comment moved.
 *  Re-taken for a press waiting at a snap (#2267, #4209): only the shared interpreter moved. */
const RENAMED = [
  { id: 'cr01', before: 'Classic Roll', now: 'Classic Roll Credits', html: '7b9255c5f53ae8ac', css: '644040b80b29b801', js: '8045d7ae7161ee10' },
  { id: 'cr02', before: 'Column Roll', now: 'Column Roll Credits', html: 'e7df2f94b7974f6a', css: '31f1dea41cfd3cd7', js: '60adb0df92bd4697' },
  { id: 'cr11', before: 'Roll of Remembrance', now: 'Remembrance Credits', html: '962a139c96f0be76', css: 'c79dd13e54bc0776', js: '8eab07db8e0a1daf' },
  { id: 'cr13', before: 'Programme Roll', now: 'Programme Roll Credits', html: '8bfa4fa004415e65', css: 'd34a1b7c934dcf11', js: '6ca2de73ce73a561' },
];

const emitted = await emitCatalog({ only: RENAMED.map((r) => r.id) });

test('the four credit rolls keep their ids and carry distinct names with a credits word', () => {
  const names = new Set();
  for (const r of RENAMED) {
    const e = emitted.find((x) => x.id === r.id);
    assert.ok(e, `${r.id} is no longer in the catalog: an id a saved production refers to moved`);
    assert.equal(e.name, r.now);
    assert.equal(e.templateName, r.now, `${r.id}: the graphic it creates must carry the same name as its card`);
    assert.match(e.name, /credit/i);
    names.add(e.name);
  }
  assert.equal(names.size, RENAMED.length);
});

test('their emitted output differs from before the rename by the name alone', () => {
  for (const r of RENAMED) {
    const e = emitted.find((x) => x.id === r.id);
    for (const pane of ['html', 'css', 'js']) {
      const restored = e[pane].split(r.now).join(r.before);
      assert.equal(hash(restored), r[pane], `${r.id} ${pane} changed beyond its name`);
    }
  }
});
