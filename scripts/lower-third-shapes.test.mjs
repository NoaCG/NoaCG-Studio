// gate: factory
// needs: browser
// guards: src/templates/lowerThirds/growFit.ts, src/templates/lowerThirds/accentInk.ts, src/templates/lowerThirds/lt73.ts, src/templates/lowerThirds/lt75.ts, src/templates/lowerThirds/lt77.ts, src/templates/lowerThirds/lt78.ts
//
// What the lt73-lt78 lower thirds work out from the typed words (issue #776), held on values that
// no sample text carries: Monogram's initial, Stairs' steps, the fit of a long name, and the ink of
// words printed on the accent in every palette the wizard offers.
/* global CAT, COMP, CON, VARS */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';

const entry = (rel) => fileURLToPath(new URL(rel, import.meta.url));

test('the new lower thirds derive the right picture from the words', () =>
  withBundledPage([
    { entry: entry('../src/templates/catalog.ts'), globalName: 'CAT' },
    { entry: entry('../src/preview/composeDocument.ts'), globalName: 'COMP' },
    { entry: entry('../src/templates/contract.ts'), globalName: 'CON' },
    { entry: entry('../src/model/cssVars.ts'), globalName: 'VARS' },
  ], async (page) => {
    const out = await page.evaluate(async () => {
      const open = async (id) => {
        const frame = document.createElement('iframe');
        frame.style.cssText = 'width:1920px;height:1080px;border:0';
        frame.srcdoc = COMP.composeDocument(CAT.variantById(id).create({}));
        document.body.appendChild(frame);
        await new Promise((r) => { frame.onload = r; });
        await frame.contentDocument.fonts.ready;
        const type = async (f0, f1 = '') => {
          frame.contentWindow.update(JSON.stringify({ f0, f1 }));
          await Promise.resolve();  // the refit answers in a mutation observer
          return frame.contentDocument;
        };
        return { type, frame };
      };

      const mono = await open('lt75');
      const initials = {};
      for (const name of ['Clara Reyes', 'Åsa', 'Leo Ek, PhD', 'Sam Ray Jr.', 'ana maria öst', '"Ray"', '']) {
        initials[name] = (await mono.type(name)).querySelector('.lower-third-initial').textContent;
      }

      const stairs = await open('lt77');
      const steps = {};
      for (const name of ['Åsa', 'Mia Koski', 'Maria de la Torre Montenegro']) {
        const doc = await stairs.type(name, 'DJ');
        steps[name] = {
          count: doc.querySelectorAll('.lower-third-step').length,
          text: doc.getElementById('f0').textContent,
        };
      }

      const long = 'Maria Fernanda Villanueva-Santacruz de la Torre Montenegro-Echeverria';
      const one = 'Wolfeschlegelsteinhausenbergerdorffwelchevoralternwarengewissenhaft'.repeat(2);
      const fit = {};
      for (const [value, name] of [[long, 'long'], [one, 'one word']]) for (const id of ['lt73', 'lt74', 'lt75', 'lt76', 'lt77', 'lt78']) {
        const doc = await (await open(id)).type(value, 'Director');
        const box = doc.getElementById('f0').getBoundingClientRect();
        const size = parseFloat(doc.defaultView.getComputedStyle(doc.getElementById('f0')).fontSize);
        fit[`${id}, ${name}`] = { left: box.left, right: box.right, size };
      }

      const inks = [];
      for (const palette of CON.PALETTES) {
        for (const id of ['lt73', 'lt75', 'lt77']) {
          const css = CAT.variantById(id).create({ palette }).css;
          const read = (name) => new RegExp(`--${name}:\\s*([^;]+);`).exec(css)[1].trim();
          const ink = read('accent-ink').replace(/^var\(--([\w-]+)\)$/, (_, name) => read(name));
          const ratio = VARS.contrastRatio(VARS.parseCssColor(ink), VARS.parseCssColor(read('accent')));
          if (ratio < 4.5) inks.push(`${id} ${palette.id} ${ratio}`);
        }
      }
      return { initials, steps, fit, inks };
    });

    assert.deepEqual(out.initials, {
      'Clara Reyes': 'R', 'Åsa': 'Å', 'Leo Ek, PhD': 'E', 'Sam Ray Jr.': 'R', 'ana maria öst': 'Ö', '"Ray"': 'R', '': '',
    });
    assert.deepEqual(out.steps, {
      'Åsa': { count: 1, text: 'Åsa' },
      'Mia Koski': { count: 2, text: 'Mia Koski' },
      'Maria de la Torre Montenegro': { count: 3, text: 'Maria de la Torre Montenegro' },
    });
    for (const [id, { left, right, size }] of Object.entries(out.fit)) {
      assert.ok(left >= 119.5 && right <= 1800.5, `${id}: the name stays in the safe area (${left} to ${right})`);
      assert.ok(size >= 20, `${id}: the name stays readable (${size}px)`);
    }
    assert.deepEqual(out.inks, [], 'words printed on the accent read in every palette');
  }));
