# Before step 3: an edit costs the same in a library ten times larger, December 2026

Nobody's library is converted by this change. Same machine for every row (a cloud container with 4 CPUs, headless
Chromium), one job at a time, "before" being `main` on the same day.

    node scripts/library-storage-bench.mjs --format records --samples 100
    node scripts/library-storage-bench.mjs --format text --samples 20 --shapes small,owner,one-large

Stored by record, main thread for one edit, ms, p50 / p95. The limits are 8 ms at p95, and at most 2 ms more at ten times
the owner's library:

| Shape | Edit | Before | After |
|---|---|---|---|
| small | cue | 0.4 / 0.6 | 0.5 / 0.7 |
| | typed | 0.4 / 0.5 | 0.3 / 0.5 |
| | graphic rename | 0.8 / 1.2 | 0.7 / 1.1 |
| owner | cue | 1.0 / 1.3 | 0.6 / 1.0 |
| | typed | 1.0 / 1.2 | 0.5 / 0.7 |
| | graphic rename | 1.5 / 1.7 | 1.0 / 1.5 |
| owner, ten times | cue | 6.0 / 7.0 | 1.3 / 1.7 |
| | typed | 7.3 / 8.0 | 0.5 / 0.8 |
| | graphic rename | 8.3 / 9.0 | 2.1 / 2.6 |
| one-large, ten times | cue | 2.4 / 2.8 | 2.4 / 3.6 |
| | typed | 3.7 / 4.3 | 3.0 / 4.8 |
| many-cues | cue | not run | 2.2 / 3.4 |
| | typed | not run | 2.2 / 3.3 |

- With the production page's own re-read of its productions, a cue edit at ten times takes 4.1 / 6.3 ms.
- "Typed" times the model steps of a typed save. They no longer copy every production, because the page takes the one that
  changed. The benchmark's re-read row now reads the graphics library only when it moved, as the page has done since step 1.
- As text, the form in use today, nothing got slower: a cue edit on the owner's shape takes 41.8 / 43.5 ms (42.5 / 52.0
  before), a graphic rename 75.4 / 83.0 ms (75.4 / 89.9). There the text itself is the cost.

## Safety

- `scripts/held-records.test.mjs`: an edit reads nothing of another record but what tells them apart, an answer read late
  is still the answer, and a read shares nothing that a caller can change.
- An independent review compared this with `main` in random runs of two tabs, on text, by record and one on each, with late
  and lost announcements and refused writes. It found one loss: an edit to a team production still wrote the whole
  personal list, and could put back what another tab had just saved. Such an edit no longer writes that list, and a test
  holds it. The sequences that showed the loss then kept the edit, and 120 random runs without team productions were
  identical to `main`.
- With team productions, 6 of 120 overlapping runs still store something else than `main`. The three followed step by step
  come from that dropped write: on `main` it also happened to refresh a tab that heard no announcements, or to cancel an
  undo in another production.

## A press on air that changes a number (28 December)

Goal, or plus and minus, on the production page of a built app in Chromium, with six productions stored
(13.6 million characters), press to next paint, median of 10 to 20 presses:

| Library stored as | Before this change | With it |
|---|---|---|
| Text, as everyone's is today | 150 ms | 151 ms |
| By record | 20 ms | 20 ms |

The time goes into writing all productions as one text, so storing the library by record is what repairs it. This
change matters for libraries larger than that one.

Not measured: other browsers, and a Take while edits are saved (AC-10 is judged in step 3).
