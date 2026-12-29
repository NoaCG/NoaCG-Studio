// The score, played with a button for each ball. The fields are what is known, everything else is worked out.
// Fields: f0 to f2 batter 1, runs, balls faced; f3 to f5 batter 2; f6 f7 names of the teams; f8 who bats;
// f9 runs, f10 wickets, f11 overs, f12 balls after those overs, f13 changes of strike; f14 f15 bowler;
// f16 target, f17 overs of an innings, f18 wickets that end one; f19 message; f20 sentences; f21 f22 logos.
function whole(text) { var n = parseInt(text, 10); return n > 0 ? n : 0; }
// Overs as cricket writes them: 14.3 is fourteen overs and three balls.
function ballsIn(text) {
  var parts = /^\s*(\d+)(?:[.,](\d+))?/.exec(String(text));
  return parts ? Number(parts[1]) * 6 + (parts[2] ? Number(parts[2]) : 0) : 0;
}
// Two decimals, from whole numbers only, so that no half is lost on the way.
function rate(runs, balls) { return (Math.round(runs * 600 / balls) / 100).toFixed(2); }
// Everything that follows from the figures. `now` holds numbers; `last` 0 means no limit of overs.
function reckon(now) {
  var out = { overs: Math.floor(now.balls / 6) + '.' + now.balls % 6, allOut: now.wickets >= now.most, rate: now.balls ? rate(now.runs, now.balls) : '' };
  // The strike changes with every odd run, and at the end of each over.
  out.striker = (now.changes + Math.floor(now.balls / 6)) % 2 ? 2 : 1;
  if (!now.target) { return out; }
  var left = now.last - now.balls;
  var ended = out.allOut || (now.last > 0 && left <= 0);
  out.need = Math.max(0, now.target - now.runs);
  if (!out.need) { out.won = 'wickets'; out.by = Math.max(0, now.most - now.wickets); }
  else if (ended) { out.won = out.need === 1 ? 'tie' : 'runs'; out.by = out.need - 1; }
  else if (now.last > 0) { out.left = left; out.required = rate(out.need, left); }
  return out;
}
// A chase that is reached is over at once. A chase that falls short waits for End of innings: the last ball
// can still become a no-ball, or bring byes.
function told(is, closed) { return !!is.won && (closed || is.won === 'wickets'); }
// The sentences by the name in their first column. Whoever translates that column too keeps the order.
var SAYS = ['Chase', 'Chase, one run', 'Chase, last ball', 'Chase, one run, last ball', 'Chase without a last over', 'Chase without a last over, one run', 'Required rate', 'Run rate', 'Won by wickets', 'Won by one wicket', 'Won by runs', 'Won by one run', 'Tie', 'All out', 'Break', 'Overs', 'Other team'];
function says() {
  var words = {};
  var rows = rowsOf('f20', 40);
  var known = rows.some(function (row) { return SAYS.indexOf(row[0]) >= 0; });
  rows.forEach(function (row, i) { words[known ? row[0] : SAYS[i]] = row.slice(1).join('|'); });
  return words;
}
function put(sentence, values) {
  return trim(sentence).replace(/\{(\w+)\}/g, function (all, name) { return values[name] === undefined ? all : values[name]; });
}
function build() {
  var words = says();
  var two = wearSide('f8') === 2;
  var team = val(two ? 'f7' : 'f6');
  var other = val(two ? 'f6' : 'f7');
  var bare = val('f9') === '';
  var noOvers = val('f11') === '' && val('f12') === '';
  // Without the runs nothing is worked out, and without the overs no balls are left to count.
  var now = { runs: whole(val('f9')), wickets: whole(val('f10')), balls: ballsIn(val('f11')) + whole(val('f12')), changes: whole(val('f13')), target: bare ? 0 : whole(val('f16')), last: noOvers ? 0 : ballsIn(val('f17')), most: whole(val('f18')) || 10 };
  var is = reckon(now);
  el('team').textContent = team;
  el('against').textContent = team && other ? put(words['Other team'], { team: other }) : '';
  el('logo1').classList.toggle('is-away', two);
  el('logo2').classList.toggle('is-away', !two);
  hang(el('runs'), bare ? '' : String(now.runs));
  // All out is ten wickets, or as many as there are: then the number goes.
  hang(el('wickets'), bare || val('f10') === '' || is.allOut ? '' : String(now.wickets));
  el('dash').classList.toggle('is-empty', bare || val('f10') === '' || is.allOut);
  el('overs').textContent = noOvers ? '' : is.overs;
  el('overs-word').textContent = noOvers ? '' : trim(words.Overs);
  [1, 2].forEach(function (n) {
    var at = n === 1 ? 0 : 3;
    var name = val('f' + at);
    el('bat' + n).textContent = name;
    el('made' + n).textContent = name ? val('f' + (at + 1)) : '';
    el('faced' + n).textContent = name ? val('f' + (at + 2)) : '';
    el('line' + n).classList.toggle('is-empty', !name);
    el('line' + n).classList.toggle('is-facing', is.striker === n && !is.won && !is.allOut);
  });
  el('bowler').textContent = val('f14');
  el('figures').textContent = val('f15');
  // One thing at a time above the board: a message, the end of the match, the chase, the rate.
  var closed = val('f19') === 'BREAK';
  var ended = told(is, closed);
  var first = !closed ? val('f19') : ended ? '' : trim(words.Break) || 'BREAK';
  var then = '';
  if (!first && ended && !(is.won === 'wickets' && (val('f10') === '' || !is.by))) {
    first = is.won === 'tie' ? trim(words.Tie)
      : put(is.won === 'wickets' ? words[is.by === 1 ? 'Won by one wicket' : 'Won by wickets'] : words[is.by === 1 ? 'Won by one run' : 'Won by runs'], { team: is.won === 'wickets' ? team : other, number: is.by });
  } else if (!first && now.target && !is.won) {
    first = put(words[(is.left === undefined ? 'Chase without a last over' : 'Chase') + (is.need === 1 ? ', one run' : '') + (is.left === 1 ? ', last ball' : '')], { runs: is.need, balls: is.left });
    if (is.required) { then = put(words['Required rate'], { rate: is.required }); }
  } else if (!first) {
    first = is.allOut ? trim(words['All out']) : '';
    then = is.rate && !bare && !is.won ? put(words['Run rate'], { rate: is.rate }) : '';
  }
  el('first').textContent = first;
  el('then').textContent = then;
}
// ---- What the buttons call ----
function pressed() { dress(); }
