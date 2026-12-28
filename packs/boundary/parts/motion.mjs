// The set's movement, as NoaCG's own animation data: boards open from the side they stand on, and number plates are hung from above.
const key = (from, to, a, b, ease) => [{ time: from, value: a }, { time: to, value: b, ...(ease ? { ease } : {}) }];
const SHUT = { left: 'inset(0% 0% 0% 100%)', right: 'inset(0% 100% 0% 0%)', middle: 'inset(0% 50% 0% 50%)', down: 'inset(0% 0% 100% 0%)', up: 'inset(100% 0% 0% 0%)' };
const OPEN = 'inset(0% 0% 0% 0%)';
/** Opens towards the left, the right, both ways from the middle, down or up. */
const open = (way, from, to) => ({ clipPath: key(from, to, SHUT[way], OPEN) });
const shut = (way, from, to) => ({ clipPath: key(from, to, OPEN, SHUT[way], 'power3.in') });
const rise = (from, to) => ({ yPercent: key(from, to, 115, 0) });
/** Hung from above, into its place. */
const fall = (from, to) => ({ yPercent: key(from, to, -115, 0, 'power3.out') });
const move = (axis, from, to, a, b, ease) => ({ [axis]: key(from, to, a, b, ease) });
const steps = (tin, layersIn, tout, layersOut) => ({ steps: [{ name: 'In', duration: tin, ease: 'power3.out', layers: layersIn }, { name: 'Out', duration: tout, ease: 'power3.in', layers: layersOut }] });

const press = (name, call) => ({ name, duration: 0.1, ease: 'none', calls: [{ time: 0, call }], layers: {} });
const operator = (from, to, event) => ({ from, to, trigger: 'operator', event });
/** Buttons that work at any time: a group of one state that leads to itself. */
const always = (id, name, ...events) => ({ id, initial: 'on', states: [{ id: 'on', name, timeline: press(name, 'pressed') }], transitions: events.map((event) => operator('on', 'on', event)) });
/** The buttons of one batter: `n` 1 or 2, and the fields of name, runs and balls faced. */
const batter = (n, name, made, faced) => {
  const who = `{${name}|Batter ${n}}`;
  const section = `Ball to batter ${n}`;
  // Odd runs change the strike; the end of an over is worked out from the balls.
  const shot = (runs) => ({ event: `run${runs}by${n}`, label: `${runs} ${who}`, section, adjust: { ...(runs ? { [made]: runs, f9: runs } : {}), [faced]: 1, f12: 1, ...(runs % 2 ? { f13: 1 } : {}) } });
  return [
    ...[0, 1, 2, 3, 4, 6].map(shot),
    { event: `out${n}`, label: `Out ${who}`, section, adjust: { [faced]: 1, f12: 1, f10: 1 } },
    { event: `new${n}`, label: `New batter ${n}`, section, payload: [name], set: { [made]: '0', [faced]: '0' } },
  ];
};
/** A new innings: everything of the one before goes. */
const toBat = (n, field) => ({ event: `bat${n}`, label: `{${field}|Team ${n}} to bat`, section: 'Innings', destructive: true, set: { f8: String(n), f0: '', f1: '0', f2: '0', f3: '', f4: '0', f5: '0', f9: '0', f10: '0', f11: '0', f12: '0', f13: '0', f14: '', f15: '', f16: '', f19: '' } });
const buttons = [
  ...batter(1, 'f0', 'f1', 'f2'), ...batter(2, 'f3', 'f4', 'f5'),
  { event: 'wide', label: 'Wide', section: 'Extras and wickets', adjust: { f9: 1 } },
  // After the button of the shot, 0 too: the ball is bowled again, but the batter faced it.
  { event: 'noBall', label: 'No-ball', section: 'Extras and wickets', adjust: { f9: 1, f12: -1 }, min: { f12: 0 } },
  { event: 'extra', label: '+1 bye / extra', section: 'Extras and wickets', adjust: { f9: 1, f13: 1 } },
  { event: 'wicket', label: '+1 wicket', section: 'Extras and wickets', adjust: { f10: 1 } },
  { event: 'strike', label: 'Change strike', section: 'Extras and wickets', adjust: { f13: 1 } },
  { event: 'breakNow', label: 'End of innings', section: 'Innings', set: { f19: 'BREAK' } },
  toBat(1, 'f6'), toBat(2, 'f7'),
];
export const machine = {
  groups: [
    { id: 'main', initial: 'off', defaultPath: ['onair', 'out'], states: [{ id: 'off', name: 'Off' }, { id: 'onair', name: 'On air' }, { id: 'out', name: 'Out' }], transitions: [] },
    always('batters', 'Batters', ...buttons.slice(0, 16).map((b) => b.event)),
    always('innings', 'Innings', ...buttons.slice(16).map((b) => b.event)),
  ],
  controls: buttons.map((control, i) => ({ ...control, order: i + 1 })),
};

export const motions = {
  opening: steps(1.1, { '.opening-first': open('right', 0, 0.55), '.opening-other': open('right', 0.1, 0.65), '.opening-stumps': { yPercent: key(0, 0.6, 100, 0) }, '.opening-bail1': move('y', 0.55, 0.85, -160, 0, 'power2.in'), '.opening-bail2': move('y', 0.65, 0.95, -160, 0, 'power2.in'), '#f0': rise(0.2, 0.75), '#f1': rise(0.3, 0.85), '.opening-event': open('right', 0.4, 0.9), '.opening-start': open('down', 0.5, 1.1) }, 0.4, { '.opening-box': { opacity: key(0, 0.4, 1, 0) } }),
  elevens: steps(1.1, { '.elevens-side1 .elevens-head': open('right', 0, 0.5), '.elevens-side2 .elevens-head': open('right', 0.1, 0.6), '#f0': rise(0.2, 0.7), '#f1': rise(0.3, 0.8), '#list1': open('down', 0.25, 1), '#list2': open('down', 0.35, 1.1) }, 0.4, { '.elevens-box': { opacity: key(0, 0.4, 1, 0) } }),
  score: { ...steps(0.9, { '.score-bar': open('middle', 0, 0.6), '.score-tab': open('up', 0.5, 0.9) }, 0.4, { '.score-tab': shut('up', 0, 0.15), '.score-bar': shut('middle', 0.1, 0.4) }), machine },
  four: steps(0.9, { '.four-digit': { ...open('down', 0, 0.35), y: key(0, 0.35, -90, 0) }, '.four-top': open('right', 0.25, 0.7), '#f1': rise(0.35, 0.8), '.four-low': open('right', 0.4, 0.9) }, 0.35, { '.four-low': shut('right', 0, 0.2), '.four-top': shut('right', 0.03, 0.25), '.four-digit': shut('down', 0.12, 0.35) }),
  wicket: steps(1.1, { '.wicket-ground': open('up', 0, 0.35), '.wicket-stump1': { rotation: key(0.45, 0.8, 0, -9), x: key(0.45, 0.8, 0, -46) }, '.wicket-stump3': { rotation: key(0.45, 0.85, 0, 12), x: key(0.45, 0.85, 0, 62) }, '.wicket-bail1': { x: key(0.45, 1, 0, -70), y: key(0.45, 1, 0, -30), rotation: key(0.45, 1, 0, -65) }, '.wicket-bail2': { x: key(0.45, 1.1, 0, 60), y: key(0.45, 1.1, 0, -40), rotation: key(0.45, 1.1, 0, 80) }, '.wicket-top': open('right', 0.35, 0.75), '.wicket-low': open('right', 0.45, 0.95), '#f1': rise(0.5, 1) }, 0.4, { '.wicket-low': shut('right', 0, 0.25), '.wicket-top': shut('right', 0.03, 0.25), '.wicket-ground': shut('up', 0.18, 0.4) }),
  player: steps(0.9, { '.player-hold': open('right', 0, 0.4), '#number': fall(0.2, 0.65), '.player-top': open('right', 0.2, 0.65), '.player-low': open('right', 0.35, 0.8), '#f1': rise(0.3, 0.8), '#f2': rise(0.45, 0.9) }, 0.4, { '.player-low': shut('right', 0, 0.22), '.player-top': shut('right', 0.05, 0.28), '.player-hold': shut('right', 0.2, 0.4) }),
  message: steps(0.8, { '.message-top': open('middle', 0, 0.5), '#f0': rise(0.15, 0.65), '.message-low': open('down', 0.4, 0.8) }, 0.35, { '.message-low': shut('down', 0, 0.15), '.message-top': shut('middle', 0.08, 0.35) }),
  innings: steps(1.05, { '.innings-head': open('right', 0, 0.5), '#f0': rise(0.15, 0.65), '#score': fall(0.35, 0.85), '#bats': open('down', 0.25, 0.95), '#bowls': open('down', 0.35, 1.05) }, 0.4, { '#bats': shut('down', 0, 0.28), '#bowls': shut('down', 0, 0.28), '.innings-head': shut('right', 0.15, 0.4) }),
  overs: steps(1.05, { '.overs-head': open('right', 0, 0.5), '#f1': rise(0.15, 0.65), '#total': fall(0.35, 0.85), '.overs-chart': open('up', 0.25, 1.05) }, 0.4, { '.overs-chart': shut('down', 0, 0.28), '.overs-head': shut('right', 0.15, 0.4) }),
  result: steps(1.05, { '.result-rows': open('right', 0, 0.6), '.result-head': open('up', 0.35, 0.75), '#f0': rise(0.45, 0.85), '.result-foot': open('down', 0.45, 1), '#f2': rise(0.55, 1.05) }, 0.4, { '.result-foot': shut('down', 0, 0.22), '.result-head': shut('up', 0, 0.2), '.result-rows': shut('right', 0.12, 0.4) }),
  table: steps(1.05, { '.league-head': open('right', 0, 0.5), '#f0': rise(0.2, 0.7), '.league-list': open('down', 0.15, 1) }, 0.4, { '.league-list': shut('down', 0, 0.35), '.league-head': shut('right', 0.15, 0.4) }),
  names: steps(0.95, { '.names-top1': open('right', 0, 0.5), '.names-low1': open('right', 0.15, 0.65), '.names-top2': open('left', 0.1, 0.6), '.names-low2': open('left', 0.25, 0.75), '#f0': rise(0.15, 0.65), '#f1': rise(0.3, 0.8), '#f2': rise(0.25, 0.75), '#f3': rise(0.4, 0.95) }, 0.4, { '.names-low1': shut('right', 0, 0.25), '.names-top1': shut('right', 0.1, 0.4), '.names-low2': shut('left', 0, 0.25), '.names-top2': shut('left', 0.1, 0.4) }),
};
