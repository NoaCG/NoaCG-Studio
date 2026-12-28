// The set's graphics and their fields: [title, kind, sample]. A title is the name of the row that
// fills it in the sheet's NoaCG tab, so connecting the sheet matches every field by itself; the score
// bug's own score and added minutes have titles no row has, because its buttons set them. A list's
// title also names its columns, which makes it a table in NoaCG.
export const COLOURS = ['Red', 'Claret', 'Orange', 'Yellow', 'Green', 'Sky', 'Blue', 'Violet', 'Black', 'White'];
export const KITS = ['Plain', 'Stripes', 'Hoops', 'Halves', 'Sash', 'Checks'];
const c1 = ['Colour 1', 'colour', 'Red'];
const k1 = ['Kit 1', 'kit', 'Stripes'];
const c2 = ['Colour 2', 'colour', 'Sky'];
const k2 = ['Kit 2', 'kit', 'Sash'];
const t1 = ['Team 1', 'textfield', 'Quayside Rovers'];
const t2 = ['Team 2', 'textfield', 'Linden Park'];
const s1 = ['Short name 1', 'textfield', 'QUA'];
const s2 = ['Short name 2', 'textfield', 'LIN'];
const eleven1 = '1 | Oskar Blom\n2 | Nico Farrell\n5 | Tomas Brandt\n4 | Idris Cole\n3 | Rui Marques\n6 | Emil Sand\n8 | Mateo Rinaldi\n10 | Jules Ferrand\n7 | Kofi Adu\n9 | Daniel Okoro\n11 | Leon Vik';
const eleven2 = '1 | Marek Sobol\n22 | Finn Doyle\n4 | Andr\u00e9 Lopes\n15 | Stefan Weiss\n3 | Hugo Lind\n8 | Samir Haddad\n6 | Callum Reid\n7 | Eero Salo\n10 | Pablo Ibarra\n17 | Milan Kova\u010d\n9 | Victor Nystr\u00f6m';
const bench1 = '12 | Ivo Kral\n14 | Ben Asher\n16 | Luka Peri\u0107\n18 | Theo Marsh\n19 | Amadou Ba\n20 | Jonas Falk\n23 | Owen Pike';
const bench2 = '13 | Piotr Zych\n5 | Lars Holm\n11 | Dion Baker\n14 | Rafael Pinto\n18 | Kai Ueda\n21 | Noah Grant\n25 | Aleksi Niemi';
const table = 'Copper Hill | 14 | 10 | 2 | 2 | 31 | 14 | 32 |\nQuayside Rovers | 14 | 9 | 3 | 2 | 28 | 12 | 30 | 1\nEast Harbour | 14 | 8 | 3 | 3 | 25 | 17 | 27 |\nLinden Park | 14 | 7 | 4 | 3 | 24 | 16 | 25 | 1\nStonebridge | 14 | 6 | 3 | 5 | 20 | 19 | 21 |\nMill Lane | 14 | 4 | 4 | 6 | 17 | 22 | 16 |\nNorth Common | 14 | 2 | 4 | 8 | 13 | 27 | 10 |\nOld Quarry | 14 | 1 | 3 | 10 | 9 | 34 | 6 |';
// What decides a team's place, so that NoaCG keeps the table in order: docs/work-specs/type-on-graphic/spec.md.
const order = {
  by: [{ column: 'Points', top: 'high' }, { sum: { 'Goals for': 1, 'Goals against': -1 }, top: 'high' }, { column: 'Goals for', top: 'high' }],
  count: { Points: { Won: 3, Drawn: 1 }, Played: { Won: 1, Drawn: 1, Lost: 1 } },
};
// NoaCG warns before a graphic is played with none of these filled in: src/control/emptyFields.ts.
const names = { warnEmpty: 'names' };
export const graphics = [
  {
    slug: 'opening', name: 'Opening', layer: 5, description: 'Opening and break screen with the two teams',
    fields: [['Event', 'textfield', 'Harbour League'], ['Message', 'textfield', 'Kick-off'], ['Kick-off time', 'textfield', '15:00'], t1, c1, k1, t2, c2, k2],
  },
  {
    slug: 'lineups', name: 'Line-ups', layer: 5, steps: 2, description: 'Each team on the pitch in its formation, with substitutes and coach; Next shows the other team',
    fields: [t1, c1, k1, ['Formation 1', 'textfield', '4-3-3'], ['Starting eleven 1: number | name', 'textarea', eleven1], ['Substitutes 1: number | name', 'textarea', bench1], ['Coach 1', 'textfield', 'Marta Quill'],
      t2, c2, k2, ['Formation 2', 'textfield', '4-2-3-1'], ['Starting eleven 2: number | name', 'textarea', eleven2], ['Substitutes 2: number | name', 'textarea', bench2], ['Coach 2', 'textfield', 'Henrik Dahl'], ['Line-up words', 'textfield', 'Substitutes, Coach']],
  },
  {
    slug: 'goal', name: 'Goal', layer: 14, description: 'The goal moment, then the scorer, the assist and the score',
    fields: [['Goal word', 'textfield', 'Goal!'], ['Goal number', 'textfield', '9'], ['Goal scorer', 'textfield', 'Daniel Okoro'], ['Goals today', 'textfield', '2'], ['Goal assist', 'textfield', 'Jules Ferrand'], ['Goal note', 'textfield', ''], ['Goal minute', 'textfield', '67'], ['Goal side', 'textfield', '1'],
      s1, c1, k1, ['Goal score 1', 'textfield', '2'], s2, c2, k2, ['Goal score 2', 'textfield', '1']],
  },
  {
    // Only the moment, ready to press before anyone knows who scored; its side is in no sheet.
    slug: 'celebration', part: 'goal', ids: [0, 7, 9, 10, 13, 14], name: 'Goal celebration', layer: 14, description: 'The goal moment in the colours of the team that scored',
    fields: [['Goal word', 'textfield', 'Goal!'], ['Team that scored (1 or 2)', 'textfield', '1'], c1, k1, c2, k2],
  },
  {
    slug: 'card', name: 'Card', layer: 14, description: 'A yellow card, a second yellow or a red card',
    fields: [['Card', 'textfield', 'Yellow'], ['Card number', 'textfield', '4'], ['Card player', 'textfield', 'Andr\u00e9 Lopes'], ['Card minute', 'textfield', '54'], ['Card reason', 'textfield', 'Holding'], ['Card side', 'textfield', '2'], t1, c1, k1, t2, c2, k2],
  },
  {
    slug: 'substitution', name: 'Substitution', layer: 14, description: "The fourth official's board with who goes off and who comes on",
    fields: [['Off number', 'textfield', '7'], ['Off player', 'textfield', 'Kofi Adu', names], ['On number', 'textfield', '18'], ['On player', 'textfield', 'Theo Marsh', names], ['Substitution minute', 'textfield', '71'], ['Substitution side', 'textfield', '1'], t1, c1, k1, t2, c2, k2],
  },
  {
    slug: 'added', name: 'Added time', layer: 14, description: "The fourth official's board with the added minutes",
    fields: [['Board minutes', 'textfield', '4'], ['Added time words', 'textfield', 'Added time']],
  },
  {
    slug: 'numbers', name: 'Score and numbers', layer: 5, steps: 2, description: 'The score with the scorers; Next shows the match in numbers',
    fields: [['Score title', 'textfield', 'Full time'], t1, c1, k1, ['Goals of team 1', 'textfield', '2'], t2, c2, k2, ['Goals of team 2', 'textfield', '1'], ['Scorers: team 1/2 | name | minutes', 'textarea', '1 | Daniel Okoro | 18, 67\n2 | Victor Nystr\u00f6m | 41 pen.'],
      ['Match numbers: what | team 1 | team 2', 'textarea', 'Possession | 56% | 44%\nShots | 11 | 7\nShots on target | 5 | 3\nCorners | 6 | 2\nFouls | 8 | 12']],
  },
  {
    slug: 'shootout', name: 'Penalty shoot-out', layer: 14, description: 'Every kick of the shoot-out, scored or missed',
    fields: [s1, c1, k1, ['Kicks 1', 'textfield', 'X O X X'], s2, c2, k2, ['Kicks 2', 'textfield', 'X X O'], ['Shoot-out title', 'textfield', 'Penalties']],
  },
  {
    slug: 'player', name: 'Player', layer: 14, description: "One player's shirt with numbers, over the left of the picture",
    fields: [['Player heading', 'textfield', 'Player of the match'], ['Player number', 'textfield', '10'], ['Player name', 'textfield', 'Jules Ferrand'], ['Player colour', 'colour', 'Red'], ['Player kit', 'kit', 'Stripes'], ['Player numbers: what | number', 'textarea', 'Assists | 1\nPasses | 58\nDistance | 10.4 km']],
  },
  {
    slug: 'table', name: 'League table', layer: 5, description: 'The league table for up to 20 teams',
    fields: [['Table title', 'textfield', 'Harbour League'], ['Table headings', 'textfield', 'P, W, D, L, Goals, Pts'], ['Table: team | played | won | drawn | lost | goals for | goals against | points | playing now', 'textarea', table, order]],
  },
  {
    slug: 'commentators', name: 'Commentators', layer: 14, description: 'One or two commentator names',
    fields: [['Commentator 1', 'textfield', 'Ida Falk'], ['Under commentator 1', 'textfield', 'Commentator'], ['Commentator 2', 'textfield', 'Joel Marsh'], ['Under commentator 2', 'textfield', 'Expert']],
  },
];
