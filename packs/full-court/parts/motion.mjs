// The set's movement, as NoaCG's own animation data: the circle opens first, and the plates run out of it.
const key = (from, to, a, b, ease) => [{ time: from, value: a }, { time: to, value: b, ...(ease ? { ease } : {}) }];
const SHUT = { left: 'inset(0% 0% 0% 100%)', right: 'inset(0% 100% 0% 0%)', middle: 'inset(0% 50% 0% 50%)', down: 'inset(0% 0% 100% 0%)', up: 'inset(100% 0% 0% 0%)' };
const OPEN = 'inset(0% 0% 0% 0%)';
/** Opens towards the left, the right, both ways from the middle, down or up. */
const open = (way, from, to) => ({ clipPath: key(from, to, SHUT[way], OPEN) });
const shut = (way, from, to) => ({ clipPath: key(from, to, OPEN, SHUT[way], 'power3.in') });
const rise = (from, to) => ({ yPercent: key(from, to, 115, 0) });
const pop = (from, to) => ({ scale: key(from, to, 0, 1, 'back.out(1.5)') });
const drop = (from, to) => ({ scale: key(from, to, 1, 0, 'power3.in') });
const move = (axis, from, to, a, b, ease) => ({ [axis]: key(from, to, a, b, ease) });
const steps = (tin, layersIn, tout, layersOut) => ({ steps: [{ name: 'In', duration: tin, ease: 'power3.out', layers: layersIn }, { name: 'Out', duration: tout, ease: 'power3.in', layers: layersOut }] });

const halves = (p) => [
  { [`.${p}-left`]: move('xPercent', 0, 0.6, -101, 0), [`.${p}-right`]: move('xPercent', 0, 0.6, 101, 0), [`.${p}-circle`]: pop(0.4, 0.9) },
  { [`.${p}-circle`]: drop(0, 0.2), [`.${p}-left`]: move('xPercent', 0.1, 0.45, 0, -101), [`.${p}-right`]: move('xPercent', 0.1, 0.45, 0, 101) },
];
const press = (name, call) => ({ name, duration: 0.1, ease: 'none', calls: [{ time: 0, call }], layers: {} });
const operator = (from, to, event) => ({ from, to, trigger: 'operator', event });
/** Buttons that work at any time: a group of one state that leads to itself. */
const always = (id, name, ...events) => ({ id, initial: 'on', states: [{ id: 'on', name, timeline: press(name, 'pressed') }], transitions: events.map((event) => operator('on', 'on', event)) });
const machine = {
  groups: [
    { id: 'main', initial: 'off', defaultPath: ['onair', 'out'], states: [{ id: 'off', name: 'Off' }, { id: 'onair', name: 'On air' }, { id: 'out', name: 'Out' }], transitions: [] },
    {
      id: 'clock', initial: 'armed',
      states: [
        { id: 'armed', name: 'Before the quarter', timeline: press('Next quarter', 'setClock') },
        { id: 'running', name: 'Clock running', timeline: { ...press('Start clock', 'startMatchClock'), calls: [{ time: 0, call: 'startMatchClock' }, { time: 0, call: 'pressed' }] } },
        { id: 'stopped', name: 'Clock stopped', timeline: { ...press('Stop clock', 'stopMatchClock'), calls: [{ time: 0, call: 'stopMatchClock' }, { time: 0, call: 'pressed' }] } },
        { id: 'break', name: 'Break', timeline: press('Break', 'pressed') },
      ],
      // What is pressed between the quarters waits for Stop clock, so that a slip never moves a running clock.
      transitions: [
        operator('armed', 'running', 'clockStart'), operator('stopped', 'running', 'clockStart'), operator('running', 'stopped', 'clockStop'),
        operator('stopped', 'armed', 'nextQuarter'), operator('stopped', 'armed', 'overtime'), operator('stopped', 'armed', 'clockReset'), operator('stopped', 'armed', 'clockFive'),
        operator('stopped', 'break', 'halfTime'), operator('stopped', 'break', 'final'),
        operator('break', 'armed', 'nextQuarter'), operator('break', 'armed', 'overtime'), operator('break', 'stopped', 'undoBreak'),
      ],
    },
    always('one', 'Team 1', 'one1', 'two1', 'three1', 'less1', 'foul1', 'time1'),
    always('two', 'Team 2', 'one2', 'two2', 'three2', 'less2', 'foul2', 'time2'),
  ],
  controls: [
    { event: 'clockStart', label: 'Start clock', section: 'Clock', set: { f10: '' } },
    { event: 'clockStop', label: 'Stop clock', section: 'Clock' },
    { event: 'one1', label: '+1 {f0|Team 1}', section: 'Points, team 1', adjust: { f1: 1 } },
    { event: 'two1', label: '+2 {f0|Team 1}', section: 'Points, team 1', adjust: { f1: 2 } },
    { event: 'three1', label: '+3 {f0|Team 1}', section: 'Points, team 1', adjust: { f1: 3 } },
    { event: 'less1', label: '\u22121 {f0|Team 1}', section: 'Points, team 1', adjust: { f1: -1 }, min: { f1: 0 } },
    { event: 'one2', label: '+1 {f2|Team 2}', section: 'Points, team 2', adjust: { f3: 1 } },
    { event: 'two2', label: '+2 {f2|Team 2}', section: 'Points, team 2', adjust: { f3: 2 } },
    { event: 'three2', label: '+3 {f2|Team 2}', section: 'Points, team 2', adjust: { f3: 3 } },
    { event: 'less2', label: '\u22121 {f2|Team 2}', section: 'Points, team 2', adjust: { f3: -1 }, min: { f3: 0 } },
    { event: 'foul1', label: 'Foul {f0|1}', section: 'Fouls and timeouts', adjust: { f6: 1 } },
    { event: 'foul2', label: 'Foul {f2|2}', section: 'Fouls and timeouts', adjust: { f7: 1 } },
    { event: 'time1', label: 'Timeout {f0|1}', section: 'Fouls and timeouts', adjust: { f8: -1 }, min: { f8: 0 } },
    { event: 'time2', label: 'Timeout {f2|2}', section: 'Fouls and timeouts', adjust: { f9: -1 }, min: { f9: 0 } },
    { event: 'nextQuarter', label: 'Next quarter', section: 'Quarters', adjust: { f4: 1 }, set: { f5: '10:00', f6: '0', f7: '0', f10: '' } },
    // Half-time brings the three timeouts of the second half, and overtime one; fouls go on into overtime.
    { event: 'halfTime', label: 'Half-time', section: 'Quarters', set: { f10: 'HT', f8: '3', f9: '3' } },
    { event: 'overtime', label: 'Overtime', section: 'Quarters', adjust: { f4: 1 }, set: { f5: '5:00', f8: '1', f9: '1', f10: '' } },
    { event: 'final', label: 'Final', section: 'Quarters', set: { f10: 'FT' } },
    { event: 'undoBreak', label: 'Undo break', section: 'Quarters', set: { f10: '' } },
    { event: 'clockReset', label: 'Clock to 10:00', section: 'Quarters', destructive: true, set: { f5: '10:00', f10: '' } },
    { event: 'clockFive', label: 'Clock to 5:00', section: 'Quarters', destructive: true, set: { f5: '5:00', f10: '' } },
  ].map((control, i) => ({ ...control, order: i + 1 })),
};

const [openingIn, openingOut] = halves('opening');
const [fivesIn, fivesOut] = halves('fives');
export const motions = {
  opening: steps(1.1, { ...openingIn, '#f0': rise(0.35, 0.95), '#f1': rise(0.35, 0.95), '.opening-event': open('middle', 0.6, 1.1) }, 0.45, { '.opening-event': shut('middle', 0, 0.2), ...openingOut }),
  fives: steps(1.1, { ...fivesIn, '#f0': rise(0.35, 0.95), '#f1': rise(0.35, 0.95), '#list1': open('right', 0.4, 1.1), '#list2': open('left', 0.4, 1.1) }, 0.45, fivesOut),
  scorebug: { ...steps(0.9, { '.bug-centre': pop(0, 0.45), '.bug-left': open('left', 0.25, 0.9), '.bug-right': open('right', 0.25, 0.9) }, 0.4, { '.bug-left': shut('left', 0, 0.28), '.bug-right': shut('right', 0, 0.28), '.bug-centre': drop(0.2, 0.4) }), machine },
  bigplay: steps(0.9, { '.bigplay-ground': open('middle', 0, 0.45), '#f0': { yPercent: key(0.12, 0.6, 115, 0, 'back.out(1.3)') }, '.bigplay-team': open('middle', 0.5, 0.9) }, 0.35, { '.bigplay-team': shut('middle', 0, 0.15), '.bigplay-words': { opacity: key(0.05, 0.2, 1, 0) }, '.bigplay-ground': shut('middle', 0.05, 0.35) }),
  player: steps(0.95, { '.player-circle': pop(0, 0.45), '.player-top': open('right', 0.25, 0.75), '.player-low': open('right', 0.4, 0.9), '#f1': rise(0.35, 0.85), '#f2': rise(0.5, 0.95) }, 0.4, { '.player-low': shut('right', 0, 0.22), '.player-top': shut('right', 0.05, 0.28), '.player-circle': drop(0.2, 0.4) }),
  timeout: steps(0.8, { '.timeout-word': open('left', 0, 0.5), '.timeout-team': open('right', 0, 0.5), '#f0': rise(0.2, 0.7), '#who': rise(0.3, 0.8) }, 0.35, { '.timeout-word': shut('left', 0, 0.35), '.timeout-team': shut('right', 0, 0.35) }),
  quarters: steps(1.05, { '.quarters-names': open('right', 0, 0.5), '.quarters-row1': open('right', 0.1, 0.75), '.quarters-row2': open('right', 0.22, 0.87), '.quarters-head': open('middle', 0.4, 0.9), '#f0': rise(0.55, 1.05) }, 0.4, { '.quarters-head': shut('middle', 0, 0.2), '.quarters-row2': shut('right', 0, 0.3), '.quarters-row1': shut('right', 0.05, 0.35), '.quarters-names': shut('right', 0.1, 0.4) }),
  numbers: steps(1.05, { '.numbers-left': open('left', 0, 0.55), '.numbers-right': open('right', 0, 0.55), '#f1': rise(0.2, 0.7), '#f2': rise(0.2, 0.7), '.numbers-list': open('down', 0.25, 0.95), '.numbers-head': open('middle', 0.45, 0.95), '#f0': rise(0.6, 1.05) }, 0.4, { '.numbers-head': shut('middle', 0, 0.2), '.numbers-list': shut('down', 0, 0.28), '.numbers-left': shut('left', 0.15, 0.4), '.numbers-right': shut('right', 0.15, 0.4) }),
  best: steps(1.1, { '.best-circle': pop(0, 0.5), '.best-top': open('right', 0.3, 0.85), '#f2': rise(0.45, 1), '.best-head': open('up', 0.6, 0.95), '.best-low': open('down', 0.55, 1.1) }, 0.45, { '.best-head': shut('up', 0, 0.18), '.best-low': shut('down', 0, 0.22), '.best-top': shut('right', 0.08, 0.32), '.best-circle': drop(0.24, 0.45) }),
  table: steps(1.05, { '.standings-list': open('down', 0.1, 0.95), '.standings-head': open('middle', 0, 0.5), '#f0': rise(0.2, 0.7) }, 0.4, { '.standings-list': shut('down', 0, 0.35), '.standings-head': shut('middle', 0.15, 0.4) }),
  names: steps(0.95, { '.names-top1': open('right', 0, 0.5), '.names-low1': open('right', 0.15, 0.65), '.names-top2': open('left', 0.1, 0.6), '.names-low2': open('left', 0.25, 0.75), '#f0': rise(0.15, 0.65), '#f1': rise(0.3, 0.8), '#f2': rise(0.25, 0.75), '#f3': rise(0.4, 0.95) }, 0.4, { '.names-low1': shut('right', 0, 0.25), '.names-top1': shut('right', 0.1, 0.4), '.names-low2': shut('left', 0, 0.25), '.names-top2': shut('left', 0.1, 0.4) }),
};
