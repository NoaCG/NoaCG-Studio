// The score bug's buttons and motion, as NoaCG's own animation data, and its field list.
import '../../../scripts/lib/tsResolve.mjs';

const { emitAnimRegion } = await import('../../../src/templates/shared/animRuntime.ts');
const { matchClockJs } = await import('../../../src/templates/shared/matchClock.ts');

const press = (name, ...calls) => ({ name, duration: 0.1, ease: 'none', calls: calls.map((call) => ({ time: 0, call })), layers: {} });
const operator = (from, to, event) => ({ from, to, trigger: 'operator', event });
/** Buttons that work at any time: a group of one state that leads to itself. */
const always = (id, name, call, ...events) => ({ id, initial: 'on', states: [{ id: 'on', name, timeline: press(name, call) }], transitions: events.map((event) => operator('on', 'on', event)) });
/** What is pressed between the halves waits for Stop clock, so that a slip never moves a running clock. */
const words = ['halfTime', 'fullTime'];
const halves = ['secondHalf', 'extraTime', 'extraSecond'];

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
          { id: 'armed', name: 'Before kick-off', timeline: press('Reset clock', 'resetMatchClock', 'paintBug') },
          { id: 'running', name: 'Clock running', timeline: press('Start clock', 'startMatchClock', 'paintBug') },
          { id: 'stopped', name: 'Clock stopped', timeline: press('Stop clock', 'stopMatchClock', 'paintBug') },
          { id: 'ready', name: 'Before the next half', timeline: press('Next half', 'bugHalf') },
        ],
        transitions: [
          operator('armed', 'running', 'clockStart'), operator('stopped', 'running', 'clockStart'), operator('running', 'running', 'clockStart'),
          operator('running', 'stopped', 'clockStop'),
          ...['stopped', 'ready'].flatMap((from) => [...words.map((event) => operator(from, 'stopped', event)), ...halves.map((event) => operator(from, 'ready', event))]),
          operator('ready', 'running', 'clockStart'), operator('ready', 'armed', 'clockReset'),
          operator('running', 'armed', 'clockReset'), operator('stopped', 'armed', 'clockReset'),
        ],
      },
      always('goal1', 'Team 1 scoring', 'goalOne', 'goal1'),
      always('goal2', 'Team 2 scoring', 'goalTwo', 'goal2'),
      always('fix', 'Corrections, cards and added time', 'paintBug', 'less1', 'less2', 'red1', 'red2', 'notRed1', 'notRed2', 'more', 'none'),
    ],
    controls: [
      { event: 'clockStart', label: 'Start clock', section: 'Clock' },
      { event: 'clockStop', label: 'Stop clock', section: 'Clock' },
      { event: 'halfTime', label: 'Half-time', section: 'Halves', set: { f4: 'HT', f8: '0' } },
      { event: 'secondHalf', label: 'Second half', section: 'Halves', set: { f4: '2', f5: '45:00', f8: '0' } },
      { event: 'fullTime', label: 'Full time', section: 'Halves', set: { f4: 'FT', f8: '0' } },
      { event: 'extraTime', label: 'Extra time', section: 'Halves', set: { f4: '3', f5: '90:00', f8: '0' } },
      { event: 'extraSecond', label: 'Extra time, 2nd half', section: 'Halves', set: { f4: '4', f5: '105:00', f8: '0' } },
      { event: 'clockReset', label: 'Reset clock', section: 'Halves', destructive: true, set: { f4: '1', f5: '0:00', f8: '0' } },
      { event: 'more', label: 'Added time +1', section: 'Added time', adjust: { f8: 1 } },
      { event: 'none', label: 'No added time', section: 'Added time', set: { f8: '0' } },
      { event: 'goal1', label: 'Goal {f0|1}', section: 'Goals', adjust: { f1: 1 } },
      { event: 'goal2', label: 'Goal {f2|2}', section: 'Goals', adjust: { f3: 1 } },
      { event: 'less1', label: '\u22121 {f0|1}', section: 'Goals', adjust: { f1: -1 }, min: { f1: 0 } },
      { event: 'less2', label: '\u22121 {f2|2}', section: 'Goals', adjust: { f3: -1 }, min: { f3: 0 } },
      { event: 'red1', label: 'Red card {f0|1}', section: 'Red cards', adjust: { f6: 1 } },
      { event: 'red2', label: 'Red card {f2|2}', section: 'Red cards', adjust: { f7: 1 } },
      { event: 'notRed1', label: '\u22121 {f0|1}', section: 'Red cards', adjust: { f6: -1 }, min: { f6: 0 } },
      { event: 'notRed2', label: '\u22121 {f2|2}', section: 'Red cards', adjust: { f7: -1 }, min: { f7: 0 } },
    ].map((control, i) => ({ ...control, order: i + 1 })),
  },
};
export const bugs = [
  {
    slug: 'scorebug', name: 'Score and clock', layer: 12, description: 'Score, match clock with added time, and red cards',
    fields: [['Short name 1', 'textfield', 'QUA'], ['Score 1', 'number', '0'], ['Short name 2', 'textfield', 'LIN'], ['Score 2', 'number', '0'], ['Half', 'textfield', '1'], ['Clock', 'textfield', '0:00'],
      ['Red cards 1', 'number', '0'], ['Red cards 2', 'number', '0'], ['Added minutes', 'number', '0'], ['Colour 1', 'colour', 'Red'], ['Kit 1', 'kit', 'Stripes'], ['Colour 2', 'colour', 'Sky'], ['Kit 2', 'kit', 'Sash'],
      ['Break words', 'textfield', 'Half-time, Full time'], ['Goal word', 'textfield', 'Goal!'], ['Minutes in a half', 'number', '45']],
    // The element NoaCG reads as the match clock, by its class.
    clocks: { f5: 'class="holder bug-clock" data-count="up" data-start="0:00"' },
    root: 'class="bug"', part: 'scorebug', whole: true,
    js: `${matchClockJs('bug')}\n${emitAnimRegion(data)}\n`,
  },
];
