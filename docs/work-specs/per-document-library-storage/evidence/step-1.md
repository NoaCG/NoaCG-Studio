# Step 1: nothing stored is parsed by an edit, 2026-12-22

Before: `main` at 78d3a6cd. After: the same with step 1. Same machine and hour (a cloud container with 4 CPUs,
headless Chromium), one browser job at a time.

## Model and storage

    node scripts/library-storage-bench.mjs --shapes small,owner,one-large --samples 20

Main thread for one edit, ms, p50 / p95. "Parsed" is millions of characters for one edit. What is written and stored
is unchanged.

| Shape | Edit | Before | After | Parsed before | Parsed after |
|---|---|---|---|---|---|
| small | cue | 2.8 / 3.4 | 2.2 / 2.9 | 0.3 | 0 |
| | cue, on the page | 4.6 / 5.5 | 2.5 / 3.1 | 1.3 | 0 |
| | typed | 3.6 / 4.9 | 1.4 / 1.9 | 1.0 | 0 |
| | graphic rename | 4.2 / 5.6 | 3.9 / 4.4 | 0.6 | 0 |
| owner | cue | 65.3 / 76.5 | 52.2 / 57.0 | 10 | 0 |
| | cue, on the page | 117.8 / 128.2 | 54.5 / 57.5 | 37.6 | 0 |
| | typed | 65.9 / 90.0 | 29.2 / 34.6 | 30 | 0 |
| | graphic rename | 119.9 / 124.2 | 80.0 / 89.6 | 17.6 | 0 |
| one-large | cue | 62.1 / 68.3 | 47.4 / 53.3 | 10 | 0 |
| | cue, on the page | 66.5 / 75.6 | 50.6 / 54.7 | 20.1 | 0 |
| | typed | 101.7 / 120.5 | 27.0 / 31.8 | 30.1 | 0 |

The read at the start of a sync pass went from 96 to 39 ms on the owner's shape. Memory held after a collection went
from 87 to 104 MB there, because the parsed records now stay beside the text; it is unchanged on the other two (5 and
52 MB). What is left of an edit is writing the whole list as text and storing it, which step 2 removes.

## On the real production page

`e2e/configured/measure`, test `autopublish`: production build, local stack, large fixture (one production, 60
graphics, 10 MB of images), a cue edit every second, automatic updates off, 50 Takes a run, runs alternating. Press
to ran, ms:

| Build | p50 per run | p95 per run | Longest per run |
|---|---|---|---|
| before, cue edits (3 runs) | 78, 85, 100 | 336, 373, 382 | 405, 443, 564 |
| after, cue edits (3 runs) | 88, 85, 79 | 234, 237, 131 | 291, 321, 372 |
| before, no edits (1 run) | 78 | 94 | 115 |
| after, no edits (1 run) | 84 | 130 | 145 |

With edits, the middle p95 of the three runs fell from 373 to 234 ms. The typical Take is unchanged.

AC-10 is not met yet: it needs edits to cost no more than the spread of the no-edit runs.

## Tests

- AC-3 and AC-4: `scripts/held-records.test.mjs`. AC-13: `scripts/sync-two-tabs.test.mjs` and
  `scripts/sync-production-merge.test.mjs`, unchanged.
- `e2e/cross-tab`, `storage-full`, `rundown-history-storage` and `rundown-history`: 61 passed.
- `e2e/rundown-authoring`, `library`, `library-productions`, `library-bulk` and `account-library`: 47 passed.
- `e2e/shows`: 13 passed.

Not measured: other browsers, a device in use, a library over five times the owner's.
