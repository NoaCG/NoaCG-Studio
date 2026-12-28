// The set's graphics and their fields: [title, kind, sample, order]. A title is the name of the row that
// fills it in the sheet's NoaCG tab, so connecting the sheet matches every field by itself. A list's
// title also names its columns, which makes it a table in NoaCG. Teams, players and the league are invented.
const t1 = ['Team 1', 'textfield', 'Kestrels'];
const t2 = ['Team 2', 'textfield', 'Foxes'];
const l1 = ['Logo 1', 'filelist', ''];
const l2 = ['Logo 2', 'filelist', ''];
const five1 = '4 | Jonas Ekdahl | Guard\n7 | Darius Cole | Guard\n11 | Mateo Ruiz | Forward\n15 | Emil Sandberg | Forward\n23 | Tobias Okafor | Center';
const five2 = '3 | Luka Mare\u0161 | Guard\n8 | Andre Whitlock | Guard\n12 | Oskar Nyl\u00e9n | Forward\n21 | Samir Haddad | Forward\n34 | Pavel Dvorsky | Center';
const table = 'Harbor Pilots | 14 | 11 | 3 | 25 |\nKestrels | 14 | 10 | 4 | 24 | 1\nCopper City | 14 | 9 | 5 | 23 |\nFoxes | 14 | 8 | 6 | 22 | 2\nNorth Mills | 14 | 7 | 7 | 21 |\nRiver Kings | 14 | 5 | 9 | 19 |\nOld Town | 14 | 4 | 10 | 18 |\nStonebridge | 14 | 2 | 12 | 16 |';
// What decides a team's place, so that NoaCG keeps the table in order: docs/work-specs/type-on-graphic/spec.md.
const order = { by: [{ column: 'Points', top: 'high' }, { column: 'Won', top: 'high' }], count: { Points: { Won: 2, Lost: 1 }, Played: { Won: 1, Lost: 1 } } };

export const graphics = [
  {
    slug: 'opening', prefix: 'opening', name: 'Opening', type: 'starting-soon', layer: 14, description: 'Full screen: the two teams on their halves of the court, with the time of the tip-off',
    fields: [t1, t2, ['Message', 'textfield', 'Tip-off'], ['Time', 'textfield', '19:00'], ['Event', 'textfield', 'City League'], ['Place', 'textfield', 'Eastmoor Arena'], l1, l2],
  },
  {
    slug: 'fives', prefix: 'fives', name: 'Starting fives', type: 'matchup', layer: 14, description: 'Full screen: the starting five and the coach of both teams',
    fields: [t1, t2, ['Starting five words', 'textfield', 'Starting fives'], ['Starting five 1: number | name | position', 'textarea', five1], ['Starting five 2: number | name | position', 'textarea', five2],
      ['Coach word', 'textfield', 'Coach'], ['Coach 1', 'textfield', 'Marta Quill'], ['Coach 2', 'textfield', 'Henrik Dahl'], l1, l2],
  },
  {
    slug: 'scorebug', prefix: 'bug', name: 'Score and clock', type: 'scoreboard', layer: 12, description: 'Score, quarter, clock, team fouls and timeouts, played with buttons',
    fields: [['Name on the board 1', 'textfield', 'Kestrels'], ['Score 1', 'number', '0'], ['Name on the board 2', 'textfield', 'Foxes'], ['Score 2', 'number', '0'], ['Quarter', 'number', '1'], ['Clock', 'textfield', '10:00'],
      ['Fouls 1', 'number', '0'], ['Fouls 2', 'number', '0'], ['Timeouts left 1', 'number', '2'], ['Timeouts left 2', 'number', '2'], ['Break', 'textfield', ''],
      ['Quarters, overtime, half-time, final', 'textfield', 'Q1, Q2, Q3, Q4, OT, Half-time, Final'], ['Fouls word', 'textfield', 'Fouls'], ['Fouls that fill the limit', 'number', '5'], l1, l2],
    clock: { f5: 'bug-clock noacg-data-source' }, data: { f5: ' data-count="down" data-start="10:00"' },
  },
  {
    slug: 'bigplay', prefix: 'bigplay', name: 'Big play', type: 'lower-third', layer: 14, description: 'One word in the colour of the team: a three, a dunk, a block',
    fields: [['Big play', 'textfield', 'Three!'], ['Teams: team 1 | team 2', 'textarea', 'Kestrels | Foxes'], ['Team of the big play (1 or 2)', 'dropdown', '1']],
  },
  {
    slug: 'player', prefix: 'player', name: 'Player', type: 'lower-third', layer: 14, description: 'A player with number, name and what the player has done so far',
    fields: [['Player number', 'textfield', '11'], ['Player name', 'textfield', 'Mateo Ruiz'], ['Player line', 'textfield', '18 points, 6 rebounds'], ['Team of the player (1 or 2)', 'dropdown', '1']],
  },
  {
    slug: 'timeout', prefix: 'timeout', name: 'Timeout', type: 'lower-third', layer: 14, description: 'Which team has called the timeout',
    fields: [['Timeout word', 'textfield', 'Timeout'], ['Teams: team 1 | team 2', 'textarea', 'Kestrels | Foxes'], ['Team that called it (1 or 2)', 'dropdown', '2']],
  },
  {
    slug: 'quarters', prefix: 'quarters', name: 'Score by quarter', type: 'scoreboard', layer: 14, description: 'Points in every quarter; the total is worked out',
    fields: [['Quarters title', 'textfield', 'Half-time'], t1, t2, ['Points by quarter: quarter | team 1 | team 2', 'textarea', 'Q1 | 22 | 18\nQ2 | 19 | 25\nQ3 | |\nQ4 | |'], ['Total word', 'textfield', 'Total'], l1, l2],
  },
  {
    slug: 'numbers', prefix: 'numbers', name: 'Team numbers', type: 'infographic', layer: 14, description: 'The two teams compared, up to seven rows',
    fields: [['Numbers title', 'textfield', 'The game in numbers'], t1, t2, ['Team numbers: what | team 1 | team 2', 'textarea', 'Field goals | 47% | 41%\nThree-pointers | 6 | 9\nRebounds | 21 | 17\nAssists | 12 | 8\nTurnovers | 5 | 9']],
  },
  {
    slug: 'best', prefix: 'best', name: 'Player of the game', type: 'infographic', layer: 14, description: 'One player large, with a picture or the number, and up to four numbers',
    fields: [['Best player heading', 'textfield', 'Player of the game'], ['Best player number', 'textfield', '23'], ['Best player name', 'textfield', 'Tobias Okafor'], ['Best player team', 'textfield', 'Kestrels'], ['Best player numbers: what | number', 'textarea', 'Points | 27\nRebounds | 11\nBlocks | 4'],
      ['Team of the best player (1 or 2)', 'dropdown', '1'], ['Best player picture', 'filelist', '']],
  },
  {
    slug: 'table', prefix: 'standings', name: 'Standings', type: 'infographic', layer: 14, description: 'The league table for up to twelve teams',
    fields: [['Standings title', 'textfield', 'City League'], ['Standings headings', 'textfield', 'P, W, L, Pts'], ['Standings: team | played | won | lost | points | playing now', 'textarea', table, order]],
  },
  {
    slug: 'names', prefix: 'names', name: 'Commentators', type: 'lower-third', layer: 14, description: 'One or two names with a line under each',
    fields: [['Commentator 1', 'textfield', 'Ida Falk'], ['Under commentator 1', 'textfield', 'Commentator'], ['Commentator 2', 'textfield', 'Joel Marsh'], ['Under commentator 2', 'textfield', 'Expert']],
  },
];
