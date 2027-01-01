// gate: factory
// needs: browser
// guards: src/assets/svgImport.ts, src/components/wizard/import/typeReading.ts, src/components/wizard/import/stageMeasure.ts, src/components/wizard/import/svgDefault.ts, src/components/wizard/import/draft.ts
//
// WHAT KIND OF GRAPHIC AN IMPORTED DRAWING READS AS, where its layer names do not say.
//
// The real importer and the real defaults run on a blank page over drawings whose layers are
// named nothing useful. A type is APPLIED only where the drawing can hardly be anything else and
// is otherwise offered, so the cases that must NOT be applied matter as much as the ones that
// must: a wrong type puts wrong buttons on the operator's page.
//
//   node --test scripts/svg-type-reading.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const SPECS = [
  ['assets/svgImport.ts', 'NOACG_SVG'],
  ['components/wizard/import/svgDefault.ts', 'NOACG_DEFAULT'],
].map(([rel, globalName]) => ({ entry: root(`src/${rel}`), globalName }));

const svg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" font-family="sans-serif" fill="#fff">${body}</svg>`;
const line = (x, y, size, words, more = '') => `<text x="${x}" y="${y}" font-size="${size}" ${more}>${words}</text>`;
const box = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#123"/>`;
const answers = (words) => words.map((a, i) => box(300 + (i % 2) * 700, 500 + (i >> 1) * 180, 620, 140) + line(340 + (i % 2) * 700, 585 + (i >> 1) * 180, 44, a)).join('');

const CASES = {
  scorebug: svg(box(100, 60, 700, 80) + line(120, 115, 40, 'HAUKAT') + line(400, 115, 48, '3') + line(470, 115, 48, '1') + line(560, 115, 40, 'SUDET')),
  low: svg(box(100, 60, 700, 80) + line(120, 115, 40, 'HAUKAT') + line(400, 115, 48, '1') + line(470, 115, 48, '2') + line(560, 115, 40, 'SUDET')),
  twoPlates: svg(box(100, 60, 445, 150) + box(700, 60, 445, 150) + line(130, 115, 30, 'SAND') + line(460, 175, 54, '4') + line(730, 115, 30, 'PINE') + line(1060, 175, 54, '6')),
  quiz: svg(box(250, 180, 1400, 200) + line(300, 300, 60, 'Which planet is the hottest?') + answers(['Mercury', 'Venus', 'Earth', 'Mars'])),
  vote: svg(line(200, 200, 60, 'Where should we go?') + box(200, 300, 600, 60) + line(220, 345, 40, 'Coast') + line(900, 345, 40, '40%') + line(220, 445, 40, 'Forest') + line(900, 445, 40, '60%')),
  years: svg(line(300, 300, 60, 'When did it open?') + answers(['1945', '1950', 'Never', 'Later'])),
  // One answer set smaller than the rest: a board with an answer missing is no board.
  oddAnswer: svg(line(300, 300, 60, 'Which one?') + answers(['Mercury', 'Venus', 'Earth']) + box(1000, 680, 620, 140) + line(1040, 765, 30, 'The one nobody has seen')),
  // OFFERED, never applied. Both pairs run one way, so it may be shirts, dates or prices; the
  // figure sits nearer the other side's name, and is still paired in order.
  crowded: svg(box(100, 60, 700, 80) + line(120, 115, 40, 'HIFK') + line(420, 115, 48, '3') + line(460, 115, 40, 'TPS') + line(760, 115, 48, '2')),
  shirts: svg(box(100, 60, 900, 80) + line(120, 115, 48, '17') + line(200, 115, 40, 'Virtanen') + line(560, 115, 48, '24') + line(640, 115, 40, 'Korhonen')),
  bareVote: svg(line(200, 200, 60, 'Which story should lead?') + answers(['Transport', 'Housing']) + line(860, 585, 44, '38') + line(1560, 585, 44, '27')),
  table: svg(['Marsh', 'Dune', 'Reed'].map((n, i) => line(200, 300 + i * 100, 40, n) + line(700, 300 + i * 100, 40, String(9 - i * 2))).join('')),
  ticker: svg(box(0, 980, 1920, 80) + line(60, 1034, 40, 'Harbour tunnel reopens on Monday')),
  // NOTHING: figures that are not a score, a question with nothing to choose, plain text.
  strap: svg(box(100, 840, 900, 130) + line(130, 900, 48, 'Anna Virtanen') + line(130, 950, 30, 'Reporter')),
  player: svg(box(100, 840, 900, 130) + line(130, 920, 64, '17') + line(260, 900, 48, 'Anna Virtanen') + line(260, 950, 30, '24')),
  numbered: svg(['The coast', 'The forest'].map((n, i) => line(200, 300 + i * 100, 40, String(i + 1)) + line(300, 300 + i * 100, 40, n)).join('')),
  recap: svg(['Two early goals', 'A red card'].map((n, i) => line(200, 300 + i * 100, 40, `0${i + 1}`) + line(300, 300 + i * 100, 40, n)).join('')),
  asked: svg(box(300, 800, 1300, 140) + line(340, 880, 48, 'What was the hardest part?') + line(340, 925, 28, 'Sam from Leeds')),
};

const read = (page, source, options = {}) =>
  page.evaluate(
    async ([text, opts]) => {
      const result = window.NOACG_SVG.importSvgMarkup(text);
      const { mapping } = await window.NOACG_DEFAULT.svgDefaultImport(result, { width: 1920, height: 1080 }, opts);
      const words = new Map(result.candidates.map((c) => [c.label, c.sample]));
      return {
        type: mapping.behaviour,
        from: mapping.from,
        looksLike: mapping.looksLike,
        needs: mapping.proposed?.needs,
        boxes: Object.fromEntries(mapping.boxes.filter((b) => b.layer).map((b) => [`${b.role}${b.row ? ` ${b.row}` : ''}`, words.get(b.layer) ?? b.layer])),
      };
    },
    [source, options],
  );

test('a drawing with no useful layer names is read by what it says and how it is laid out', async (t) => {
  await withBundledPage(SPECS, async (page) => {
    await t.test('a match of two sides is a scoreboard, each figure with its own name', async () => {
      const bug = await read(page, CASES.scorebug);
      assert.deepEqual([bug.type, bug.from], ['score', 'drawing']);
      assert.deepEqual(Object.values(bug.boxes), ['HAUKAT', '3', 'SUDET', '1']);
      assert.deepEqual(Object.values((await read(page, CASES.low)).boxes), ['HAUKAT', '1', 'SUDET', '2']);
      assert.deepEqual(Object.values((await read(page, CASES.crowded, { as: 'score' })).boxes), ['HIFK', '3', 'TPS', '2']);
      assert.deepEqual(Object.values((await read(page, CASES.twoPlates)).boxes), ['SAND', '4', 'PINE', '6']);
    });

    await t.test('a question over equal boxes is a quiz, answers in reading order', async () => {
      const quiz = await read(page, CASES.quiz);
      assert.deepEqual([quiz.type, quiz.from], ['quiz', 'drawing']);
      assert.deepEqual(Object.values(quiz.boxes), ['Which planet is the hottest?', 'Mercury', 'Venus', 'Earth', 'Mars']);
    });

    await t.test('a question over percentages is a vote', async () => {
      const vote = await read(page, CASES.vote);
      assert.equal(vote.type, 'vote');
      assert.deepEqual(Object.values(vote.boxes), ['Where should we go?', 'Coast', '40%', 'Forest', '60%']);
    });

    await t.test('a drawing that may be several things is offered, never applied', async () => {
      for (const [name, offers] of [['bareVote', ['vote', 'quiz']], ['oddAnswer', ['quiz']], ['crowded', ['score']], ['shirts', ['score']], ['table', ['score']], ['ticker', ['crawl']]]) {
        const got = await read(page, CASES[name]);
        assert.equal(got.type, null, name);
        assert.deepEqual(got.looksLike, offers, name);
      }
    });

    await t.test('ordinary text is left alone', async () => {
      for (const name of ['strap', 'player', 'numbered', 'recap', 'asked']) {
        const got = await read(page, CASES[name]);
        assert.deepEqual([got.type, got.looksLike], [null, undefined], name);
      }
    });

    await t.test('an import told its type is that type, and says what it still needs', async () => {
      const told = await read(page, CASES.bareVote, { as: 'vote' });
      assert.deepEqual([told.type, told.from], ['vote', 'told']);
      assert.deepEqual(Object.values(told.boxes), ['Which story should lead?', 'Transport', '38', 'Housing', '27']);
      assert.equal((await read(page, CASES.scorebug, { as: 'none' })).type, null);
      const wrong = await read(page, CASES.strap, { as: 'quiz' });
      assert.equal(wrong.type, null);
      assert.ok(wrong.needs.length > 0);
    });

    await t.test('the moments the layers name stay bound when the drawing fills the rest', async () => {
      const states = ['A', 'B', 'C', 'D'].map((l, i) => `<g id="Correct ${l}" display="none">${box(300 + (i % 2) * 700, 500 + (i >> 1) * 180, 620, 140)}</g>`).join('');
      // The answers and their moments are named; only the question is not.
      const named = ['Mercury', 'Venus', 'Earth', 'Mars'].reduce((text, a, i) => text.replace(/<text ([^>]*)>(\w+)<\/text>/g, (m, at, w) => (w === a ? `<text id="Answer ${'ABCD'[i]}" ${at}>${w}</text>` : m)), CASES.quiz);
      const half = named.replace('</svg>', `${states}</svg>`);
      for (const opts of [{}, { as: 'quiz' }]) {
        const got = await read(page, half, opts);
        assert.equal(got.type, 'quiz');
        assert.deepEqual(Object.values(got.boxes).filter((b) => /^Correct/.test(b)), ['Correct A', 'Correct B', 'Correct C', 'Correct D']);
        assert.ok(Object.values(got.boxes).includes('Which planet is the hottest?'));
      }
    });

    await t.test('credits the notes suggest are credits when told so', async () => {
      const people = ['Nia Vale', 'Tomas Fen', 'Ari Moss'];
      const roll = svg(['Research', 'Sound', 'Edit'].map((role, i) => line(860, 200 + i * 250, 30, role, 'text-anchor="middle"') + line(860, 260 + i * 250, 48, people[i], 'text-anchor="middle"')).join(''));
      assert.deepEqual((await read(page, roll)).looksLike, ['credits']);
      assert.equal((await read(page, roll, { as: 'credits' })).type, 'credits');
    });

    // Every shipped example that is no board of its own stays what its names made it.
    await t.test('no shipped example is given a type its names did not', async () => {
      const folder = root('docs/tutorials/template-library/SVG');
      for (const file of readdirSync(folder).filter((f) => f.endsWith('.svg'))) {
        assert.notEqual((await read(page, readFileSync(`${folder}/${file}`, 'utf8'))).from, 'drawing', file);
      }
    });
  });
});

test('19.30 is text where the layer is named as a time, and a number everywhere else (#5378)', async () => {
  const layers = [
    ['Time', '19.30', false], ['start_time', '9.05', false], ['startTime 2', '19.30', false], ['Start', '19.30', false], ['Klo', '24.00', false], ['KELLO', '7.15', false], ['Aika', '19.30', false],
    ['Price', '12.50', true], ['Timeout', '19.30', true], ['Time out', '19.30', true], ['Start number', '19.30', true], ['Overtime', '12.30', true],
    ['Time', '9.5', true], ['Time', '19.75', true], ['Time', '25.10', true], ['Time', '12', true],
  ];
  await withBundledPage(SPECS, async (page) => {
    for (const [name, sample, numeric] of layers) {
      const found = await page.evaluate((text) => window.NOACG_SVG.importSvgMarkup(text).candidates.map((c) => c.numeric), svg(line(100, 100, 40, sample, `id="${name}"`)));
      assert.deepEqual(found, [numeric], `${name}: ${sample}`);
    }
  });
});
