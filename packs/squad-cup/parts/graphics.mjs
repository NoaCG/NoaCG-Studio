// The set's graphics and their fields: [title, kind, sample]. A title is the name of the row that
// fills it in the sheet's NoaCG tab, so connecting the sheet matches every field by itself. A list's
// title also names its columns, which makes it a table in NoaCG.
export const COLOURS = ['Orange', 'Blue', 'Yellow', 'Green', 'Red', 'Violet', 'Teal', 'Pink'];
const teams = [['Team 1', 'textfield', 'Night Shift'], ['Colour 1', 'colour', 'Orange'], ['Team 2', 'textfield', 'Paper Tigers'], ['Colour 2', 'colour', 'Blue']];
const five = (n, names) => [`Players ${n}`, 'textarea', names.join('\n')];
const maps = 'Nuke | ban | 1 | | |\nCache | ban | 2 | | |\nMirage | pick | 1 | 13 | 9 | 1\nInferno | pick | 2 | 11 | 13 | 2\nAnubis | ban | 1 | | |\nDust II | ban | 2 | | |\nAncient | decider | | | |';
const bracket = [
  'Q1 | Quarter-final | Night Shift | Orange | 2 | Lowlight | Yellow | 0 | 1 |',
  'Q2 | Quarter-final | Corner Shop | Green | 1 | Paper Tigers | Blue | 2 | 2 |',
  'Q3 | Quarter-final | Rotterdam Five | Violet | 2 | Eco Round | Teal | 1 | 1 |',
  'Q4 | Quarter-final | Lunch Break | Pink | 0 | Hill Street | Red | 2 | 2 |',
  'S1 | Semi-final | Night Shift | Orange | 1 | Paper Tigers | Blue | 1 | | now',
  'S2 | Semi-final | Rotterdam Five | Violet | | Hill Street | Red | | |',
  'F | Final | | | | | | | |',
].join('\n');
const schedule = [
  '12:00 | Quarter-final | Night Shift | Orange | 2 | Lowlight | Yellow | 0 | 1 |',
  '13:30 | Quarter-final | Corner Shop | Green | 1 | Paper Tigers | Blue | 2 | 2 |',
  '15:00 | Quarter-final | Rotterdam Five | Violet | 2 | Eco Round | Teal | 1 | 1 |',
  '16:30 | Quarter-final | Lunch Break | Pink | 0 | Hill Street | Red | 2 | 2 |',
  '18:00 | Semi-final | Night Shift | Orange | 1 | Paper Tigers | Blue | 1 | | now',
  '19:30 | Semi-final | Rotterdam Five | Violet | | Hill Street | Red | | |',
  '21:00 | Final | | | | | | | |',
].join('\n');
export const graphics = [
  {
    slug: 'opening', name: 'Opening', layer: 5, description: 'Opening and break screen with the next match',
    fields: [['Event', 'textfield', 'Harbour Open'], ['Message', 'textfield', 'Starting soon'], ['Round', 'textfield', 'Semi-final'], ['Start time', 'textfield', '18:00'], ...teams],
  },
  {
    slug: 'schedule', name: 'Schedule', layer: 5, description: "The day's matches with times and results",
    fields: [['Schedule title', 'textfield', 'Saturday'], ['Schedule: time | round | team 1 | colour 1 | score 1 | team 2 | colour 2 | score 2 | winner 1/2 | on now', 'textarea', schedule]],
  },
  {
    slug: 'lineups', name: 'Line-ups', layer: 5, description: 'The five players of each team',
    fields: [['Round', 'textfield', 'Semi-final'], ...teams, five(1, ['mosk', 'Halden', 'tvilling', 'JUNO', 'kettle']), five(2, ['Origami', 'b1rch', 'Santeri', 'lowkey', 'Vance'])],
  },
  {
    slug: 'match', name: 'Match', layer: 5, steps: 2, description: 'The score in maps; Next shows the map picks and results',
    fields: [['Event', 'textfield', 'Harbour Open'], ['Round', 'textfield', 'Semi-final'], ...teams, ['Maps: map | ban/pick/decider | by 1/2 | score 1 | score 2 | winner 1/2', 'textarea', maps]],
  },
  {
    slug: 'bracket', name: 'Bracket', layer: 5, description: 'Knockout bracket for 8, 4 or 2 teams',
    fields: [['Bracket title', 'textfield', 'Playoffs'], ['Bracket: match | round | team 1 | colour 1 | score 1 | team 2 | colour 2 | score 2 | winner 1/2 | on now', 'textarea', bracket]],
  },
  {
    slug: 'player', name: 'Player of the match', layer: 14, description: 'One player with numbers, over the left of the picture',
    fields: [['Player heading', 'textfield', 'Player of the match'], ['Player', 'textfield', 'Origami'], ['Player team', 'textfield', 'Paper Tigers'], ['Player colour', 'colour', 'Blue'], ['Kills', 'textfield', '47'], ['Deaths', 'textfield', '31'], ['Damage per round', 'textfield', '96']],
  },
  {
    slug: 'casters', name: 'Casters', layer: 15, description: 'One or two caster names',
    fields: [['Caster 1', 'textfield', 'Ida Falk'], ['Under caster 1', 'textfield', '@idafalk'], ['Caster 2', 'textfield', 'Joel Marsh'], ['Under caster 2', 'textfield', '@marsh_live']],
  },
  {
    slug: 'champion', name: 'Champion', layer: 5, description: 'The winner of the event',
    fields: [['Event', 'textfield', 'Harbour Open'], ['Champion heading', 'textfield', 'Champions'], ['Champion', 'textfield', 'Paper Tigers'], ['Champion colour', 'colour', 'Blue'], ['Champion result', 'textfield', '3\u20131 against Hill Street'], ['Champion players', 'textarea', 'Origami\nb1rch\nSanteri\nlowkey\nVance']],
  },
];
