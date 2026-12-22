// guards: src/control/dashboardUpdates.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { dashboardUpdates, sendDashboardUpdates } from '../src/control/dashboardUpdates.ts';

function results() {
  const values = { votes: '353', candidate: 'Leena' };
  const rows = ['Results', 'Strap', 'Map', 'Ticker', 'District'].map((graphic, i) => ({
    id: 'cue' + i,
    graphic,
    prepared: { ...values, candidate: 'Unapproved name' },
    shared: values,
  }));
  const live = { Results: 'cue0', Strap: 'cue1', Ticker: 'cue3', District: 'other' };
  const aired = Object.fromEntries(
    rows.map(({ graphic }) => [graphic, { votes: graphic === 'Ticker' ? '353' : '320', candidate: 'Leena' }]),
  );
  return dashboardUpdates(rows, live, aired);
}
const ok = { ok: true, skipped: [], pressedAgain: [], superseded: [] };

test('Only affected on-air cues get data updates, without manual edits, other cues or Takes', async () => {
  const sends = [];
  await sendDashboardUpdates(results(), {
    flush: async () => true,
    current: results,
    send: async (items) => {
      sends.push(items);
      return ok;
    },
  });
  assert.deepEqual(sends, [
    [
      { graphic: 'Results', msg: { t: 'update', data: { votes: '353' } } },
      { graphic: 'Strap', msg: { t: 'update', data: { votes: '353' } } },
    ],
  ]);
});

test('A failed save, changed score, changed cue or Out cancels the entire approved batch', async () => {
  for (const change of ['flush', 'values', 'cue', 'out', 'extra']) {
    const approved = results();
    const current = results();
    if (change === 'out') current.pop();
    if (change === 'cue') current[0].id = 'other';
    if (change === 'values') current[0].msg.data.votes = '354';
    if (change === 'extra') current.push({ ...current[0], graphic: 'Other' });
    await assert.rejects(
      sendDashboardUpdates(approved, {
        flush: async () => change !== 'flush',
        current: () => current,
        send: () => assert.fail('stale batch sent'),
      }),
      /changed/,
    );
  }
});

test('Report refused and skipped layers so the operator can review the output', async () => {
  const io = { flush: async () => true, current: results };
  await assert.rejects(
    sendDashboardUpdates(results(), { ...io, send: async () => ({ ...ok, skipped: ['Strap'] }) }),
    /Strap/,
  );
  await assert.rejects(
    sendDashboardUpdates(results(), { ...io, send: async () => ({ ok: false, note: 'Disconnected' }) }),
    /Disconnected/,
  );
});
