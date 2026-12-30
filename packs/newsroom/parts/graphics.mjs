// The ten graphics of the News Desk set: words, fields and movement. The page, the styles and the
// code of each are in the files with its name.

/** The set's look. A new look is these values, the same in every graphic. */
export const LOOK = {
  accent: '#0b4a63', alert: '#e2371f', panel: '#ffffff', text: '#11181c', dim: '#46525a',
  heading: { family: 'Source Serif 4', file: 'source-serif-4', weights: '400 700', fallback: 'Georgia, serif' },
  numeric: { family: 'IBM Plex Sans', file: 'ibm-plex-sans', weights: '100 700', fallback: 'Arial, sans-serif' },
};

const text = (title, value) => ({ title, ftype: 'textfield', value });
const lines = (title, rows) => ({ title, ftype: 'textarea', value: rows.join('\n') });
const logo = (title) => ({ title, ftype: 'filelist', value: '', assetfolder: './images/', extension: '' });
const pick = (title, value, items) => ({ title, ftype: 'dropdown', value, items: items.map(([value, text]) => ({ text, value })) });
const clock = (title, value) => [
  { title, ftype: 'number', value },
  pick('How the clock is written', 'colon', [['colon', '21:40'], ['point', '21.40'], ['12', '9:40 pm']]),
];

const move = (from, to, a, b, ease) => [{ time: from, value: a }, { time: to, value: b, ...(ease && { ease }) }];
const OPEN = 'inset(0% 0% 0% 0%)';
const SHUT = { left: 'inset(0% 100% 0% 0%)', right: 'inset(0% 0% 0% 100%)', up: 'inset(0% 0% 100% 0%)', down: 'inset(100% 0% 0% 0%)' };
/** Grows out of a side of the picture, or goes back into it. */
const out = (side, from, to) => ({ clipPath: move(from, to, SHUT[side], OPEN) });
const back = (side, from, to) => ({ clipPath: move(from, to, OPEN, SHUT[side]) });
const settle = (axis, from, to, by) => ({ [axis]: move(from, to, by, 0), opacity: move(from, from + 0.2, 0, 1) });

export const graphics = [
  {
    slug: 'opening', name: 'Opening', type: 'starting-soon', layer: 20, description: 'Full screen: the name of the programme, for the start and the end',
    fields: [text('Programme', 'The Evening Desk'), text('Line below', 'Monday 28 December'), text('Small line', 'With Ines Halvorsen and Marek Dunmore'), logo('Logo')],
    enter: { duration: 1.3, layers: { '.desk-bar': out('left', 0, 0.75), '.desk-rule': out('left', 0.18, 0.95), '.opening-box': { clipPath: move(0, 0.8, 'inset(0% 100% 0% 0%)', OPEN) }, '#f0': settle('x', 0.4, 1.15, -140), '#f1': settle('y', 0.62, 1.15, 40), '#f2': settle('y', 0.74, 1.3, 40), '.desk-logo': { yPercent: move(0.6, 1.15, -102, 0) } } },
    leave: { duration: 0.55, layers: { '.opening-box': back('left', 0.05, 0.55), '#f0': { opacity: move(0, 0.2, 1, 0) }, '.desk-logo': { yPercent: move(0, 0.28, 0, -102) } } },
  },
  {
    slug: 'stories', name: 'Top stories', type: 'info-card', layer: 20, description: 'Up to eight stories beside the picture',
    fields: [text('Heading', 'Tonight'), lines('Stories, one on each line', ['Outer island ferries sail again', 'A vote on the night train', 'Why the old lighthouse is moving further inland', 'Eleven goals in the harbour derby'])],
    enter: { duration: 1, layers: { '.desk-bar': out('right', 0, 0.45), '#f0': settle('x', 0.15, 0.6, 60), '.desk-rule': out('right', 0.04, 0.42), '.desk-sheet': out('up', 0.25, 0.95), '#stories-rows': settle('y', 0.3, 1, -36) } },
    leave: { duration: 0.42, layers: { '.desk-sheet': back('up', 0, 0.26), '.desk-rule': back('right', 0.22, 0.4), '.desk-bar': back('right', 0.16, 0.42) } },
  },
  {
    slug: 'headline', name: 'Headline', type: 'lower-third', layer: 20, description: 'The story in one or two lines',
    fields: [text('Small line', 'Transport'), text('Headline', 'Ferries to the outer islands sail again after nine days of ice')],
    enter: { duration: 0.95, layers: { '.desk-bar': out('left', 0, 0.42), '#f0': settle('x', 0.14, 0.58, -60), '.desk-rule': out('left', 0.04, 0.4), '.desk-sheet': out('up', 0.24, 0.8), '#f1': settle('y', 0.3, 0.95, -36) } },
    leave: { duration: 0.4, layers: { '.desk-sheet': back('up', 0, 0.24), '.desk-rule': back('left', 0.2, 0.36), '.desk-bar': back('left', 0.16, 0.4) } },
  },
  {
    slug: 'name', name: 'Name', type: 'lower-third', layer: 20, description: 'Name and title of one person',
    fields: [text('Name', 'Ines Halvorsen'), text('Title', 'Transport correspondent')],
    enter: { duration: 0.95, layers: { '.desk-bar': out('left', 0, 0.42), '.desk-rule': out('left', 0.04, 0.4), '.desk-sheet': out('down', 0.24, 0.8), '#f0': settle('y', 0.3, 0.92, 36), '#f1': settle('x', 0.16, 0.62, -60) } },
    leave: { duration: 0.4, layers: { '.desk-sheet': back('down', 0, 0.24), '.desk-rule': back('left', 0.2, 0.36), '.desk-bar': back('left', 0.16, 0.4) } },
  },
  {
    slug: 'breaking', name: 'Breaking news', type: 'lower-third', layer: 20, description: 'A band across the picture, above the ticker',
    fields: [text('Word', 'Breaking'), text('News', 'Storm closes the Ostermere bridge in both directions')],
    enter: { duration: 0.95, layers: { '.breaking-band': out('left', 0, 0.55), '.breaking-rule': out('left', 0.06, 0.62), '#f0': settle('x', 0.2, 0.65, -60), '#f1': settle('x', 0.32, 0.95, -90) } },
    leave: { duration: 0.4, layers: { '.breaking-rule': back('left', 0, 0.3), '.breaking-band': back('left', 0.06, 0.4) } },
  },
  {
    slug: 'place', name: 'Place and time', type: 'bug', layer: 28, description: 'Where the picture comes from, with the time there',
    fields: [text('Word', 'Live'), text('Place', 'Cape Ellery'), ...clock('Clock: hours from your own time, empty for no clock', '-2')],
    enter: { duration: 0.8, layers: { '.desk-bar': out('left', 0, 0.3), '.desk-sheet': out('left', 0.26, 0.75), '#f1': settle('x', 0.32, 0.8, -40) } },
    leave: { duration: 0.35, layers: { '.desk-sheet': back('left', 0, 0.2), '.desk-bar': back('left', 0.18, 0.35) } },
  },
  {
    slug: 'quote', name: 'Quote', type: 'info-card', layer: 20, description: 'What somebody said, beside the picture',
    fields: [text('Small line', 'On the night train'), { ...lines('Quote', ['We asked for one carriage, and the whole town came to wave it off.']) }, text('Name', 'Marek Dunmore'), text('Title', 'Station master, Ostermere')],
    enter: { duration: 1.05, layers: { '.desk-bar': out('right', 0, 0.45), '#f0': settle('x', 0.15, 0.6, 60), '.desk-rule': out('right', 0.04, 0.42), '.desk-sheet': out('up', 0.25, 0.95), '.quote-mark': settle('y', 0.35, 0.85, -30), '#f1': settle('y', 0.4, 0.95, -30), '#f2': settle('y', 0.5, 1, -20), '#f3': settle('y', 0.55, 1.05, -20) } },
    leave: { duration: 0.42, layers: { '.desk-sheet': back('up', 0, 0.26), '.desk-rule': back('right', 0.22, 0.4), '.desk-bar': back('right', 0.16, 0.42) } },
  },
  {
    slug: 'map', name: 'Map', type: 'info-card', layer: 20, description: 'A place on the map, anywhere in the world',
    fields: [text('Small line', 'Our reporter'), text('Place', 'Lisbon'), text('Line below', 'Portugal'), text('Latitude, longitude', '38.72, -9.14'),
      pick('How much of the map', 'country', [['near', 'The area round it'], ['country', 'A country'], ['continent', 'A continent'], ['world', 'The world']]),
      pick('Borders', 'yes', [['yes', 'Shown, disputed ones dotted'], ['no', 'Hidden']]), logo('Your own map picture instead')],
    enter: { duration: 1.1, layers: { '.desk-bar': out('right', 0, 0.45), '#f0': settle('x', 0.15, 0.6, 60), '.desk-rule': out('right', 0.04, 0.42), '.map-field': out('up', 0.22, 0.9), '.desk-sheet': out('up', 0.5, 0.95), '#f1': settle('y', 0.55, 1, -24), '#f2': settle('y', 0.62, 1.05, -20), '.map-pin': { scale: [{ time: 0.62, value: 0 }, { time: 1.1, value: 1, ease: 'back.out(2.2)' }] } } },
    leave: { duration: 0.42, layers: { '.desk-sheet': back('up', 0, 0.14), '.map-field': back('up', 0.04, 0.3), '.desk-rule': back('right', 0.24, 0.4), '.desk-bar': back('right', 0.18, 0.42) } },
  },
  {
    slug: 'ticker', name: 'Ticker', type: 'ticker', layer: 24, description: 'News in one moving line, with the time',
    fields: [text('Word', 'News'), lines('News, one on each line', ['Weather: Frost along the coast until Thursday', 'Culture: The Ostermere film week opens with a silent comedy', 'Sport: Harbour derby ends 6 to 5', 'Roads: The ring road is one lane at Fennel Hill', 'Night buses run every half hour this weekend']),
      ...clock('Clock: hours from your own time, empty for no clock', '0'), { title: 'Speed (%)', ftype: 'number', value: '100' }],
    enter: { duration: 0.9, layers: { '.ticker-box': out('left', 0, 0.6), '#f0': settle('x', 0.18, 0.6, -50) }, dynamics: [{ time: 0, build: 'deskTicker', target: '#ticker-track' }] },
    leave: { duration: 0.4, layers: { '.ticker-box': back('left', 0, 0.4) } },
  },
  {
    slug: 'channel', name: 'Channel', type: 'bug', layer: 30, description: 'The name or logo of the channel, up all the time',
    fields: [text('Channel', 'Ostermere News'), logo('Logo')],
    enter: { duration: 0.6, layers: { '.desk-bar': out('right', 0, 0.45), '#f0': settle('x', 0.12, 0.6, 40) } },
    leave: { duration: 0.35, layers: { '.desk-bar': back('right', 0, 0.35) } },
  },
];
