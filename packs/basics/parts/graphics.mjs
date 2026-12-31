// The graphics that every show needs, in the look of Basics. Fields, movement and buttons;
// the page and the styles of each are the files beside this one, by its id.
const along = (from, to, a, b) => [{ time: from, value: a }, { time: to, value: b }];
const cut = (from, to, a, b) => ({ clipPath: along(from, to, `inset(${a})`, `inset(${b})`) });
const opens = (from, to) => cut(from, to, '0 100% 0 0', '0 0% 0 0');
const closes = (from, to) => cut(from, to, '0 0% 0 0', '0 100% 0 0');
const opensLeft = (from, to) => cut(from, to, '0 0 0 100%', '0 0 0 0%');
const closesLeft = (from, to) => cut(from, to, '0 0 0 0%', '0 0 0 100%');
const drops = (from, to) => cut(from, to, '0 0 100% 0', '0 0 0% 0');
const lifts = (from, to) => cut(from, to, '0 0 0% 0', '0 0 100% 0');
const moves = (from, to, a, b) => ({ yPercent: along(from, to, a, b) });
const rises = (from, to) => moves(from, to, 110, 0);

const text = (title, value) => ({ ftype: 'textfield', title, value });
const lines = (title, value) => ({ ftype: 'textarea', title, value });
const number = (title, value) => ({ ftype: 'number', title, value });
const pick = (title, value, ...items) => ({ ftype: 'dropdown', title, value, items: items.map((one) => ({ text: one, value: one })) });
// What stands behind the words, the same three on every graphic that lies over the picture.
const behind = pick('Behind the words', 'A box', 'A box', 'A soft shadow', 'Nothing');
const logo = { ftype: 'filelist', title: 'Logo', value: '', assetfolder: './images/', extension: '' };

const press = (name, ...calls) => ({ name, duration: 0.1, ease: 'none', calls: calls.map((call) => ({ time: 0, call })), layers: {} });
const operator = (from, to, event) => ({ from, to, trigger: 'operator', event });
const always = (id, name, event, call) => ({ id, initial: id, states: [{ id, name, timeline: press(name, ...(call ? [call] : [])) }], transitions: [operator(id, id, event)] });
const MAIN = { id: 'main', initial: 'off', defaultPath: ['enter', 'out'], states: [{ id: 'off', name: 'Off' }, { id: 'enter', name: 'Enter' }, { id: 'out', name: 'Out' }], transitions: [] };
const ordered = (controls) => controls.map((one, i) => ({ ...one, order: i + 1 }));
const dim = (clock, name, call, from, to) => ({ name, duration: 0.25, ease: 'power2.out', calls: [{ time: 0, call }], layers: { [clock]: { opacity: along(0, 0.25, from, to) } } });
/** A countdown's buttons. */
const CLOCK = (clock, minutes) => ({
  groups: [MAIN,
    { id: 'clock', initial: 'running', states: [{ id: 'running', name: 'Running', timeline: dim(clock, 'Resume', 'resumeClock', 0.55, 1) }, { id: 'paused', name: 'Paused', timeline: dim(clock, 'Pause', 'pauseClock', 1, 0.55) }], transitions: [operator('running', 'paused', 'pause'), operator('paused', 'running', 'resume')] },
    always('addTime', '+1 min', 'addMinute', 'addClockMinute'), always('removeTime', '\u22121 min', 'removeMinute', 'removeClockMinute')],
  controls: ordered([
    { event: 'pause', label: 'Pause clock', section: 'Clock' }, { event: 'resume', label: 'Resume clock', section: 'Clock' },
    { event: 'removeMinute', label: '\u22121 min', section: 'Clock', adjust: { [minutes]: -1 }, min: { [minutes]: 1 } }, { event: 'addMinute', label: '+1 min', section: 'Clock', adjust: { [minutes]: 1 } }]),
});

export const GRAPHICS = [
  {
    id: 'countdown', name: 'Countdown', type: 'countdown', layer: 54, description: 'Counts down to zero, or to a time of day',
    fields: [text('Words', 'We start in'), number('Minutes', '5'), text('Or until a time, such as 19:30', ''), text('Words at zero', ''), pick('Place', 'Top right', 'Top left', 'Top right', 'Middle'), behind],
    place: 'f4', runtime: 'countdown',
    in: [0.9, { '.countdown-top': opens(0, 0.5), '.countdown-low': drops(0.18, 0.7), '#f0': rises(0.18, 0.7) }, { time: 0.6, call: 'startClock' }],
    out: [0.4, { '.countdown-low': lifts(0, 0.26), '.countdown-top': closes(0.1, 0.4) }, { time: 0, call: 'stopClock' }],
    machine: CLOCK('.countdown-clock', 'f1'),
  },
  {
    id: 'timer', name: 'Timer', type: 'countdown', layer: 56, description: 'Counts up from zero',
    fields: [text('Words', 'Time'), text('Clock', '0:00'), pick('Place', 'Top right', 'Top left', 'Top right', 'Middle'), behind],
    place: 'f2', runtime: 'timer',
    in: [0.9, { '.timer-top': opens(0, 0.5), '.timer-low': drops(0.18, 0.7), '#f0': rises(0.18, 0.7) }],
    out: [0.4, { '.timer-low': lifts(0, 0.26), '.timer-top': closes(0.1, 0.4) }],
    machine: {
      groups: [MAIN, {
        id: 'clock', initial: 'armed',
        states: [{ id: 'armed', name: 'At zero', timeline: press('Reset', 'resetMatchClock') }, { id: 'running', name: 'Running', timeline: press('Start', 'startMatchClock') }, { id: 'stopped', name: 'Stopped', timeline: press('Stop', 'stopMatchClock') }],
        transitions: [operator('armed', 'running', 'clockStart'), operator('stopped', 'running', 'clockStart'), operator('running', 'stopped', 'clockStop'), operator('running', 'armed', 'clockReset'), operator('stopped', 'armed', 'clockReset')],
      }],
      controls: ordered([{ event: 'clockStart', label: 'Start', section: 'Clock' }, { event: 'clockStop', label: 'Stop', section: 'Clock' }, { event: 'clockReset', label: 'Reset', section: 'Clock', destructive: true }]),
    },
  },
  {
    id: 'name', name: 'Name', type: 'lower-third', layer: 50, description: 'Name and title of one person, left or right',
    fields: [lines('Name', 'Ellen Ashworth'), lines('Title', 'Head of Research, Northlake Institute'), pick('Side', 'Left', 'Left', 'Right'), behind],
    place: 'f2',
    in: [0.95, { '.name-top': opens(0, 0.55), '.name-low': opens(0.16, 0.7), '#f0': rises(0.2, 0.75), '#f1': rises(0.38, 0.95) }],
    out: [0.4, { '.name-low': closes(0, 0.3), '.name-top': closes(0.08, 0.4) }],
  },
  {
    id: 'text', name: 'Text', type: 'info-card', layer: 42, tall: true, description: 'A box that grows with its words',
    fields: [text('Heading', 'Good to know'), lines('Text', 'The bridge is closed until six o\u2019clock.\nUse the north entrance.'), pick('Place', 'Left', 'Left', 'Middle', 'Right'), behind],
    place: 'f2',
    in: [1, { '.text-top': opens(0, 0.55), '.text-low': drops(0.18, 0.85), '#f0': rises(0.2, 0.75) }],
    out: [0.42, { '.text-low': lifts(0, 0.32), '.text-top': closes(0.14, 0.42) }],
  },
  {
    id: 'ticker', name: 'Ticker', type: 'ticker', layer: 40, description: 'Lines that run along the bottom',
    fields: [text('Word in front', 'News'), lines('Lines', 'Harbour bridge opens again on Thursday\nSport: Northlake win 3-1 at home\nRain from the west tonight, 8 degrees'), number('Speed (%)', '100'), behind],
    in: [0.8, { '.ticker-low': cut(0, 0.5, '100% 0 0 0', '0% 0 0 0'), '.ticker-top': opens(0.15, 0.6), '#f0': rises(0.3, 0.8) }], dynamics: [{ build: 'basicsTicker', target: '#ticker-track', time: 0 }],
    out: [0.4, { '.ticker-top': closes(0, 0.28), '.ticker-low': cut(0.08, 0.4, '0% 0 0 0', '100% 0 0 0') }],
  },
  {
    id: 'credits', name: 'End credits', type: 'end-credits', layer: 74, description: 'Names that roll up the picture, any number of them',
    fields: [lines('Credits. Role: name, name', '# The Harbour Hour\nHost: Ellen Ashworth\nGuests: Tomas Lindqvist, Mira Okafor\n\nDirector: Jonas Berg\nCamera: Lena Fors, Petri Salo, Kim Park\nSound: Alva Nystrom\nGraphics: Noor Haddad\n\nThank you to everyone at the old customs house'), lines('Last words, stay up', 'See you next Thursday'), logo, number('Speed (%)', '100'), pick('Behind the names', 'Colour', 'Colour', 'See-through colour', 'A soft shadow', 'Nothing')],
    place: 'f4', runtime: 'credits',
    in: [0.6, { '.credits-back': { opacity: along(0, 0.5, 0, 1) } }], dynamics: [{ build: 'creditsRoll', target: '#credits-track', time: 0.4 }],
    out: [0.5, { '.credits-box': { opacity: along(0, 0.25, 1, 0) }, '.credits-back': { opacity: along(0.1, 0.5, 1, 0) } }],
  },
  {
    id: 'score', name: 'Score', type: 'scoreboard', layer: 58, description: 'Two names and two numbers',
    fields: [text('Name 1', 'Northlake'), number('Points 1', '0'), text('Name 2', 'Harbour City'), number('Points 2', '0'), pick('Place', 'Top left', 'Top left', 'Top middle', 'Top right'), behind],
    place: 'f4',
    in: [0.8, { '.score-numbers': drops(0, 0.4), '.score-one': opensLeft(0.2, 0.7), '.score-two': opens(0.2, 0.7) }],
    out: [0.4, { '.score-one': closesLeft(0, 0.26), '.score-two': closes(0, 0.26), '.score-numbers': lifts(0.16, 0.4) }],
    machine: {
      groups: [MAIN, always('plus1', '+1 for 1', 'plus1'), always('minus1', '\u22121 for 1', 'minus1'), always('plus2', '+1 for 2', 'plus2'), always('minus2', '\u22121 for 2', 'minus2'), always('zero', 'Both to 0', 'zero')],
      controls: ordered([
        { event: 'plus1', label: '+1 {f0|1}', section: 'Score', adjust: { f1: 1 } }, { event: 'minus1', label: '\u22121 {f0|1}', section: 'Score', adjust: { f1: -1 }, min: { f1: 0 } },
        { event: 'plus2', label: '+1 {f2|2}', section: 'Score', adjust: { f3: 1 } }, { event: 'minus2', label: '\u22121 {f2|2}', section: 'Score', adjust: { f3: -1 }, min: { f3: 0 } },
        { event: 'zero', label: 'Both to 0', section: 'Score', set: { f1: '0', f3: '0' }, destructive: true }]),
    },
  },
  {
    id: 'names', name: 'Two names', type: 'lower-third', layer: 48, description: 'Two people side by side',
    fields: [text('Name on the left', 'Ellen Ashworth'), text('Title on the left', 'Host'), text('Name on the right', 'Tomas Lindqvist'), text('Title on the right', 'Harbour pilot'), behind],
    in: [1, {
      '.names-top1': opens(0, 0.55), '.names-low1': opens(0.14, 0.68), '.names-top2': opensLeft(0.06, 0.6), '.names-low2': opensLeft(0.2, 0.74),
      '#f0': rises(0.2, 0.75), '#f1': rises(0.34, 0.9), '#f2': rises(0.26, 0.82), '#f3': rises(0.42, 1),
    }],
    out: [0.4, { '.names-low1': closes(0, 0.3), '.names-top1': closes(0.08, 0.4), '.names-low2': closesLeft(0, 0.3), '.names-top2': closesLeft(0.08, 0.4) }],
  },
  {
    id: 'topic', name: 'Topic', type: 'lower-third', layer: 46, description: 'What is being talked about',
    fields: [text('Small line', 'Next'), text('Topic', 'Why the harbour is moving south'), behind],
    in: [1, { '.topic-top': opens(0, 0.65), '.topic-low': cut(0.3, 0.75, '100% 0 0 0', '0% 0 0 0'), '#f1': rises(0.22, 0.85), '#f0': rises(0.4, 1) }],
    out: [0.42, { '.topic-low': cut(0, 0.22, '0% 0 0 0', '100% 0 0 0'), '.topic-top': closes(0.08, 0.42) }],
  },
  {
    id: 'list', name: 'List', type: 'infographic', layer: 44, tall: true, description: 'A heading and up to eight lines, beside the picture',
    fields: [text('Heading', 'Tonight'), { ftype: 'textarea', title: 'Lines', value: '19.00 | Doors and coffee\n19.30 | Ellen on the new harbour\n20.15 | Questions from the room\n21.00 | Music by The Low Tide' }, behind],
    in: [1, { '.list-top': opens(0, 0.55), '.list-low': cut(0.18, 0.9, '0 0 100% 0', '0 0 0% 0'), '#f0': rises(0.2, 0.75) }],
    out: [0.42, { '.list-low': cut(0, 0.32, '0 0 0% 0', '0 0 100% 0'), '.list-top': closes(0.14, 0.42) }],
  },
  {
    id: 'corner', name: 'Corner logo', type: 'bug', layer: 60, description: 'Small mark in the corner, up for the whole show',
    fields: [text('Word', 'Live'), text('Text', 'The Harbour Hour'), logo, behind],
    in: [0.7, { '.corner-top': opensLeft(0, 0.4), '.corner-low': opensLeft(0.15, 0.7) }],
    out: [0.35, { '.corner-low': closesLeft(0, 0.28), '.corner-top': closesLeft(0.12, 0.35) }],
  },
  {
    id: 'title', name: 'Title', type: 'infographic', layer: 52, tall: true, description: 'Name of the show, large over the picture',
    fields: [text('Title', 'The Harbour Hour'), text('Line below', 'Live from the old customs house'), logo, behind],
    in: [1.2, { '.title-top': opens(0, 0.75), '.title-low': opens(0.22, 0.9), '#f0': rises(0.25, 0.95), '#f1': rises(0.5, 1.2), '.title-logo': cut(0.45, 0.95, '100% 0 0 0', '0% 0 0 0') }],
    out: [0.5, { '.title-logo': cut(0, 0.22, '0% 0 0 0', '100% 0 0 0'), '.title-low': closes(0, 0.36), '.title-top': closes(0.1, 0.5) }],
  },
  {
    id: 'start', name: 'Starting soon', type: 'starting-soon', layer: 72, tall: true, description: 'Full screen before the show, with a countdown', root: 'starting-soon', runtime: 'countdown',
    fields: [text('Small line', 'Starting soon'), text('Title', 'The Harbour Hour'), { ftype: 'number', title: 'Countdown (minutes)', value: '5' }, logo],
    in: [1.3, { '.starting-soon-box': opens(0, 0.7), '#f0': rises(0.4, 1), '#f1': rises(0.5, 1.2), '.starting-soon-low': moves(0.35, 1.05, 105, 0), '.starting-soon-logo': moves(0.7, 1.3, -105, 0) }, { time: 0.88, call: 'startClock' }],
    out: [0.6, { '.starting-soon-low': moves(0, 0.35, 0, 105), '.starting-soon-logo': moves(0, 0.3, 0, -105), '#f0': moves(0, 0.3, 0, 110), '#f1': moves(0, 0.34, 0, 110), '.starting-soon-box': closesLeft(0.2, 0.6) }, { time: 0, call: 'stopClock' }],
    machine: CLOCK('.starting-soon-clock', 'f2'),
  },
  {
    id: 'end', name: 'Thank you', type: 'starting-soon', layer: 70, tall: true, description: 'Full screen after the show',
    fields: [text('Title', 'Thank you for watching'), text('Line below', 'Next time: Thursday at 19.00'), logo],
    in: [1.2, { '.end-box': opens(0, 0.7), '#f0': rises(0.4, 1.1), '.end-low': moves(0.35, 1.05, 105, 0), '#f1': rises(0.6, 1.2), '.end-logo': moves(0.6, 1.2, -105, 0) }],
    out: [0.6, { '.end-low': moves(0, 0.35, 0, 105), '.end-logo': moves(0, 0.3, 0, -105), '#f0': moves(0, 0.34, 0, 110), '.end-box': closesLeft(0.2, 0.6) }],
  },
];
