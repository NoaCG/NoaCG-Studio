// guards: packs/boundary/parts/score.js, packs/boundary/parts/motion.mjs, src/control/controlModel.ts
//
// THE CRICKET SCORE OF BOUNDARY. Its fields hold balls and changes of strike; the overs, the striker, the rates
// and the end of a chase are worked out on air. Innings are played here through the set's own buttons, beside a
// scorer that keeps overs and the striker the way a person does.
//
//   node --test scripts/boundary-score.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './lib/tsResolve.mjs';

const { eventPayload } = await import('../src/control/controlModel.ts');
const { machine } = await import('../packs/boundary/parts/motion.mjs');
const source = readFileSync(new URL('../packs/boundary/parts/score.js', import.meta.url), 'utf8');
const { reckon, ballsIn, whole, told } = new Function(`${source}\nreturn { reckon, ballsIn, whole, told };`)();
const read = (f) => reckon({ runs: whole(f.f9), wickets: whole(f.f10), balls: ballsIn(f.f11) + whole(f.f12), changes: whole(f.f13), target: whole(f.f16), last: ballsIn(f.f17), most: whole(f.f18) || 10 });
const buttons = Object.fromEntries(machine.controls.map((c) => [c.event, c]));

test('figures typed by hand', () => {
  const at = (runs, wickets, overs, more = {}) => read({ f9: runs, f10: wickets, f11: overs, f17: '20', f18: '10', ...more });
  assert.equal(at('87', '3', '12.4').rate, '6.87');
  assert.equal(at('87', '3', '12', { f12: '4' }).overs, '12.4');
  assert.equal(at('9', '0', '8').rate, '1.13', 'a half goes up');
  assert.deepEqual([at('120', '4', '15.2', { f16: '165' })].map((x) => [x.need, x.left, x.required]), [[45, 28, '9.64']]);
  assert.deepEqual([at('165', '5', '19.2', { f16: '165' })].map((x) => [x.won, x.by]), [['wickets', 5]]);
  assert.deepEqual([at('150', '7', '20', { f16: '165' })].map((x) => [x.won, x.by]), [['runs', 14]]);
  assert.equal(at('164', '10', '18', { f16: '165' }).won, 'tie');
  assert.equal(at('100', '3', '41', { f16: '240', f17: '' }).left, undefined, 'no limit of overs');
});

test('the last ball of a chase is told when it is complete', () => {
  const fields = { f9: '160', f10: '5', f11: '19', f12: '5', f16: '165', f17: '20', f18: '10' };
  const press = (event) => Object.assign(fields, eventPayload(buttons[event], (key) => fields[key]));
  const says = () => { const is = read(fields); return told(is, fields.f19 === 'BREAK') ? is.won : is.left; };
  press('run0by1');
  assert.equal(says(), undefined, 'no result yet, and no balls left');
  press('noBall');
  assert.equal(says(), 1, 'the ball is bowled again');
  press('run3by1');
  assert.equal(says(), undefined);
  press('breakNow');
  assert.equal(says(), 'tie');
  fields.f19 = '';
  press('extra');
  assert.equal(says(), 'wickets', 'a reached target needs no button');
});

test('innings played with the buttons', () => {
  let seed = 7;
  const chance = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  for (let match = 0; match < 30; match += 1) {
    const fields = { f16: '165', f17: '20', f18: '10' };
    const press = (event, times = 1) => { for (let i = 0; i < times; i += 1) Object.assign(fields, eventPayload(buttons[event], (key) => fields[key])); };
    press('bat1');
    assert.equal(fields.f16, '', 'the target of the match before goes');
    const kept = { runs: 0, out: 0, over: 0, ball: 0, on: 1, 1: [0, 0], 2: [0, 0] };
    const cross = (runs) => { if (runs % 2) kept.on = 3 - kept.on; };
    const bowled = () => { kept.ball += 1; if (kept.ball === 6) { kept.over += 1; kept.ball = 0; kept.on = 3 - kept.on; } };
    while (kept.out < 10 && kept.over < 20) {
      const who = kept.on;
      const runs = [0, 1, 2, 3, 4, 6][chance(6)];
      const ran = chance(4);
      const kind = chance(12);
      if (kind < 6) { press(`run${runs}by${who}`); kept.runs += runs; kept[who][0] += runs; kept[who][1] += 1; cross(runs); bowled(); }
      else if (kind < 7) { press(`run0by${who}`); press('extra', ran); kept.runs += ran; kept[who][1] += 1; cross(ran); bowled(); }
      else if (kind < 8) { press('wide'); press('extra', ran); kept.runs += 1 + ran; cross(ran); }
      else if (kind < 9) { press(`run${runs}by${who}`); press('noBall'); kept.runs += runs + 1; kept[who][0] += runs; kept[who][1] += 1; cross(runs); }
      else if (kind < 10) { press(`out${who}`); press(`new${who}`); kept.out += 1; kept[who] = [0, 0]; bowled(); }
      else if (kind < 11) { press(`run0by${who}`); press('wicket'); press(`new${3 - who}`); kept.out += 1; kept[who][1] += 1; kept[3 - who] = [0, 0]; bowled(); }
      const is = read(fields);
      assert.deepEqual([Number(fields.f9), Number(fields.f10), is.overs, is.striker, Number(fields.f1), Number(fields.f2), Number(fields.f4), Number(fields.f5), is.allOut],
        [kept.runs, kept.out, `${kept.over}.${kept.ball}`, kept.on, ...kept[1], ...kept[2], kept.out === 10], `match ${match}`);
    }
  }
});
