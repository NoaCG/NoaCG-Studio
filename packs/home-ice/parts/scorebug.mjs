// The score bug's buttons and motion, as NoaCG's own animation data, and its field list.
import '../../../scripts/lib/tsResolve.mjs';

const { emitAnimRegion } = await import('../../../src/templates/shared/animRuntime.ts');
const { matchClockJs } = await import('../../../src/templates/shared/matchClock.ts');

const press = (name, ...calls) => ({ name, duration: 0.1, ease: 'none', calls: calls.map((call) => ({ time: 0, call })), layers: {} });
const operator = (from, to, event) => ({ from, to, trigger: 'operator', event });
/** Buttons that work at any time: a group of one state that leads to itself. */
const always = (id, name, call, ...events) => ({ id, initial: 'on', states: [{ id: 'on', name, timeline: press(name, call) }], transitions: events.map((event) => operator('on', 'on', event)) });

const data = {
  version: 2, root: '.bug', speed: 1,
  steps: [
    { name: 'In', duration: 0.6, ease: 'power3.out', layers: { '.bug-box': { y: [{ time: 0, value: -260 }, { time: 0.6, value: 0 }] } } },
    { name: 'Out', duration: 0.4, ease: 'power3.in', layers: { '.bug-box': { y: [{ time: 0, value: 0 }, { time: 0.4, value: -260 }] } } },
  ],
  machine: {
    groups: [
      { id: 'main', initial: 'off', defaultPath: ['onair', 'out'], states: [{ id: 'off', name: 'Off' }, { id: 'onair', name: 'On air' }, { id: 'out', name: 'Out' }], transitions: [] },
      {
        id: 'clock', initial: 'armed',
        states: [
          { id: 'armed', name: 'At period start', timeline: press('Reset clock', 'resetMatchClock', 'bugReset') },
          { id: 'running', name: 'Clock running', timeline: press('Start clock', 'startMatchClock', 'bugStart') },
          { id: 'stopped', name: 'Clock stopped', timeline: press('Stop clock', 'stopMatchClock', 'bugStop') },
        ],
        transitions: [
          operator('armed', 'running', 'clockStart'), operator('stopped', 'running', 'clockStart'), operator('running', 'running', 'clockStart'),
          operator('running', 'stopped', 'clockStop'),
          ...['armed', 'running', 'stopped'].map((from) => operator(from, 'armed', 'nextPeriod')),
          operator('running', 'armed', 'clockReset'), operator('stopped', 'armed', 'clockReset'),
        ],
      },
      always('goal1', 'Team 1 scoring', 'goalOne', 'goal1'),
      always('goal2', 'Team 2 scoring', 'goalTwo', 'goal2'),
      always('fix', 'Score corrections', 'paintBug', 'less1', 'less2'),
      always('pen1', 'Team 1, first penalty', 'pressPenalty1', 'pen1', 'end1'),
      always('pen2', 'Team 1, second penalty', 'pressPenalty2', 'pen2', 'end2'),
      always('pen3', 'Team 2, first penalty', 'pressPenalty3', 'pen3', 'end3'),
      always('pen4', 'Team 2, second penalty', 'pressPenalty4', 'pen4', 'end4'),
    ],
    controls: [
      { event: 'clockStart', label: 'Start clock', section: 'Clock' },
      { event: 'clockStop', label: 'Stop clock', section: 'Clock' },
      { event: 'nextPeriod', label: 'Next period', section: 'Clock', adjust: { f4: 1 } },
      { event: 'clockReset', label: 'Reset clock', section: 'Clock', destructive: true },
      { event: 'goal1', label: 'Goal {f0|1}', section: 'Goals', adjust: { f1: 1 } },
      { event: 'goal2', label: 'Goal {f2|2}', section: 'Goals', adjust: { f3: 1 } },
      { event: 'less1', label: '\u22121 {f0|1}', section: 'Goals', adjust: { f1: -1 }, min: { f1: 0 } },
      { event: 'less2', label: '\u22121 {f2|2}', section: 'Goals', adjust: { f3: -1 }, min: { f3: 0 } },
      { event: 'pen1', label: '{f0|1} 2:00', section: 'Penalty', set: { f6: '2:00' } },
      { event: 'end1', label: '{f0|1} end', section: 'Penalty', set: { f6: '0:00' } },
      { event: 'pen3', label: '{f2|2} 2:00', section: 'Penalty', set: { f8: '2:00' } },
      { event: 'end3', label: '{f2|2} end', section: 'Penalty', set: { f8: '0:00' } },
      { event: 'pen2', label: '{f0|1} 2:00', section: 'Second penalty', set: { f7: '2:00' } },
      { event: 'end2', label: '{f0|1} end', section: 'Second penalty', set: { f7: '0:00' } },
      { event: 'pen4', label: '{f2|2} 2:00', section: 'Second penalty', set: { f9: '2:00' } },
      { event: 'end4', label: '{f2|2} end', section: 'Second penalty', set: { f9: '0:00' } },
    ].map((control, i) => ({ ...control, order: i + 1 })),
  },
};
const penalty = (title) => [title, 'textfield', '0:00'];
const bug = (count, start) => ({
  fields: [['Short name 1', 'textfield', 'NPI'], ['Score 1', 'number', '0'], ['Short name 2', 'textfield', 'TIM'], ['Score 2', 'number', '0'], ['Period', 'textfield', '1'], ['Clock', 'textfield', start],
    penalty('Penalty 1'), penalty('Second penalty 1'), penalty('Penalty 2'), penalty('Second penalty 2'), ['Colour 1', 'colour', 'Blue'], ['Colour 2', 'colour', 'Orange'],
    ['Period names', 'textfield', '1st, 2nd, 3rd, OT, SO'], ['Power play words', 'textfield', 'Power play'], ['Goal word', 'textfield', 'Goal!']],
  // The elements NoaCG reads as clocks: the match clock by its class, the four penalties by the events they name.
  clocks: { f5: `class="holder bug-clock" data-count="${count}" data-start="${start}"`, ...Object.fromEntries(['f6', 'f7', 'f8', 'f9'].map((id) => [id, 'class="holder" data-count="down" data-start="0:00" data-start-on="clockStart" data-stop-on="clockStop clockReset nextPeriod"'])) },
  root: 'class="bug"', part: 'scorebug', whole: true,
  js: `${matchClockJs('bug')}\n${emitAnimRegion(data)}\n`,
});
export const bugs = [
  { slug: 'scorebug', name: 'Score and clock', layer: 12, description: 'Score, period clock and running penalties; the clock counts down', ...bug('down', '20:00') },
  { slug: 'scorebug-up', name: 'Score and clock, counting up', layer: 12, description: 'The same with a clock that counts up', ...bug('up', '0:00') },
];
