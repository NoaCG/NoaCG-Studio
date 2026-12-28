
// ── The clock ── It shows the time of this computer, moved by the hours in its field: 0, 2 or -3.5.
// An empty field, or one that is no number, means no clock.
var deskClockAt = null;            // the ids: the hours, how it is written, where it is drawn
function deskHours(text) {
  var parts = /^([+\-\u2212])?\s*(\d{1,2})(?:([.,:])(\d{1,2}))?\s*h?$/i.exec(text);
  if (!parts) return null;
  var rest = !parts[4] ? 0 : parts[3] === ':' ? Number(parts[4]) / 60 : Number('0.' + parts[4]);
  return (parts[1] && parts[1] !== '+' ? -1 : 1) * (Number(parts[2]) + rest);
}
function deskClock() {
  if (!deskClockAt || !document.getElementById(deskClockAt.draw)) return;
  var hours = deskHours(deskText(deskClockAt.hours));
  var face = document.getElementById(deskClockAt.draw);
  deskHide('.desk-clock', hours === null);
  if (hours === null) return;
  // The hours are added to the time on the wall, so a night when the clocks change is right as well.
  var now = new Date();
  var there = new Date(now.getTime() - now.getTimezoneOffset() * 60000 + hours * 3600000);
  var h = there.getUTCHours();
  var m = (there.getUTCMinutes() < 10 ? '0' : '') + there.getUTCMinutes();
  var way = deskText(deskClockAt.way);
  var text = way === '12' ? (h % 12 || 12) + ':' + m + (h < 12 ? ' am' : ' pm') : (h < 10 ? '0' : '') + h + (way === 'point' ? '.' : ':') + m;
  if (face.textContent !== text) face.textContent = text;
}
setInterval(deskClock, 500);
