# Editing cost depends on what changed, not on how much is stored

## Problem and authority

The owner's ask of 2026-09-30 ([issue #796](https://github.com/NoaCG/NoaCG-Studio/issues/796)) was a
long-term solution for storing the library. On 2026-12-22 the owner agreed to the direction, asked to
see the plan before it is built, and forwarded an outside review of the first version. This is the
revised plan. The owner approved building it in this order the same day. Converting the owner's own
browser first (step 3) was agreed on 2026-12-25 and done on 2026-12-28. Nobody else's library is converted before
the owner agrees to it.

**Goal.** Editing and operating stay smooth for every production, whatever the size of the library, the
production or its images. The cost of an edit depends on what changed.

Today each kind of document is ONE JSON string under one key (`src/model/durableStore.ts`), so every
edit parses, stringifies and stores all of that kind. [Baseline](evidence/baseline.md), 2026-12-22:

| Today, on a 4-CPU cloud machine | Main thread, one cue edit (p50) | Save confirmed (p50) |
|---|---|---|
| Small library | 4 ms | 6 ms |
| The owner's shape (138 graphics, 13 productions, 27.6M characters) | 66 ms, 107 ms with the page's re-reads | 116 ms |
| One production of 10M characters | 58 ms, 91 ms for a typed save | 123 ms, 220 ms typed |
| Five times the owner's shape | cannot be saved | - |

Three findings changed the plan:

1. **There is a hard ceiling.** Chromium refuses a stored value over 133,169,152 bytes, and text with one
   character outside Latin-1 (a dash, a curly quote) takes two bytes a character. The graphics list
   therefore stops saving at about 66M characters, under four times the owner's 17.6M. Every later save
   of any graphic is then refused. This is a data-safety reason, not only a speed one.
2. **One record per production would not fix #3192.** Its measurement fixture is a single large
   production and nothing else. There, 235 of the 250 ms an edit takes are the parse, the stringify and the
   put of that one production. The first version of this spec would have left that as it is.
3. **The images do not need a store of their own for this.** A cue edit changes no design, so storing
   each production-owned design as its own part already keeps every image out of the edit.

## Design

### In memory: records held parsed, copied without their text

The store holds each record parsed. A read hands out a copy of the objects that shares the text: a
JavaScript string never changes, so an image or a stylesheet is one string however many copies
name it. Every caller still owns what it reads, as today, so nothing it does can reach the store and no
freezing is needed. Reads stay synchronous and no model function changes its signature.

A write compares the record it is given with the one held. Shared text compares at once, so the
comparison costs the number of objects, not the number of characters.

### On disk: a record, and its designs as parts

- A graphic, look, saved video or retired packet is one value. A production is its **body** (everything
  but the designs, with their ids in order) and one value per production-owned graphic.
- A write stores the body if it changed and each part that changed, and deletes the parts that left,
  in ONE transaction. A body that names a part which is missing is reported and never written over.
- Keys live in the existing `kv` store as `<list key>@<account>/<id>` and `.../<graphic id>` (signed out:
  without the account). `DB_VERSION` stays 1, because an older build meeting a newer version falls back to
  an empty library.
- Each body carries a stored revision, bumped by every write. Guarded writes, recovery and other tabs
  compare it instead of comparing the whole text.
- A part belongs to its production alone. The library's copy of a design is a separate record, so a library
  edit cannot reach a production or anything on air, exactly as today.

### On the page: re-read what changed

`spx-data-changed` names the kind and ids it is about. The production page re-reads its own production, and
the graphics library is read for the picker when the picker opens; today every cue edit parses all of it
(`ProductionPage` `pickerLibrary`). An event without ids means "anything", so a missed caller is slow, never
wrong. The open production is always complete in memory, so a Take never waits for loading.

### The prototype

The benchmark times this design on the same data, without the app's write rules (`patchShowChecked`):

| One edit, main thread p50 / p95 | Today | Proposed |
|---|---|---|
| Cue edit, the owner's shape | 66 / 80 ms | 0.2 / 0.3 ms |
| The same, still copying and comparing every list | 66 / 80 ms | 1.4 / 1.9 ms |
| Cue edit, one production of 10M characters | 58 / 65 ms | 0.3 / 0.5 ms |
| Cue edit, one production of 100M characters | cannot be saved | 2.0 / 2.4 ms |
| Graphic rename, the owner's shape | 122 / 137 ms | 0.6 / 0.8 ms |
| Cue edit, ten times the owner's shape | cannot be saved | 0.3 / 0.5 ms |

The real write also runs the freeze checks and the undo history, so these are a floor, not a promise. The undo
history (`rundownSlice`, `structuredClone`) copies text today and moves to the same text-sharing copy.

## Moving to the new format, and back

**Two releases, so going back loses nothing.** The first release reads and writes both formats and converts
nobody. The second turns the conversion on. Undoing the second returns to a build that still reads the
converted library, with every later edit in it. That build can also write a library back to lists.

**Converting one browser:**

1. Never during boot, and never on a page with anything on air. The app opens on the lists as today. One tab,
   holding a Web Lock, copies records in small transactions while idle.
2. The lists stay the truth until the last transaction, which stores what changed meanwhile and the
   marker. A crash, a closed tab or a refusal before that leaves the lists in use, and it is tried again.
3. It starts only when the browser reports room for a second copy.
4. Every write reads the marker inside its own transaction, so a tab that has not heard of the switch
   cannot write a list as if it were still the truth.
5. The lists are kept unwritten for 30 days, then deleted. The first version said "one release", which
   here can be an hour.

**A build older than both releases** (a tab left open, or a rollback further back) still writes the lists. The
marker keeps a digest of each record as it was converted, so a changed list is merged with a known common
version. `updatedAt` alone cannot tell an old copy from an edit:

| Record in the changed list | Record in the new store | Result |
|---|---|---|
| As converted | Anything | Keep the new store's |
| Edited or deleted | As converted | Take the list's |
| Edited | Edited | Keep the new store's, and the list's as a "(conflicted copy)" |
| Deleted | Edited | Keep the edit |
| Edited | Deleted | Keep the edit |
| Missing | Anything | Keep the new store's: a purge is not a delete |

A new build does this when an old tab announces a list write, and at every start.

**No IndexedDB** (or a hydration timeout): the localStorage lists, unchanged.

## What must not change

Every guarantee in `durableStore.ts` keeps its present tests, applied to one record instead of one list:

- accept then confirm, with receipts and claimed failures; `unsettledWrites`, `captureDurableWrites`;
- a refused write rolls back to the last accepted value of what it carried, also when writes overlap and an
  earlier one fails, and never blocks a later save;
- the transaction opens in the same synchronous step as the edit, so an edit made just before a reload lands;
- rebased and conditional writes, cue draft commits and their recovery, all decided inside one transaction;
- account libraries: adopt, switch, sign-out, paused authoring. Adoption moves records and parts too;
- the sync merge rules, merge bases, pending debts and conflict copies; the cloud schema;
- a tab never takes another tab's push for a save made on another device (#3374).

Two tabs on different documents never overwrite each other. Two tabs on the same production keep today's rule:
guarded writes rebase on the stored record, any other later write wins.

## Synchronization

A pass today reads and stringifies the whole library at its start, 84 ms on the owner's shape, 2.5 s after an
edit. It also writes the merge base of a pushed production whole.

- The start of a pass reads ids, `updatedAt` and `deleted` from the held records. "Edited meanwhile" compares
  the stored revision. Looking up one record is a direct read, not a list.
- Each fetched batch is applied when it arrives and then released. Graphics stay at 20 a request.
  Productions and videos go two at a time, which bounds the size without a server change.
- **An interrupted pass** must not turn its own pulls into conflicts. The bookmark still moves only at the end,
  so each batch also records the cloud versions and merge bases it applied. Without that, an edit to a record
  pulled by a pass that died would read as changed on both sides.
- **Another tab's push is not another device's save** ([#3374](https://github.com/NoaCG/NoaCG-Studio/issues/3374),
  fixed in [#3849](https://github.com/NoaCG/NoaCG-Studio/pull/3849), landed 2026-12-22). Tabs share the
  library and the sync record, and their passes can overlap. The rules of that fix stay: a tab notes a version
  before it pushes it, a pass reads the notes after it lists the cloud, and a push that joined a save made
  elsewhere is not noted. This plan touches them in two places:
  - Where another tab pushed a record meanwhile, the pass reads it again from the disk, body and parts in one
    transaction. The held copy may not have heard of that tab's edit yet.
  - What a batch records is merged into the shared sync record, one entry per document, inside a lock. Saving a
    tab's whole copy after each batch would put back older versions of what the other tab has recorded.
- A conflict copy is still written before the pull that replaces its original.
- Merge bases are stored as body and parts, so a push rewrites only what changed.

## The outside review, point by point

| Point | Decision |
|---|---|
| 1. Per-record operations from the start | Agreed for the common paths: cue, production and graphic edits. Converting all whole-list callers first is not needed. Once no text is copied, a whole-list write costs 1.4 ms on the owner's shape and 14 ms at ten times, so the rest move when they are touched. |
| 2. Metadata index, load on demand | Precise changes and by-id reads: now. An index with bodies loaded on demand: only if measured. It would make about 40 synchronous library readers wait. Opening the owner's shape takes 128 ms. Decide in step 5 by the limit there. |
| 2. No accidental mutation | Met by private copies that share text, which is simpler than freezing. |
| 3. One large production | Agreed, and it moves to the front: it is #3192 itself. Designs become parts at once. |
| 3. A shared, deduplicated asset store | Not now. It adds hashing in the save path and a clean-up that could delete an image in use, and no edit gets faster. It would save disk space. |
| 3. Cue records | No. 2,000 cues in one body take 1.2 ms. |
| 4. Migration and cross-tab safety first | Agreed. All of it ships before any library is converted, and the merge uses a common version, not `updatedAt`. |
| 5. Incremental synchronization | Agreed, after the format, with the interruption rule above. |
| 6. Baseline first | Done for the model and storage. The numbers were reproduced (evidence). What is left is listed under step 0. |
| 7. Targets | Taken over with one change. "Less than 10% slower at ten times the library" is below measurement noise at 0.3 ms, so it is an absolute limit (AC-2). |
| 8. Order | Changed: the in-memory part first, because it stores nothing new and can be undone freely. Large productions move from phase 4 to the format itself. |

The smaller speed-up tried for #3192 (keeping the stored text of the unedited productions) is dropped. Three
runs on the measurement production gave a Take p95 of 221, 369 and 362 ms, against 376, 300 and 380 ms without it.

## Steps

Each lands on its own and can be undone on its own.

0. **Baseline.** The benchmark is in `scripts/library-storage-bench.mjs`. Before step 2: two tabs, an edit
   during a pass, a first sign-in's memory, and frames and Takes on the real page with an owner-shaped library.
1. **In memory and on the page.** Held records, text-sharing copies, by-id reads, named changes, the picker's
   read. The stored format does not change. This removes the parses, not the stringify or the put. AC-3, AC-4, AC-13.
2. **Both formats understood, nobody converted.** The new reads and writes, cross-tab, the merge with an older
   build, converting there and back. On only in tests and in a browser that opted in. AC-1, AC-2, AC-5 to AC-9,
   and AC-13 with one tab on each format.
3. **Conversion on for everyone**, at least 7 days after step 2 is live, so few older tabs are left, and after
   the owner's own browser has run on it. AC-10.
4. **Synchronization.** AC-11, AC-12, and AC-13 with passes that overlap between batches.
5. **Measure again and close.** Delete the old lists after 30 days. Consider the metadata index only if opening
   five times the owner's shape takes over 1 s or holds over 500 MB on the benchmark machine; consider a shared
   asset store only if disk use is reported as a problem.

## Acceptance criteria

Counts of characters parsed, stringified and stored are checked by tests, because they do not vary by
machine. Times are judged with the benchmark, against a baseline from the same machine and day.

### AC-1: An edit stores only what changed

A cue edit stores the production's body and no design. A graphic edit stores that graphic. A Node test and
the benchmark's counters check it.

### AC-2: Edits stay fast at every size

For every benchmark shape, including ten times the owner's library and a production of 100M characters, a
cue edit, a typed cue save and a graphic rename take under 8 ms of main thread at p95. Ten times the library
adds at most 2 ms. The small shape is no slower than today.

### AC-3: An edit parses nothing it did not change

No stored document is parsed by an edit, by the page's re-read after it, or by the undo history (Node test).

### AC-4: A caller cannot change the store by accident

Changing anything a read returned leaves later reads and the stored records as they were (Node test).

### AC-5: A refused write rolls back only what it carried

With puts refused, the failed record returns to its last accepted value, others are untouched, the notice
names it and the next save is tried. This covers overlapping writes where the earlier one fails
(e2e/storage-full.spec.ts, e2e/rundown-history-storage.spec.ts extended).

### AC-6: Two tabs keep both edits

Different documents, and guarded edits to different cues of one production, survive in a third tab, also with
the announcement delayed (e2e/cross-tab.spec.ts extended).

### AC-7: An older build beside a newer one loses nothing

Every row of the merge table holds, with an old tab open during and after the conversion, and with a rollback
followed by a roll-forward. No deleted record returns unless it was edited.

### AC-8: An interrupted or refused conversion changes nothing

Closing the tab, a refused put, too little room and a hydration timeout at any point leave a complete library
that opens, and the conversion completes later.

### AC-9: Accounts keep their own records

Adopting the signed-out workspace, switching and signing out show what they show today, before, during and
after conversion (e2e/account-library.spec.ts, e2e/configured/shared-lab-computer.spec.ts green).

### AC-10: A Take is not delayed by edits

On the large fixture with an edit every second, press-to-ran p95 is within the spread of the no-edit runs, at
least 3 runs each, and output frames are not dropped by a save or a pass. This closes #3192.

### AC-11: A first synchronization is bounded by its batch

On the owner's shape, peak memory above the finished library stays under two batches, and the library is stored
about once. The earlier target, peak renderer memory under half of 555 MB, is reported beside it.

### AC-12: An interrupted pass resumes cleanly

A pass stopped after any batch, followed by edits here and elsewhere, ends with no lost edit and no false
"(conflicted copy)" (scripts/sync-*.test.mjs extended).

### AC-13: Two tabs synchronizing at once make no false conflict

With one tab's pass held at each point where the other's can run, also between two batches, a production edited
and pushed by one tab gets no "(conflicted copy)" and its older version never comes back, here or in the cloud. A
real save from another device in the same window still makes the copy. The #3374 tests in
scripts/sync-two-tabs.test.mjs and scripts/sync-production-merge.test.mjs stay unchanged and pass on the lists,
on the new format and with one tab on each; a browser test with two real tabs delays the announcement between them.

## Phase notes

### Step 1, 2026-12-22 ([measurements](evidence/step-1.md))

`src/model/heldRecords.ts` holds each stored list parsed beside its text. The text stays the truth: a held
record is used only for exactly the text it stands for, so rollback, another tab's write, an account change and
the localStorage fallback needed no change in `durableStore.ts`. For step 2:

- **Named changes wait for step 2.** With nothing parsed, re-reading every production after an edit costs one
  copy without text (1.4 ms on the owner's shape in the prototype). The write that knows which record changed arrives with the
  per-record store, so the ids belong there. The page's pickers now re-read the graphics library when it moved,
  not on every cue edit, and not only when they open: "Newer design in library" needs the same read.
- **The browser test of AC-13 waits for step 2** too. Tabs still exchange the same text, so the Node tests cover
  step 1, unchanged.
- An undo or a recovery holds its new list beside the one still in use until its transaction ends. Step 2's
  per-record writes need the same two versions.
- The undo history's limit (20M) counts the text of every step again, though the steps now share it. A
  production of 10M characters therefore keeps one step, as before. Counting shared text once needs a way to
  tell shared from equal text.
- The team outbox is still parsed and written whole on a team edit (not in this plan).

### Step 2, 2026-12-22 ([measurements](evidence/step-2.md))

`src/model/recordStore.ts` is the stored form, one value per record and per design; `durableStore.ts` reads either
form and writes the one it finds. The index of a list being there is what marks it as converted, so nothing else
has to agree. `moveLibrary` converts there and back. A browser opts in
with `noacg-library-format` in localStorage, and since step 3 the server can ask an account's browsers. For step 3:

- **Ten times the library is just over AC-2's limit** (about 9 ms, limit 8). The model's edit functions copy the list of
  records on every edit. Move them to one record at a time, or agree on another limit, before AC-2 is called met.
  (Done, see below.)
- **Named change events were not needed.** Re-reading after an edit costs about 1 ms on the owner's shape.
- **Opening takes about twice as long** as from the text (204 ms against 113 ms), because each record is read on its
  own. The limit in step 5 still decides about an index.
- A conversion starts on Home only, because a production's own pages can have a graphic on air. What an older
  build wrote is taken in on any page, as another tab's write is.
- **Writing back to text had a gap**, worse than first noted here: a tab that still read records and saved in the moment
  it closed could make its one record the whole library. Closed in #5263: the records now stay when a list goes back to
  text and only the index goes, so such a save leaves a whole library, and the text is merged into it.
- **A design taken out of a production stays stored until a page next starts** (#5265). A tab that closed as it saved, before
  it had heard of that, stored the production with a design that was no longer there, and the production did not read.
  The stored productions decide what is removed, never the index, which such a tab may leave incomplete, and no production is
  removed. A tab that closes after another page has started, still without having heard, can do the old harm.
- **An edit made while a merge runs can replace what the merge brings to the same record**, without a copy. It takes an edit
  within a fraction of a second after another tab closed as it saved.
- **The two tabs test found a loss that `main` had too.** When the cloud refused a tab's push because the other tab
  had saved first, the next push was not noted as this browser's own, and the other tab took it for a save from
  another device. Fixed on its own in [#3888](https://github.com/NoaCG/NoaCG-Studio/pull/3888).

### Before step 3, December 2026 ([measurements](evidence/before-step-3.md))

- **AC-2 holds, ten times the library included.** An edit to one production or graphic reads, compares and stores that
  record only (`replaceHeld` in `heldRecords.ts`, `saveOne` in `shows.ts`). It no longer rewrites the others in the shape
  they are read in, so a record from an old build keeps its stored shape until it is edited itself.
- **An edit answers with every production, copied when that list is first read.** `updateShowCue` answers nothing, and the
  page's rundown history takes the one production that changed.
- **An edit to a team production never writes the personal list.** An independent review found that it could put back what
  another tab had just saved, once other edits had stopped bringing every record into shape.
- Creating, deleting and moving productions, and a sync pull, still copy the list. AC-2 does not name them.

### Step 3, the switch (#5262)

`library_form` (migration 0210) answers an account which form its library should have, and `src/backend/libraryForm.ts` follows
it on Home. It lands off. The rules are in #5262. What the owner does by hand, and what it needs first:

- **First** this change and the repairs of #5263 and #5265 have been live for a week, and a move there and back has worked on
  the real site with a test account and in the real Safari.
- **A test account:** the row `library_form` in `system_settings`, `{"form": "records", "share": 0, "accounts": ["<id>"]}`.
  `share` is needed, as a whole number.
- **A group:** the same with a larger `share`. A larger one adds accounts, a smaller one moves nobody back.
- **Everybody back:** `{"form": "text"}`. It reaches a browser when its person next opens Home.
- `library_form_results` counts how the moves went, per day.
- **The site must never go back to a build from before 2026-12-22** (#3895) once anybody is stored by record.
- Signed-out browsers are not asked yet. They come last, as a group of their own.
- One stored value: Chrome 159 stored and read back 280 million characters (measured 2026-12-29; which characters
  was not noted, and some take twice the room), so the
  ceiling above is an older Chrome's. A list that is refused as one text stays by record, whole.

## Not in this plan

Team productions are held in memory and saved to the server. They get the in-memory part (step 1), and their
saving stays as it is. The working slots, small preferences in localStorage, the cloud schema and what synchronizes
do not change.
