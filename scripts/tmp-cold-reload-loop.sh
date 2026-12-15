#!/usr/bin/env bash
# TEMPORARY (#3634 diagnosis, removed before landing): a fresh dev server per round, W1 then the
# reload test, as CI ran them when the reload test failed. Failures keep their traces.
set -u
MIN="${2:-30}"; END=$(( $(date +%s) + MIN*60 - 120 )); i=0; fails=0; KEEP=$(mktemp -d)
while [ "$(date +%s)" -lt "$END" ]; do
  i=$((i+1))
  if node scripts/configured-trial.mjs --spec e2e/configured/command-sequence.spec.ts --grep "W1: a Take|send still unanswered" --repeat 1 --minutes 5 > "$KEEP/round-$i.log" 2>&1; then
    echo "round $i: pass"
  else
    fails=$((fails+1)); echo "round $i: FAIL"; grep -E "✘|Error:|Expected|Locator" "$KEEP/round-$i.log" | head -8
    cp -r endurance-output "$KEEP/fail-$i" 2>/dev/null
  fi
done
mkdir -p endurance-output; cp -r "$KEEP"/fail-* endurance-output/ 2>/dev/null; cp "$KEEP"/round-*.log endurance-output/ 2>/dev/null
echo "cold rounds: $i, failed: $fails"
