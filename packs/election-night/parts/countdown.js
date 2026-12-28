// ---- The ring round the clock ----
// It empties over the length that was typed. With a time of day it is the last hour.
function clockPainted(left, total) {
  var fill = electionPart('fill');
  if (!fill) return;
  var all = clockCountsLength(clockFieldSignature()) ? total : 3600;
  fill.style.strokeDashoffset = 100 - Math.max(0, Math.min(1, all ? left / all : 0)) * 100;
  fill.style.visibility = left > 0 ? '' : 'hidden';
  electionPart('clock').classList.toggle('is-long', left >= 3600);
}
