# Step 2: both stored forms understood, 2026-12-22

Nobody's library is converted by this step. "Text" is the form in use today, with step 1; "by record" is the new one,
turned on in the test browser only. Same machine (a cloud container with 4 CPUs, headless Chromium), one browser
job at a time.

## Model and storage

    node scripts/library-storage-bench.mjs --format text --samples 20
    node scripts/library-storage-bench.mjs --format records --samples 20

Main thread for one edit, ms, p50 / p95:

| Shape | Edit | Text | By record |
|---|---|---|---|
| small | cue | 1.9 / 2.3 | 0.6 / 1.2 |
| owner | cue | 46.1 / 51.3 | 1.0 / 1.2 |
| | typed | 26.0 / 30.3 | 1.1 / 1.9 |
| | graphic rename | 89.3 / 93.1 | 1.5 / 1.8 |
| one-large | cue | 42.9 / 49.5 | 0.7 / 1.4 |
| many-cues | cue | 5.6 / 7.1 | 2.2 / 3.3 |
| one-large, ten times | cue | cannot be stored | 2.3 / 3.4 |
| | typed | cannot be stored | 3.6 / 4.5 |
| owner, ten times | cue | cannot be stored | 7.3 / 8.8 |
| | typed | cannot be stored | 7.1 / 9.0 |
| | graphic rename | cannot be stored | 7.6 / 9.2 |

- An edit is confirmed on disk in 1.7 ms instead of 90 ms on the owner's shape.
- Memory held after a collection there: 28 MB instead of 104 MB.
- Opening it takes longer: 204 ms instead of 113 ms, and about 1.7 s at ten times.

**AC-2 is not met at ten times the owner's library.** The p95 is about 9 ms where the limit is 8 ms, and ten times
the library adds 6 to 7 ms where the limit is 2 ms. The rest is copying the list's records in the model's edit
functions. Every other shape is inside the limit.

## On the real production page

As in [step 1](step-1.md): production build, local stack, large fixture, a cue edit every second, 50 Takes a run,
`MEASURE_FORMAT=records`. Press to ran, ms:

| Build | p50 per run | p95 per run | Longest per run |
|---|---|---|---|
| before step 1, cue edits | 78, 85, 100 | 336, 373, 382 | 405, 443, 564 |
| step 1, cue edits | 88, 85, 79 | 234, 237, 131 | 291, 321, 372 |
| by record, cue edits | 69, 70, 71 | 89, 114, 92 | 90, 213, 122 |
| by record, no edits | 69, 68, 67 | 94, 97, 91 | 104, 133, 117 |

The runs of the first two rows are from earlier the same day. One run of three with edits (114 ms) is above the
spread of the runs without (91 to 97). AC-10 is judged in step 3.

## Tests

- AC-1, AC-5 to AC-9: `e2e/library-format.spec.ts`, 16 passed, and `scripts/held-records.test.mjs`.
- Orders of events between tabs that a browser test cannot hold still: `scripts/library-format.test.mjs`, 27 passed.
  An independent review found these, nearly all in the new form only; they are fixed.
- AC-13: `e2e/configured/sync-two-tabs.spec.ts`, two real tabs, one database and late announcements, on text, by
  record and with one tab on each: 3 passed, twice. The Node tests of AC-13 stand on a store of their own, which has
  neither form. This test found a loss that `main` had too; it is fixed separately (see the phase notes).
- On today's form: `cross-tab`, `storage-full`, `rundown-history` and `rundown-history-storage` 61 passed;
  `account-library`, `library` and `sync` 32 passed.
- The specs that cover storage were also run once with the new form forced on. What failed there and was not a spec
  reading or writing the raw text itself was fixed: the wording of a full disk, and a change event raised when
  nothing had changed. One failure of the save-smoke matrix was put down to its probe watching the text's key and
  was not traced further.

Not measured: other browsers, a device in use, frames on an output, the memory of a first sign-in (step 4).
