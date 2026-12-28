// The set's graphics: fields, layers and movement. A field is [key, title, kind, sample]. The key is
// what the graphic's own page and code call it. The title is also the name of the row that fills it in
// the sheet's NoaCG tab, so two graphics with the same title show the same value. A list's title names
// its columns, which makes it a table in NoaCG.
const election = ['election', 'Election', 'textfield', 'Alderby council election'];
const counted = ['counted', 'Counted (%)', 'number', '64.3'];
const countedWords = ['countedWords', 'Counted words', 'textfield', 'of the votes counted'];
const mark = ['mark', 'Decimal mark', 'mark', '.'];
// Votes that are 26.2, 21.6, 17.4, 14.4, 10.2, 6.0 and 4.2 percent of 18,446, and seats that make 51.
const parties = ['parties', 'Parties: party | short name | colour | votes, or a share with % | seats | % last time | seats last time', 'textarea',
  'Old Quarter | OLD | Red | 1888 | 5 | 15.8 | 8\nOpen Gate | OPN | Violet | 3211 | 9 | 13.9 | 7\nThe Lanterns | LAN | Yellow | 2654 | 7 | 12.2 | 6\nFair Wind | FWD | Sky | 1115 | 3 | 0 | 0\nIndependents | IND | Grey | 769 | 2 | 10.6 | 5\nTown and Field | TAF | Green | 3977 | 11 | 23.4 | 12\nHarbour List | HAR | Blue | 4832 | 14 | 24.1 | 13'];
const seats = ['seats', 'Seats in all', 'number', '51'];
const since = ['since', 'Change words', 'textfield', 'Change from the last election'];

const move = (from, to, a, b) => [{ time: from, value: a }, { time: to, value: b }];
const wipe = (a, b) => ({ clipPath: move(a, b, 'inset(0 100% 0 0)', 'inset(0 0% 0 0)') });
const unwipe = (a, b) => ({ clipPath: move(a, b, 'inset(0 0% 0 0)', 'inset(0 100% 0 0)') });
const lift = (a, b) => ({ clipPath: move(a, b, 'inset(100% 0 0 0)', 'inset(0% 0 0 0)') });
const lower = (a, b) => ({ clipPath: move(a, b, 'inset(0% 0 0 0)', 'inset(100% 0 0 0)') });
const rise = (a, b) => ({ yPercent: move(a, b, 110, 0) });
const grow = (a, b) => ({ scale: move(a, b, 0, 1) });
const shrink = (a, b) => ({ scale: move(a, b, 1, 0) });
const full = (chart) => ({
  in: [1.1, { '.@-main': wipe(0, 0.5), '.@-side': wipe(0, 0.4), '#{heading}': rise(0.2, 0.7), '.@-count': { opacity: move(0.3, 0.7, 0, 1), y: move(0.3, 0.8, 60, 0) }, '.@-chart': chart(0.3, 1.1) }],
  out: [0.42, { '.@-chart': { opacity: move(0, 0.14, 1, 0) }, '.@-main': unwipe(0.04, 0.36), '.@-side': unwipe(0.12, 0.42) }],
});

export const graphics = [
  {
    slug: 'countdown', name: 'Countdown', type: 'starting-soon', layer: 40, clock: true, description: 'Full screen until the polls close, with a clock',
    fields: [['title', 'Countdown title', 'textfield', 'The polls close in'], ['line', 'Countdown line below', 'textfield', 'First results soon after 20:00'],
      ['until', 'Count to this time of day, or leave empty', 'textfield', ''], ['minutes', 'Minutes, when there is no time', 'number', '15'], ['logo', 'Logo', 'filelist', '']],
    in: [1.1, { '.@-ground': wipe(0, 0.6), '#{title}': rise(0.35, 0.9), '#{line}': rise(0.5, 1.05), '.@-face': { scale: move(0.25, 1.1, 0.7, 1), opacity: move(0.25, 0.7, 0, 1) }, '.@-logo': { yPercent: move(0.5, 0.95, -105, 0) } }],
    out: [0.42, { '.@-face': { opacity: move(0, 0.2, 1, 0) }, '.@-ground': unwipe(0.05, 0.42) }],
  },
  {
    slug: 'results', name: 'Results', type: 'infographic', layer: 40, full: true, description: 'Each party with its share of the votes and the change from last time',
    fields: [election, ['heading', 'Results heading', 'textfield', 'Share of votes, %'], since, counted, countedWords, parties, mark], since: true, ...full(lift),
  },
  {
    slug: 'gains', name: 'Gains and losses', type: 'infographic', layer: 40, full: true, description: 'How far each party went up or down from last time, in percentage points',
    fields: [election, ['heading', 'Gains heading', 'textfield', 'Gains and losses'], ['since', 'Gains words', 'textfield', 'Percentage points from the last election'], counted, countedWords, parties, mark], since: true, ...full(lift),
  },
  {
    slug: 'seats', name: 'Seats', type: 'infographic', layer: 40, full: true, description: 'Every seat in the hall in the colour of its party, and how many make a majority',
    fields: [election, ['heading', 'Seats heading', 'textfield', 'Seats'], since, counted, countedWords, parties, seats, ['majority', 'Majority words', 'textfield', 'for a majority'], mark], since: true,
    main: '\n    <div class="@-middle"><div class="@-num @-need"></div><div class="@-mask"><span id="{majority}" class="@-need-words" data-rows="2" data-high="96" data-wide>{majority}</span></div></div>',
    ...full(wipe),
  },
  {
    slug: 'majority', name: 'Parties together', type: 'infographic', layer: 40, full: true, description: 'The seats of the parties that you name, and whether they make a majority',
    fields: [election, ['heading', 'Together heading', 'textfield', 'Seats together'], ['together', 'Parties together (short names, with commas)', 'textfield', 'HAR, OPN, FWD'], counted, countedWords, parties, seats, ['majorityWords', 'Majority words', 'textfield', 'for a majority'],
      ['enough', 'Words when it is a majority', 'textfield', 'A majority'], ['short', 'Words when it is not (the number follows)', 'textfield', 'Seats missing'], mark],
    main: `
    <div class="@-goal-words"><span class="@-num @-goal-number"></span> <span class="@-goal-text"></span></div>
    <div class="@-verdict"><div class="@-plate @-on"><div class="@-mask"><span id="{enough}" class="@-verdict-line" data-rows="2" data-high="150">{enough}</span></div></div></div>
    <div class="@-verdict"><div class="@-plate @-on"><div class="@-short"><div class="@-mask"><span id="{short}" class="@-verdict-line" data-rows="2" data-high="150">{short}</span></div><span class="@-num @-missing"></span></div></div></div>
    <div id="{majorityWords}" class="noacg-data-source">{majorityWords}</div>`,
    ...full(wipe),
  },
  {
    slug: 'strip', name: 'Results strip', type: 'infographic', layer: 10, description: 'All shares in one line at the bottom, up for the whole evening',
    fields: [['heading', 'Strip heading', 'textfield', 'Counted'], counted, parties, mark],
    in: [0.9, { '.@-lead': wipe(0, 0.4), '.@-band': wipe(0.15, 0.9) }],
    out: [0.4, { '.@-band': unwipe(0, 0.34), '.@-lead': unwipe(0.16, 0.4) }],
  },
  {
    slug: 'count', name: 'Count', type: 'infographic', layer: 30, description: 'Small mark in the corner: how much is counted, and whether it is final',
    fields: [counted, ['words', 'Corner words', 'textfield', 'counted'], ['status', 'Status', 'textfield', 'Preliminary'], mark],
    in: [0.75, { '.@-left': wipe(0, 0.45), '.@-right': wipe(0.36, 0.75) }],
    out: [0.35, { '.@-right': unwipe(0, 0.16), '.@-left': unwipe(0.14, 0.35) }],
  },
  {
    slug: 'district', name: 'District', type: 'infographic', layer: 18, description: 'The candidates of one district beside the picture, with a cross in a ring for who is elected',
    fields: [['place', 'District', 'textfield', 'Harbour ward'], ['counted', 'District counted (%)', 'number', '100'], ['words', 'District words', 'textfield', 'counted'],
      ['candidates', 'Candidates: name | party | colour | votes, or a share with % | elected (yes)', 'textarea', 'Ida Falkner | HAR | Blue | 1204 | yes\nOskar Brandt | TAF | Green | 987 | yes\nMira Solheim | OPN | Violet | 986 |\nJonas Weir | OLD | Red | 431 |'],
      ['all', 'All votes in the district, when not everyone is listed', 'number', ''], mark],
    in: [1, { '.@-head': wipe(0, 0.45), '#{place}': rise(0.15, 0.6), '.@-body': { clipPath: move(0.2, 0.95, 'inset(0 0 100% 0)', 'inset(0 0 0% 0)') } }],
    out: [0.4, { '.@-body': { clipPath: move(0, 0.3, 'inset(0 0 0% 0)', 'inset(0 0 100% 0)') }, '.@-head': unwipe(0.14, 0.4) }],
  },
  {
    slug: 'candidate', name: 'Candidate', type: 'lower-third', layer: 20, description: 'One candidate with number or photo, votes, and whether they are elected',
    fields: [['name', 'Candidate name', 'textfield', 'Ida Falkner'], ['about', 'Candidate line below', 'textfield', 'Harbour List, Harbour ward'], ['number', 'Candidate number', 'textfield', '27'], ['colour', 'Candidate colour', 'colour', 'Blue'],
      ['votes', 'Candidate votes', 'number', '1204'], ['votesWords', 'Votes words', 'textfield', 'votes'], ['elected', 'Elected words (empty when not elected)', 'textfield', 'Elected'], ['photo', 'Photo', 'filelist', ''], mark],
    in: [1, { '.@-circle': grow(0, 0.45), '.@-top': wipe(0.15, 0.6), '#{name}': rise(0.3, 0.8), '.@-low': wipe(0.28, 0.75), '.@-elected': lift(0.6, 1) }],
    out: [0.4, { '.@-elected': lower(0, 0.16), '.@-low': unwipe(0, 0.26), '.@-top': unwipe(0.06, 0.32), '.@-circle': shrink(0.14, 0.4) }],
  },
  {
    slug: 'turnout', name: 'Turnout', type: 'lower-third', layer: 20, description: 'How many voted, as a ring, compared with last time',
    fields: [['heading', 'Turnout heading', 'textfield', 'Turnout'], ['turnout', 'Turnout (%)', 'number', '58.7'], ['lastWords', 'Turnout words', 'textfield', 'Last election'], ['last', 'Turnout last time (%)', 'number', '55.1'], mark],
    in: [1, { '.@-circle': grow(0, 0.5), '.@-top': wipe(0.2, 0.65), '#{heading}': rise(0.35, 0.8), '.@-row': wipe(0.35, 0.95) }],
    out: [0.4, { '.@-row': unwipe(0, 0.26), '.@-top': unwipe(0.06, 0.32), '.@-circle': shrink(0.14, 0.4) }],
  },
  {
    slug: 'name', name: 'Name', type: 'lower-third', layer: 20, description: 'Name and title of one person, with a party or without',
    fields: [['name', 'Name', 'textfield', 'Henrik Vassdal'], ['title', 'Title', 'textfield', 'Leader of the Lanterns'], ['party', 'Party short name', 'textfield', 'LAN'], ['colour', 'Party colour', 'colour', 'Yellow']],
    in: [0.95, { '.@-ring': grow(0, 0.45), '.@-top': wipe(0.12, 0.6), '.@-low': wipe(0.25, 0.75), '#{name}': rise(0.28, 0.8), '#{title}': rise(0.42, 0.95) }],
    out: [0.4, { '.@-low': unwipe(0, 0.26), '.@-top': unwipe(0.06, 0.32), '.@-ring': shrink(0.14, 0.4) }],
  },
  {
    slug: 'headline', name: 'Headline', type: 'lower-third', layer: 20, description: 'The news of the moment in one or two lines',
    fields: [['small', 'Headline small line', 'textfield', 'Result'], ['text', 'Headline', 'textfield', 'The Harbour List is the largest party']],
    in: [0.95, { '.@-low': wipe(0, 0.6), '#{text}': rise(0.2, 0.8), '.@-top': lift(0.35, 0.75), '#{small}': rise(0.5, 0.95) }],
    out: [0.4, { '.@-top': lower(0, 0.18), '.@-low': unwipe(0.08, 0.4) }],
  },
];
export const kinds = {
  mark: ['.', ','],
  colour: ['Red', 'Orange', 'Yellow', 'Lime', 'Green', 'Teal', 'Sky', 'Blue', 'Violet', 'Pink', 'Brown', 'Grey', 'Black'],
};
