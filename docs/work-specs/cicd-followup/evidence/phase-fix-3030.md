# fix-3030: publish-guard.spec.ts follows the parts-only publish (0134, 0135)

Scoped quarantine repair during the cicd-followup run (#1967), brief nonce fix-3030-f-61ae, started
2026-12-09. Builder session on branch `claude/plan-cicd-followup-fix-3030`, from `main` at 640c08c.
Issues: #3030 (this cause), #2371 (quarantine incidents), #2768 (stale quarantine).
Row class: **Risky**. It changes what assertions check, to follow a product rule change. No
product code, no migration, no `covers:`, `focus` or `critical:` header line and no selector code
changes.

## What CI recorded

`configured-suite.yml` has failed on every push to `main` since #3033 (0134, merged
2026-12-07T02:22Z) and #3040 (0135). The latest run is 48246376376 on 640c08c: 184 tests, 178
passed, 6 failed (all in this spec, quarantined), and the verdict job fails on "These spec files
skipped: publish-guard.spec.ts". The six failing tests are the automatic-updates tests at :748,
:797, :821, :839, :863 and :882. Each waits about a minute, is retried, and pushes its shard past
the 25-minute global timeout, so the rest of the file never runs and reads as skipped.

## The cause

The product changed and the spec did not follow. That is a faulty test expectation, not a flake
and not a product defect.

1. **0135 (#2670 step 4, #3040).** Automatic updates run only while `auto_publish` and
   `partial_writes` are both on, and an automatic publish never falls back to a whole write. The
   W4 describe turns on `auto_publish` only, so its tests never see an automatic publish.
2. **0134 (#2670 step 3, #3033).** A publish in parts writes `published_head` and
   `published_units`, not `output`. Readers serve the head while its `ver` is `published_ver`, and
   `output` otherwise (0133, as 0134 changed it). The spec reads `control_shows.output` directly
   in `server()`, `sameAsWhole`, the stored boxes, the teammate read and write, and the stale-head
   check. After a publish in parts those reads see an older publication.

## Rules (written before coding)

One line per changed or added assertion, with its source. "Served" means what an output is
served: `control_output_resolve(<output slug>).output`, read with the public key as an output
reads it. It is composed from a current head, else `output` (0133; 0134 dropped the switch from
`control_head_current`).

**Reads**

- **S1** `server()` takes `n`, the cue labels and the graphic keys from the served publication,
  `published` from `published_rev` and `rev` from `documents.rev`. Source: 0133 and 0134 headers;
  `src/control/publishedRead.ts`; #3030 body.
- **S2** The stored boxes (#2532) are the served publication's cues. Source: as S1.
- **S3** `sameAsWhole` (G4 R23) compares the served publication, its stamp included, with what the
  whole path builds for the same record. `panel` and the other columns are still read from the
  row: a publish in parts writes those when their value changes, and they are the publication's
  (0134). Source: G4 R23; 0134 header.
- **S4** The teammate republish in the page reads the publication through `readPublishedOutput`
  (`src/control/publishedRead.ts`) and `published_rev`, not `output`. Source: #3030 body.
- **S5** The issue #779 teammate write is still a whole write. It is now built from the served
  publication, so it carries the publication a teammate sees, not an older `output`. The
  assertion is unchanged: the teammate's saved entries survive this page's next publish. Source:
  #3030 body; G4 section table, "Old page publishes".

**Switches**

- **W1** The W4 describe turns `partial_writes` on in `beforeEach`, beside `production_copies`,
  and off in `afterEach`. Its tests then see automatic publishes again, and every assertion they
  made stays. Outside W4 the switch stays off, so the earlier describes, which write and read
  `output` directly (whole publishes), still read the current publication. Source: 0135; #2670
  step 4; #3030 comments of 2026-12-07.
- **W2** A switch change is seen by an open page only on open or at its next 30 s read
  (`src/components/home/useAutoPublish.ts`, `src/backend/partialWrites.ts`), so every switch change
  inside a test is followed by a reload before the next step depends on it.

**Automatic publishing goes only in parts (0135, #3040)**

- **A1** "a failed publish keeps the save": the failure is made on
  `rpc/control_publish_parts` (500), the only way an automatic publish now writes. It was a
  failing `PATCH control_shows`, which an automatic publish no longer sends. The existing
  assertions stay: "Updating outputs", then "Saved, not on the outputs", the save kept, nothing
  new served, `published_rev` below `rev`, and the next page opened publishes it. Added: no
  `control_shows` PATCH or POST whose body carries `output` from the failing page, and the next
  page's publish goes through `control_publish_parts` with no such write. A write without `output`
  (the revision-only update, `src/control/publishRevision.ts`; the published sources) stays
  allowed: the product rule is that an automatic publish never writes the whole `output`. Source:
  #3040 check 2 (comment on #3030); 0135; `publishRevision.ts` "ONLY IN PARTS".
- **A2** "two publishers finishing in reverse order": the publish held on the wire is the first
  page's `control_publish_parts` call, for the same reason. Every assertion stays. Source: 0135.
- **A3** New test, "with only automatic updates on, a save waits for Publish changes; with parts
  on, it is published in parts". With `auto_publish` on and `partial_writes` off, the page
  reloaded: an edit is saved (`documents.rev` moves) and the panel offers Publish changes
  (`panel-publish-changes`). For `RED_AFTER_MS` + 5 s (25 s) after the save: `production-status`
  never reads "Updating outputs" or "Saved, not on the outputs", and no `control_publish_parts`
  call and no `control_shows` write carrying `output` is made. `published_rev` stays. The window
  is the longest a wrongly running publisher can go before its status line shows it: this page's
  own save starts a publish at once (`autoPublish.ts`, `saved()` runs it), which reads "Updating
  outputs", and a publisher that cannot publish reads red after its second transient failure (at
  its first retry, about 2 s in) or after `RED_AFTER_MS` (20 s). Before the edit the status line
  must no longer read "Updating outputs", since output readiness uses the same words while a change
  prepares (`src/control/readiness.ts`). The status line tells the modes apart; Publish changes
  alone does not (it shows while any save is unpublished). Then `partial_writes` on and a reload:
  the save is published through `control_publish_parts` with no `control_shows` write carrying
  `output`, and the served publication carries it. Source: #3040 check 1 (comment on #3030); 0135;
  `src/control/autoPublish.ts`.
- **A4** (replaced after coding, see "Rules found after coding") W5's cold-reload whole path (#2532): an automatic publish no longer falls back to whole,
  so the whole path is a Publish changes press with automatic updates off (`setAuto(false)`, then
  the cold reload) and `control_publish_parts` answering 503. A press still falls back
  (`src/control/hostedControl.ts`, `publishControlShow`; #3040: "a press is unchanged"). The
  assertion stays: every stored box is kept. Added: the press wrote `control_shows` whole (a
  write carrying `output`). Automatic updates go back on (`setAuto(true)`, then the next cold
  reload) before the next step. Source: #3040; G4 section 4.

**The stale-head check (W5, was "output recomposed from the parts")**

- **H0** The old page's whole write is built from the served publication, with `n` one above the
  served `n`, as S5 builds the teammate's. Built from `output`, which since 0134 holds the S5
  teammate write, it would roll back the cues under an `n` the head already holds: a state the
  product never produces. Source: 0134; #3030 body; `/so` finding 4 on a582d05.
- **H1** After an old page's whole write, the served publication is that write: its `n` and the
  marker it added. A head whose stamp is not `published_ver` is never served. Source: G4 R14; 0134
  header.
- **H2** After the next Publish press, which goes in parts: the served publication no longer
  carries the old page's marker, and `published_head.ver` equals `published_ver`. Source: 0134;
  #2670 step 3 (comment of 2026-12-07T01:46Z).
- **H3** `output` is left as the old page wrote it. It still carries the marker: a publish in parts
  writes the head only and no longer recomposes `output`. This replaces "output recomposed from the
  parts", which 0134 removed on purpose. It is not dropped. G4 R11 ("after any publish `output`
  is the whole inline payload of `published_ver`") describes the design before 0134. Source: 0134
  header; #2670 step 3; #3030 body. G4.md lines 495, 545 and 710 still say otherwise. They are
  corrected in this PR to the 0134 rule, so nobody rebuilds the old assertion.

## Rules found after coding

- **A4, replaced.** The local run of the W5 test on 67ab810 (job j-0012) failed at "whole: every
  stored box kept": the press wrote every box as `null`. That is the product's rule, not a
  defect: only a publish that names the stored stamp it builds on carries stored boxes, and "a
  press does not" (`src/components/home/ProductionPage.tsx`, `appearanceFor`). With the measurer
  held, a press has no box to send. #2532's whole-path box check protected the automatic
  publish's fallback to whole, which 0135 removed. A4 is now: with `control_publish_parts`
  answering 503 after a cold reload, an automatic publish writes nothing whole, reads "Saved, not
  on the outputs" and keeps every stored box; once the parts function answers, the retry lands in
  parts, still with no whole write, and keeps every stored box. Source: 0135; #3040;
  `src/control/publishRevision.ts` "ONLY IN PARTS"; #2532.
- **`published()` lands the output link before its reload.** The local run of the OBS scene test
  (j-0009) failed once with the output page reporting "not available (no-token)": the link the
  helper read back after its reload was empty. The first publish stores the output link on the
  record, and the helper reloaded without waiting for that write (e2e/AGENTS.md, "a spec that
  saves off the UI and then reloads must wait for the disk"). Now it calls `settleDurableWrites`
  before the reload and `awaitDurableReady` after it. The signature matches (an empty
  `production=`); the window was not fault-injected. The re-run (j-0011) passed.

## Regression proof (planned)

Each mutation is a temporary patch, reverted before commit. The updated spec must fail on each:

1. **Automatic publishing falls back to a whole write.** `src/control/publishRevision.ts`, at
   `if (got.kind === 'fallback')`, drops `if (!force) return transient` and falls through to the
   whole write. A1 must fail on a `control_shows` write carrying `output`.
2. **The publisher runs with `partial_writes` off.** `automaticUpdatesOn` (`src/control/autoPublish.ts`)
   ignores the parts switch, and the guard `if (!inParts && !force) return transient` in
   `publishRevision.ts` is removed, so it publishes whole. A3 must fail on the status line or on a
   write carrying `output`. (The first half alone fails only on the status line: the guard stops
   any write. Both are run.)
3. **A reader takes stale `output`.** On the local stack only, `control_head_current` is replaced
   for the run so that it answers false, and readers serve `output`. S1 and H2 must fail. The
   function is put back from 0134 afterwards.
4. **The page reads stale `output`** (optional, for S4). `readPublishedOutput`
   (`src/control/publishedRead.ts`) returns `output` while the head is current. Recorded as caught
   or not caught; S4 is not claimed proven unless it is.

## Rules review

- `/so` Rules-first on a582d05 (session_017SdbwMKwQfF69A2u7yspsa): AGREE WITH CORRECTIONS, grade
  B. Seven findings, all adopted above: mutation 1 retargeted to `publishRevision.ts`; A3 gets the
  status-line assertion and its window restated from `RED_AFTER_MS`; H0 added; A1 and A3 narrowed
  to writes carrying `output`; W2 (a reload after each switch change); W1 states that the switch
  stays off outside W4; G4.md corrected in this PR.
- Delta re-review of the Rules, a582d05..6e99ded (session_017SdbwPZwam3qR3Xs7vu4qy): AGREE,
  grade A. Its notes for the coding step are taken: A3 waits for the status line to settle before
  the edit, and the retry arithmetic above is corrected. The redundant `partial_writes` switch in
  the W5 test is left: W1 makes it a no-op, and it keeps that test's own setup readable.
