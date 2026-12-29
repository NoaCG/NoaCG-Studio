// The set's graphics and their fields: [title, kind, sample, order]. A title is the name of the row that
// fills it in the sheet's NoaCG tab, so connecting the sheet matches every field by itself. A list's
// title also names its columns, which makes it a table in NoaCG. Teams, players and the league are invented,
// and the numbers belong to one match: they add up from graphic to graphic.
const t1 = ['Team 1', 'textfield', 'Larks'];
const t2 = ['Team 2', 'textfield', 'Otters'];
const l1 = ['Logo 1', 'filelist', ''];
const l2 = ['Logo 2', 'filelist', ''];
const eleven1 = '1 | Ravi Halden |\n2 | Jonah Pell |\n3 | Sam Ferreira | Captain\n4 | Arun Vasik |\n5 | Theo Whitcombe |\n6 | Callum Reyes | Keeper\n7 | Idris Cole |\n8 | Ned Ashdown |\n9 | Luke Obuya |\n10 | Tom\u00e1s Lind |\n11 | Kit Arora |';
const eleven2 = '1 | Nils Brook | Keeper\n2 | Omar Lindqvist |\n3 | Kofi Osei |\n4 | Marek Varga | Captain\n5 | Will Marlowe |\n6 | Aidan Frost |\n7 | Hemi Tane |\n8 | Ravindu Sena |\n9 | Jack Harrow |\n10 | Paulo Reis |\n11 | Finn Adair |';
const batting = 'Ravi Halden | c Brook b Tane | 34 | 27\nJonah Pell | lbw b Osei | 8 | 9\nSam Ferreira | c Lindqvist b Marlowe | 52 | 36\nArun Vasik | run out | 17 | 14\nTheo Whitcombe | b Osei | 5 | 6\nCallum Reyes | not out | 25 | 15\nIdris Cole | c Brook b Tane | 3 | 4\nNed Ashdown | b Marlowe | 6 | 5\nLuke Obuya | not out | 4 | 4\nTom\u00e1s Lind | | |\nKit Arora | | |';
const bowling = 'Hemi Tane | 4 | 31 | 2\nKofi Osei | 4 | 29 | 2\nWill Marlowe | 4 | 33 | 2\nMarek Varga | 4 | 36 | 0\nNils Brook | 4 | 31 | 0';
const overs = '1 | 6 |\n2 | 9 |\n3 | 4 | 1\n4 | 11 |\n5 | 8 |\n6 | 12 |\n7 | 7 | 1\n8 | 5 |\n9 | 10 |\n10 | 9 |\n11 | 13 |\n12 | 6 | 1\n13 | 8 | 1\n14 | 7 |\n15 | 11 |\n16 | 4 | 1\n17 | 9 |\n18 | 12 |\n19 | 5 | 1\n20 | 8 | 1';
const table = 'Harbour Gulls | 7 | 6 | 1 | 12 | +1.204 |\nOtters | 7 | 5 | 2 | 10 | +0.618 | 2\nLarks | 7 | 4 | 3 | 8 | +0.377 | 1\nQuarry Hill | 7 | 4 | 3 | 8 | -0.052 |\nMill Lane | 7 | 3 | 4 | 6 | +0.110 |\nOld Orchard | 7 | 3 | 4 | 6 | -0.418 |\nCanal Street | 7 | 2 | 5 | 4 | -0.730 |\nWeir End | 7 | 1 | 6 | 2 | -1.109 |';
// The sentences of the score, to translate once. What stands in braces is put in by the graphic.
const says = 'Chase | Need {runs} runs from {balls} balls\nChase, one run | Need 1 run from {balls} balls\nChase, last ball | Need {runs} runs from the last ball\nChase, one run, last ball | Need 1 run from the last ball\nChase without a last over | Need {runs} runs\nChase without a last over, one run | Need 1 run\nRequired rate | Required rate {rate}\nRun rate | Run rate {rate}\nWon by wickets | {team} won by {number} wickets\nWon by one wicket | {team} won by 1 wicket\nWon by runs | {team} won by {number} runs\nWon by one run | {team} won by 1 run\nTie | Match tied\nAll out | All out\nBreak | Innings break\nOvers | Overs\nOther team | v {team}';
// What decides a team's place, so that NoaCG keeps the table in order: docs/work-specs/type-on-graphic/spec.md.
const order = { by: [{ column: 'Points', top: 'high' }, { column: 'Net run rate', top: 'high' }] };

export const graphics = [
  {
    slug: 'opening', prefix: 'opening', name: 'Opening', type: 'starting-soon', layer: 14, description: 'Full screen: the two teams on the board, the time of the first ball, and the stumps',
    fields: [t1, t2, ['Message', 'textfield', 'First ball'], ['Time', 'textfield', '14:00'], ['Event', 'textfield', 'Riverside Cup'], ['Place', 'textfield', 'Weir Lane Ground'], l1, l2],
  },
  {
    slug: 'elevens', prefix: 'elevens', name: 'Line-ups', type: 'matchup', layer: 14, description: 'Full screen: the eleven players of both teams',
    fields: [t1, t2, ['Players 1: number | name | role', 'textarea', eleven1], ['Players 2: number | name | role', 'textarea', eleven2], l1, l2],
  },
  {
    slug: 'score', prefix: 'score', name: 'Score', type: 'scoreboard', layer: 12, description: 'Runs, wickets, overs and the two batters, played with a button for each ball; the rates and what the chase needs are worked out',
    fields: [['Batter 1', 'textfield', 'Marek Varga'], ['Runs of batter 1', 'number', '41'], ['Balls faced by batter 1', 'number', '29'], ['Batter 2', 'textfield', 'Aidan Frost'], ['Runs of batter 2', 'number', '12'], ['Balls faced by batter 2', 'number', '8'],
      ['Name on the board 1', 'textfield', 'Larks'], ['Name on the board 2', 'textfield', 'Otters'], ['Team batting now (1 or 2)', 'dropdown', '2'],
      ['Runs', 'number', '120'], ['Wickets', 'number', '4'], ['Overs', 'textfield', '15'], ['Balls after those overs', 'number', '2'], ['Changes of strike', 'number', '1'],
      ['Bowler', 'textfield', 'Idris Cole'], ['Bowler figures', 'textfield', '1-22'], ['Target', 'textfield', '165'], ['Overs of an innings', 'textfield', '20'], ['Wickets that end an innings', 'number', '10'],
      ['Message on the board', 'textfield', ''], ['Sentences: when | what it says', 'textarea', says], l1, l2],
  },
  {
    slug: 'four', prefix: 'four', name: 'Four or six', type: 'lower-third', layer: 14, description: 'A four or a six on a large number plate, in the colour of the team',
    fields: [['Runs of the shot', 'textfield', '6'], ['Word of the shot', 'textfield', 'Six!'], ['Batter of the shot', 'textfield', 'Marek Varga'], ['Team of the shot (1 or 2)', 'dropdown', '2']],
  },
  {
    slug: 'wicket', prefix: 'wicket', name: 'Wicket', type: 'lower-third', layer: 14, description: 'The bails fly: who is out, how, and for how many',
    fields: [['Wicket word', 'textfield', 'Wicket!'], ['Batter who is out', 'textfield', 'Sam Ferreira'], ['How out', 'textfield', 'c Lindqvist b Marlowe'], ['Runs of the wicket', 'textfield', '52'], ['Balls of the wicket', 'textfield', '36'], ['Team that lost the wicket (1 or 2)', 'dropdown', '1']],
  },
  {
    slug: 'player', prefix: 'player', name: 'Player', type: 'lower-third', layer: 14, description: 'A batter or a bowler with the figures on a number plate',
    fields: [['Player figures', 'textfield', '2-29'], ['Player name', 'textfield', 'Kofi Osei'], ['Player line', 'textfield', '4 overs, 14 dot balls'], ['Team of the player (1 or 2)', 'dropdown', '2']],
  },
  {
    slug: 'message', prefix: 'message', name: 'Toss or message', type: 'lower-third', layer: 14, description: 'The toss, a rain delay, drinks: two lines in the colour of a team',
    fields: [['Message line', 'textfield', 'Larks won the toss'], ['Under the message', 'textfield', 'They bat first'], ['Team of the message (1 or 2)', 'dropdown', '1']],
  },
  {
    slug: 'innings', prefix: 'innings', name: 'Innings', type: 'infographic', layer: 14, description: 'The whole innings: the batters with how they were out, the extras and the bowlers',
    fields: [['Innings team', 'textfield', 'Larks'], ['Innings score', 'textfield', '164-7'], ['Innings overs', 'textfield', '20 overs'], ['Batting: name | how out | runs | balls', 'textarea', batting], ['Batting headings', 'textfield', 'Runs, Balls'], ['Extras word', 'textfield', 'Extras'], ['Extras', 'textfield', '10'],
      ['Bowling: name | overs | runs | wickets', 'textarea', bowling], ['Bowling headings', 'textfield', 'O, R, W'], ['Team of the innings (1 or 2)', 'dropdown', '1']],
  },
  {
    slug: 'overs', prefix: 'overs', name: 'Runs by over', type: 'infographic', layer: 14, description: 'A bar for every over, a ball for every wicket; the total is worked out',
    fields: [['Overs title', 'textfield', 'Runs by over'], ['Overs team', 'textfield', 'Larks'], ['Runs by over: over | runs | wickets', 'textarea', overs], ['Team of the overs (1 or 2)', 'dropdown', '1']],
  },
  {
    slug: 'result', prefix: 'result', name: 'Result', type: 'scoreboard', layer: 14, description: 'The innings of the match and who won',
    fields: [['Result title', 'textfield', 'Final result'], ['Innings of the match: team | score | overs | team 1 or 2', 'textarea', 'Larks | 164-7 | 20 overs | 1\nOtters | 165-5 | 19.2 overs | 2'], ['Result line', 'textfield', 'Otters won by 5 wickets'], ['Under the result', 'textfield', 'Player of the match: Marek Varga, 71 not out']],
  },
  {
    slug: 'table', prefix: 'league', name: 'League table', type: 'infographic', layer: 14, description: 'The league table for up to twelve teams, with the net run rate',
    fields: [['League title', 'textfield', 'Riverside Cup'], ['League headings', 'textfield', 'P, W, L, Pts, NRR'], ['League table: team | played | won | lost | points | net run rate | playing now', 'textarea', table, order]],
  },
  {
    slug: 'names', prefix: 'names', name: 'Commentators', type: 'lower-third', layer: 14, description: 'One or two names with a line under each',
    fields: [['Commentator 1', 'textfield', 'Greta Voss'], ['Under commentator 1', 'textfield', 'Commentator'], ['Commentator 2', 'textfield', 'Daniel Okoye'], ['Under commentator 2', 'textfield', 'Expert']],
  },
];
