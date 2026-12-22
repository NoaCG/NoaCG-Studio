# Baseline, 2026-12-22

Code: `main` at 3abdc7b9. Synthetic data only. Machine: a cloud container with 4 CPUs, headless
Chromium, one browser job at a time.

## Model and storage

    node scripts/library-storage-bench.mjs --shapes small,owner,one-large --samples 20
    node scripts/library-storage-bench.mjs --shapes one-large-no-images,many-cues,team --samples 20
    node scripts/library-storage-bench.mjs --shapes library-5x,library-10x,one-large-10x --samples 8

The script bundles the app's own model and storage modules, loads them in a blank page and edits through
them. It does not include React, playout or the network. "On the page" adds the re-reads the production page
makes on a change. "Typed" runs the model steps of a typed cue save. Times are ms, p50 / p95. "Parsed" and "stored"
are millions of characters for one edit.

| Shape (graphics + productions, M characters) | Edit | Main thread | Confirmed | Parsed | Stored |
|---|---|---|---|---|---|
| small (0.6 + 0.3) | cue | 3.5 / 4.5 | 6.4 / 7.4 | 0.3 | 0.3 |
| | cue, on the page | 5.2 / 5.9 | 5.9 / 7.4 | 1.3 | 0.3 |
| | typed | 4.5 / 5.6 | 10.7 / 12.6 | 1.0 | 0.3 |
| | graphic rename | 4.4 / 5.7 | 7.6 / 9.8 | 0.6 | 0.6 |
| owner (17.6 + 10) | cue | 66.3 / 80.0 | 116 / 128 | 10 | 10 |
| | cue, on the page | 106.8 / 120.7 | 110 / 124 | 37.6 | 10 |
| | typed | 69.6 / 73.1 | 190 / 200 | 30 | 10 |
| | graphic rename | 121.9 / 137.1 | 195 / 213 | 17.6 | 17.6 |
| one-large (0 + 10) | cue | 58.2 / 64.7 | 123 / 148 | 10 | 10 |
| | cue, on the page | 69.4 / 74.4 | 119 / 128 | 20.1 | 10 |
| | typed | 91.3 / 96.7 | 220 / 236 | 30.1 | 10 |
| one-large-no-images (0 + 2.4) | cue | 21.2 / 23.8 | 30 / 33 | 2.4 | 2.4 |
| | typed | 30.7 / 36.6 | 56 / 63 | 7.1 | 2.4 |
| many-cues, 2,000 (0 + 0.9) | cue | 9.9 / 11.9 | 16 / 17 | 0.9 | 0.9 |
| | typed | 15.4 / 18.2 | 28 / 33 | 2.8 | 0.9 |
| team (10, in memory) | cue | 55.3 / 62.3 | not stored | 20.1 | 0 |
| | typed | 111.9 / 126.4 | not stored | 30.1 | 0 |
| library-5x, library-10x, one-large-10x | any | not saved | - | - | - |

Opening the store, the read at the start of a sync pass, and memory held after a collection: small 13 ms, 3 ms,
5 MB; owner 128 ms, 84 ms, 87 MB; one-large 53 ms, 38 ms, 52 MB.

The proposed design on the same data (the script's "proposed" rows; no write rules, freeze checks or undo):

| Shape | Cue edit | Every list copied and compared | Graphic rename |
|---|---|---|---|
| small | 0.2 / 0.3 | 0.3 / 0.4 | 0.8 / 0.9 |
| owner | 0.2 / 0.3 | 1.4 / 1.9 | 0.6 / 0.8 |
| one-large | 0.3 / 0.5 | 0.4 / 0.5 | - |
| many-cues | 1.2 / 1.4 | 1.3 / 1.8 | - |
| library-5x | 0.3 / 0.3 | 4.5 / 5.8 | 0.5 / 0.7 |
| library-10x | 0.3 / 0.5 | 13.9 / 16.9 | 0.5 / 0.9 |
| one-large-10x | 2.0 / 2.4 | 3.4 / 4.4 | - |

## The size limit

One put of a long string in the same Chromium:

| Value | Result |
|---|---|
| 120M characters, ASCII | saved |
| 140M characters, ASCII | `UnknownError: The serialized keys and/or value are too large (size=146800681 bytes, max=133169152 bytes)` |
| 60M characters, one of them a dash | saved |
| 70M characters, one of them a dash | the same error |

(M here is 1,048,576.) The app reports it as "Your work could not be saved to browser storage". Other
browsers were not tested.

## The outside review's numbers

Its data and machine are not known here. An earlier run of this script on ASCII-only text is the closest match:

| Main thread, one edit | Review | Here, ASCII | Here, with dashes |
|---|---|---|---|
| Rename, small library | 0.4 ms | 2.4 ms | 4.4 ms |
| Rename, 138 graphics | 35-42 ms | 73 ms | 122 ms |
| Cue, small production | 1.4 ms | 1.9 ms | 3.5 ms |
| Cue, 13 productions | 16-20 ms | 38 ms | 66 ms |
| Cue, one large production | 19-23 ms | 32 ms | 58 ms |
| Confirmed, large cases | 44-59 ms | 59-106 ms | 116-195 ms |

The pattern is confirmed: cost follows the stored size. Here it is about twice as slow, except the small rename, which is
further off. Real text about doubles it again, because of the two bytes a character.

## On the real production page

`e2e/configured/measure`, test `autopublish`: production build, local stack, large fixture (one production,
60 graphics, 10 MB of images), an edit every second, automatic updates off, 50 Takes a run. Press to ran, ms:

| Build | p50 per run | p95 per run |
|---|---|---|
| main, no edits (2 runs) | 74, 80 | 102, 108 |
| main, cue edits (3 runs) | 88, 95, 92 | 376, 300, 380 |
| main with the dropped speed-up, cue edits (3 runs) | 90, 91, 87 | 221, 369, 362 |

A CPU profile of the second main run with edits: 86 busy stretches over 120 ms, 250 ms on average. Of that, reading the
list is 108 ms, saving it 71 ms (mostly the stringify), the IndexedDB put 55 ms and garbage collection 13 ms. The edit loop
adds one read of its own that a person's edit does not have. The third no-edit run was not made.

## Not measured yet

Frames, two tabs, an edit during a pass, a first sign-in's memory, other browsers and the owner's own computer.
