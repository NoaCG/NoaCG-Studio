// The set's graphics and their fields: [title, kind, sample]. `race` is a menu of the races.
// A title is the name of the row that fills it in the sheet's NoaCG tab, so connecting the sheet
// matches every field by itself. A list's title also names its columns, which makes it a table in NoaCG.
const maps = 'Tidewater Reach | 1\nCinder Shelf | 2\nPale Orchard | 1\nGlass Meridian | 1\nLow Tide Station |\nOld Harrow |\nKestrel Point |';
const bracket = [
  'Q1 | Quarter-final | Kessa | Terran | 3 | Fenn | Zerg | 1 | 1 |',
  'Q2 | Quarter-final | LuMiNoS | Protoss | 2 | Drayk | Zerg | 3 | 2 |',
  'Q3 | Quarter-final | Orrin | Zerg | 3 | IcEbReAkEr | Terran | 0 | 1 |',
  'Q4 | Quarter-final | Novik | Protoss | 3 | Marrow | Terran | 2 | 1 |',
  'S1 | Semi-final | Kessa | Terran | 3 | Drayk | Zerg | 1 | 1 |',
  'S2 | Semi-final | Orrin | Zerg | 2 | Novik | Protoss | 1 | | now',
  'F | Final | Kessa | Terran | | | | | |',
].join('\n');
const groups = [
  'A | 1 | Kessa | Terran | 3 | 0 | 6 | 1 | through', 'A | 2 | Drayk | Zerg | 2 | 1 | 5 | 3 | through', 'A | 3 | Fenn | Zerg | 1 | 2 | 3 | 4 |', 'A | 4 | Castellane | Protoss | 0 | 3 | 0 | 6 |',
  'B | 1 | Orrin | Zerg | 3 | 0 | 6 | 0 | through', 'B | 2 | LuMiNoS | Protoss | 2 | 1 | 4 | 2 | through', 'B | 3 | Marrow | Terran | 1 | 2 | 2 | 4 |', 'B | 4 | Tazzet | Zerg | 0 | 3 | 0 | 6 |',
].join('\n');
export const graphics = [
  {
    slug: 'opening', name: 'Opening', layer: 5, description: 'Opening and break screen with the next match',
    fields: [['Event', 'textfield', 'Winter Open'], ['Message', 'textfield', 'Starting soon'], ['Round', 'textfield', 'Semi-final'], ['Player 1', 'textfield', 'Orrin'], ['Race 1', 'race', 'Zerg'], ['Player 2', 'textfield', 'Novik'], ['Race 2', 'race', 'Protoss']],
  },
  {
    slug: 'match', name: 'Match', layer: 6, steps: 2, description: 'The two players; Next shows the maps',
    fields: [['Event', 'textfield', 'Winter Open'], ['Round', 'textfield', 'Semi-final'], ['Player 1', 'textfield', 'Kessa'], ['Race 1', 'race', 'Terran'], ['Team 1', 'textfield', ''], ['Player 2', 'textfield', 'Drayk'], ['Race 2', 'race', 'Zerg'], ['Team 2', 'textfield', ''], ['Maps: map | winner 1/2', 'textarea', maps]],
  },
  {
    slug: 'bracket', name: 'Bracket', layer: 7, description: 'Knockout bracket for 8, 4 or 2 players',
    fields: [['Bracket title', 'textfield', 'Playoffs'], ['Bracket: match | round | player 1 | race 1 | score 1 | player 2 | race 2 | score 2 | winner 1/2 | on now', 'textarea', bracket]],
  },
  {
    slug: 'groups', name: 'Groups', layer: 8, description: 'Group tables, one to four groups',
    fields: [['Groups title', 'textfield', 'Group stage'], ['Groups: group | place | player | race | matches won | matches lost | maps won | maps lost | through', 'textarea', groups]],
  },
  {
    slug: 'casters', name: 'Casters', layer: 15, description: 'One or two caster names',
    fields: [['Caster 1', 'textfield', 'Maria Lind'], ['Under caster 1', 'textfield', '@marialind'], ['Caster 2', 'textfield', 'Tom Okafor'], ['Under caster 2', 'textfield', '@okafor_casts']],
  },
  {
    slug: 'champion', name: 'Champion', layer: 9, description: 'The winner of the event',
    fields: [['Event', 'textfield', 'Winter Open'], ['Champion heading', 'textfield', 'Champion'], ['Champion', 'textfield', 'Kessa'], ['Champion race', 'race', 'Terran'], ['Champion team', 'textfield', ''], ['Champion result', 'textfield', '4\u20132 against Orrin']],
  },
];

// Where a race's mark is shown, an organiser can put a logo of their own in its place.
const logos = ['Terran', 'Zerg', 'Protoss'].map((race) => [`${race} logo (optional)`, 'filelist', '']);
export const withLogos = (slugs) => graphics.map((g) => (slugs.includes(g.slug) ? { ...g, fields: [...g.fields, ...logos] } : g));
