// The set's graphics and their fields: [title, kind, sample]. A title is the name of the row that
// fills it in the sheet's NoaCG tab, so connecting the sheet matches every field by itself. A list's
// title also names its columns, which makes it a table in NoaCG.
export const COLOURS = ['Red', 'Blue', 'Green', 'Yellow', 'Orange', 'Violet', 'Teal', 'Black'];
const c1 = ['Colour 1', 'colour', 'Blue'];
const c2 = ['Colour 2', 'colour', 'Orange'];
const t1 = ['Team 1', 'textfield', 'North Pier'];
const t2 = ['Team 2', 'textfield', 'Timber Falls'];
const s1 = ['Short name 1', 'textfield', 'NPI'];
const s2 = ['Short name 2', 'textfield', 'TIM'];
const six1 = 'G | 31 | Elias Roth\nD | 4 | Mika Saarni\nD | 22 | Owen Hartley\nLW | 9 | Leo Marchetti\nC | 17 | Viktor Lundell\nRW | 11 | Jonas \u00c5ker\u00f6';
const six2 = 'G | 1 | Pavel Dvorsky\nD | 6 | Tom Baird\nD | 27 | Henrik Moe\nLW | 19 | Luc Perrin\nC | 88 | Sami Ketola\nRW | 14 | Adam Novotny';
const goals = '07:41 | 1 | 17 | Viktor Lundell | Marchetti, Saarni | PP\n12:05 | 2 | 88 | Sami Ketola | Perrin |\n24:18 | 1 | 9 | Leo Marchetti | |\n31:52 | 2 | 14 | Adam Novotny | Ketola, Moe |\n38:27 | 1 | 17 | Viktor Lundell | \u00c5ker\u00f6 |';
const table = 'Timber Falls | 18 | 11 | 2 | 1 | 4 | 66 | 41 | 38 | 1\nCopper Bay | 18 | 10 | 2 | 2 | 4 | 61 | 44 | 36 |\nNorth Pier | 18 | 10 | 1 | 2 | 5 | 58 | 43 | 34 | 1\nStonebridge | 18 | 8 | 2 | 1 | 7 | 52 | 50 | 29 |\nEast Harbour | 18 | 7 | 1 | 2 | 8 | 47 | 52 | 25 |\nLake Orrin | 18 | 5 | 2 | 2 | 9 | 43 | 57 | 21 |\nSilver Creek | 18 | 4 | 1 | 1 | 12 | 38 | 63 | 15 |\nOld Mill | 18 | 3 | 1 | 1 | 13 | 34 | 49 | 12 |';
// What decides a team's place, so that NoaCG keeps the table in order: docs/work-specs/type-on-graphic/spec.md.
const order = {
  by: [{ column: 'Points', top: 'high' }, { sum: { 'Goals for': 1, 'Goals against': -1 }, top: 'high' }, { column: 'Goals for', top: 'high' }],
  count: { Points: { Won: 3, 'Won OT': 2, 'Lost OT': 1 }, Played: { Won: 1, 'Won OT': 1, 'Lost OT': 1, Lost: 1 } },
};
export const graphics = [
  {
    slug: 'opening', name: 'Opening', layer: 5, description: 'Opening and break screen with the two teams',
    fields: [['Event', 'textfield', 'Winter League'], ['Message', 'textfield', 'Starting soon'], ['Start time', 'textfield', '18:30'], t1, c1, t2, c2],
  },
  {
    slug: 'lineups', name: 'Line-ups', layer: 5, description: 'The six players each team starts with, on the rink',
    fields: [t1, c1, t2, c2, ['Starting six 1: position | number | name', 'textarea', six1], ['Starting six 2: position | number | name', 'textarea', six2]],
  },
  {
    slug: 'goal', name: 'Goal', layer: 14, description: 'The goal moment, then the scorer, the assists and the score',
    fields: [['Goal word', 'textfield', 'Goal!'], ['Goal number', 'textfield', '17'], ['Goal scorer', 'textfield', 'Viktor Lundell'], ['Goals tonight', 'textfield', '2'], ['Goal assists', 'textfield', '11 Jonas \u00c5ker\u00f6'], ['Goal note', 'textfield', ''], ['Goal time', 'textfield', '38:27'], ['Goal side', 'textfield', '1'],
      s1, c1, ['Goal score 1', 'textfield', '3'], s2, c2, ['Goal score 2', 'textfield', '2']],
  },
  {
    // Only the moment, ready to press before anyone knows who scored; its side is in no sheet.
    slug: 'celebration', part: 'goal', ids: [0, 7, 9, 12], name: 'Goal celebration', layer: 14, description: 'The goal moment in the colours of the team that scored',
    fields: [['Goal word', 'textfield', 'Goal!'], ['Team that scored (1 or 2)', 'textfield', '1'], c1, c2],
  },
  {
    slug: 'penalty', name: 'Penalty', layer: 14, description: 'Who got a penalty, how long and why',
    fields: [['Penalty number', 'textfield', '27'], ['Penalty player', 'textfield', 'Henrik Moe'], ['Penalty minutes', 'textfield', '2'], ['Penalty reason', 'textfield', 'Hooking'], ['Penalty time', 'textfield', '35:10'], ['Penalty side', 'textfield', '2'], t1, c1, t2, c2],
  },
  {
    slug: 'player', name: 'Player', layer: 14, description: "One player's jersey with numbers, over the left of the picture",
    fields: [['Player heading', 'textfield', 'Goalkeeper'], ['Player number', 'textfield', '31'], ['Player name', 'textfield', 'Elias Roth'], ['Player colour', 'colour', 'Blue'], ['Player numbers: what | number', 'textarea', 'Saves | 24\nShots against | 26\nGames this season | 14']],
  },
  {
    slug: 'period', name: 'Score by period', layer: 5, steps: 2, description: 'The score by period with team numbers; Next shows the goals',
    fields: [['Period title', 'textfield', 'After the 2nd period'], t1, c1, t2, c2, ['Periods: period | team 1 | team 2', 'textarea', '1st | 1 | 1\n2nd | 2 | 1\n3rd | |'], ['Team numbers: what | team 1 | team 2', 'textarea', 'Shots | 21 | 26\nPower-play goals | 1 | 0\nPenalty minutes | 4 | 8'],
      ['Goals: time | team 1/2 | number | scorer | assists | note', 'textarea', goals]],
  },
  {
    slug: 'stars', name: 'Three stars', layer: 5, description: 'The three best players of the game',
    fields: [['Stars title', 'textfield', 'Three stars'], ['Stars: number | name | colour | line', 'textarea', '17 | Viktor Lundell | Blue | 2 goals, 1 assist\n31 | Elias Roth | Blue | 38 saves\n88 | Sami Ketola | Orange | 1 goal, 1 assist']],
  },
  {
    slug: 'table', name: 'League table', layer: 5, description: 'The league table for up to 16 teams',
    fields: [['Table title', 'textfield', 'Winter League'], ['Table headings', 'textfield', 'GP, W, OTW, OTL, L, Goals, Pts'], ['Table: team | played | won | won OT | lost OT | lost | goals for | goals against | points | playing now', 'textarea', table, order]],
  },
  {
    slug: 'commentators', name: 'Commentators', layer: 14, description: 'One or two commentator names',
    fields: [['Commentator 1', 'textfield', 'Ida Falk'], ['Under commentator 1', 'textfield', 'Commentator'], ['Commentator 2', 'textfield', 'Joel Marsh'], ['Under commentator 2', 'textfield', 'Expert']],
  },
];
