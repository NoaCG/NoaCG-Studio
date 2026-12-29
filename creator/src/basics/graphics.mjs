// What each graphic of Basics is: its fields with the sample words, and how it comes in and goes out.
// Its page and its styles are the files beside this one, by its id.
const along = (from, to, a, b) => [{ time: from, value: a }, { time: to, value: b }];
const cut = (from, to, a, b) => ({ clipPath: along(from, to, `inset(${a})`, `inset(${b})`) });
// A plate opens from its left or its right edge, and closes to it.
const opens = (from, to) => cut(from, to, '0 100% 0 0', '0 0% 0 0');
const closes = (from, to) => cut(from, to, '0 0% 0 0', '0 100% 0 0');
const opensLeft = (from, to) => cut(from, to, '0 0 0 100%', '0 0 0 0%');
const closesLeft = (from, to) => cut(from, to, '0 0 0 0%', '0 0 0 100%');
/** Words and plates come and go by a share of their own height. */
const moves = (from, to, a, b) => ({ yPercent: along(from, to, a, b) });
const rises = (from, to) => moves(from, to, 110, 0);

const text = (title, value) => ({ ftype: 'textfield', title, value });
const logo = { ftype: 'filelist', title: 'Logo', value: '', assetfolder: './images/', extension: '' };

/** The order of an evening, for the show that the very first start opens. */
export const SHOW = ['Starting soon', 'Title', 'Corner', 'Name', 'Two names', 'Topic', 'List', 'Thank you'];

/** What people look for most stands first. `layer`: what may be on air together has layers of its own. */
export const GRAPHICS = [
  {
    id: 'name', name: 'Name', type: 'lower-third', layer: 20, description: 'Name and title of one person',
    fields: [text('Name', 'Ellen Ashworth'), text('Title', 'Head of Research, Northlake Institute')],
    in: [0.95, { '.name-top': opens(0, 0.55), '.name-low': opens(0.16, 0.7), '#f0': rises(0.2, 0.75), '#f1': rises(0.38, 0.95) }],
    out: [0.4, { '.name-low': closes(0, 0.3), '.name-top': closes(0.08, 0.4) }],
  },
  {
    id: 'names', name: 'Two names', type: 'lower-third', layer: 20, description: 'Two people side by side',
    fields: [text('Name on the left', 'Ellen Ashworth'), text('Title on the left', 'Host'), text('Name on the right', 'Tomas Lindqvist'), text('Title on the right', 'Harbour pilot')],
    in: [1, {
      '.names-top1': opens(0, 0.55), '.names-low1': opens(0.14, 0.68), '.names-top2': opensLeft(0.06, 0.6), '.names-low2': opensLeft(0.2, 0.74),
      '#f0': rises(0.2, 0.75), '#f1': rises(0.34, 0.9), '#f2': rises(0.26, 0.82), '#f3': rises(0.42, 1),
    }],
    out: [0.4, { '.names-low1': closes(0, 0.3), '.names-top1': closes(0.08, 0.4), '.names-low2': closesLeft(0, 0.3), '.names-top2': closesLeft(0.08, 0.4) }],
  },
  {
    id: 'topic', name: 'Topic', type: 'lower-third', layer: 20, description: 'What is being talked about',
    fields: [text('Small line', 'Next'), text('Topic', 'Why the harbour is moving south')],
    in: [1, { '.topic-top': opens(0, 0.65), '.topic-low': cut(0.3, 0.75, '100% 0 0 0', '0% 0 0 0'), '#f1': rises(0.22, 0.85), '#f0': rises(0.4, 1) }],
    out: [0.42, { '.topic-low': cut(0, 0.22, '0% 0 0 0', '100% 0 0 0'), '.topic-top': closes(0.08, 0.42) }],
  },
  {
    id: 'list', name: 'List', type: 'infographic', layer: 18, description: 'A heading and up to eight lines, beside the picture',
    fields: [text('Heading', 'Tonight'), { ftype: 'textarea', title: 'Lines', value: '19.00 | Doors and coffee\n19.30 | Ellen on the new harbour\n20.15 | Questions from the room\n21.00 | Music by The Low Tide' }],
    in: [1, { '.list-top': opens(0, 0.55), '.list-low': cut(0.18, 0.9, '0 0 100% 0', '0 0 0% 0'), '#f0': rises(0.2, 0.75) }],
    out: [0.42, { '.list-low': cut(0, 0.32, '0 0 0% 0', '0 0 100% 0'), '.list-top': closes(0.14, 0.42) }],
  },
  {
    id: 'corner', name: 'Corner', type: 'bug', layer: 30, description: 'Small mark in the corner, up for the whole show',
    fields: [text('Word', 'Live'), text('Text', 'The Harbour Hour'), logo],
    in: [0.7, { '.corner-top': opensLeft(0, 0.4), '.corner-low': opensLeft(0.15, 0.7) }],
    out: [0.35, { '.corner-low': closesLeft(0, 0.28), '.corner-top': closesLeft(0.12, 0.35) }],
  },
  {
    id: 'title', name: 'Title', type: 'infographic', layer: 22, description: 'Name of the show, large over the picture',
    fields: [text('Title', 'The Harbour Hour'), text('Line below', 'Live from the old customs house'), logo],
    in: [1.2, { '.title-top': opens(0, 0.75), '.title-low': opens(0.22, 0.9), '#f0': rises(0.25, 0.95), '#f1': rises(0.5, 1.2), '.title-logo': cut(0.45, 0.95, '100% 0 0 0', '0% 0 0 0') }],
    out: [0.5, { '.title-logo': cut(0, 0.22, '0% 0 0 0', '100% 0 0 0'), '.title-low': closes(0, 0.36), '.title-top': closes(0.1, 0.5) }],
  },
  {
    // Its countdown is NoaCG's own: clock.js, with the buttons in clock.json.
    id: 'start', name: 'Starting soon', type: 'starting-soon', layer: 5, description: 'Full screen before the show, with a countdown', root: 'starting-soon', clock: [0.88, 0],
    fields: [text('Small line', 'Starting soon'), text('Title', 'The Harbour Hour'), { ftype: 'number', title: 'Countdown (minutes)', value: '5' }, logo],
    in: [1.3, { '.starting-soon-box': opens(0, 0.7), '#f0': rises(0.4, 1), '#f1': rises(0.5, 1.2), '.starting-soon-low': moves(0.35, 1.05, 105, 0), '.starting-soon-logo': moves(0.7, 1.3, -105, 0) }],
    out: [0.6, { '.starting-soon-low': moves(0, 0.35, 0, 105), '.starting-soon-logo': moves(0, 0.3, 0, -105), '#f0': moves(0, 0.3, 0, 110), '#f1': moves(0, 0.34, 0, 110), '.starting-soon-box': closesLeft(0.2, 0.6) }],
  },
  {
    id: 'end', name: 'Thank you', type: 'starting-soon', layer: 5, description: 'Full screen after the show',
    fields: [text('Title', 'Thank you for watching'), text('Line below', 'Next time: Thursday at 19.00'), logo],
    in: [1.2, { '.end-box': opens(0, 0.7), '#f0': rises(0.4, 1.1), '.end-low': moves(0.35, 1.05, 105, 0), '#f1': rises(0.6, 1.2), '.end-logo': moves(0.6, 1.2, -105, 0) }],
    out: [0.6, { '.end-low': moves(0, 0.35, 0, 105), '.end-logo': moves(0, 0.3, 0, -105), '#f0': moves(0, 0.34, 0, 110), '.end-box': closesLeft(0.2, 0.6) }],
  },
];
