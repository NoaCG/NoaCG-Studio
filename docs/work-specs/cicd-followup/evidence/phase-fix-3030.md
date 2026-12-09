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
  made stays. Source: 0135; #2670 step 4; #3030 comments of 2026-12-07.

**Automatic publishing goes only in parts (0135, #3040)**

- **A1** "a failed publish keeps the save": the failure is made on
  `rpc/control_publish_parts` (500), the only way an automatic publish now writes. It was a
  failing `PATCH control_shows`, which an automatic publish no longer sends. The existing
  assertions stay: "Updating outputs", then "Saved, not on the outputs", the save kept, nothing
  new served, `published_rev` below `rev`, and the next page opened publishes it. Added: no
  `control_shows` write (PATCH or POST) from the failing page, and the next page's publish goes
  through `control_publish_parts` with no `control_shows` write. Source: #3040 check 2 (comment on
  #3030).
- **A2** "two publishers finishing in reverse order": the publish held on the wire is the first
  page's `control_publish_parts` call, for the same reason. Every assertion stays. Source: 0135.
- **A3** New test, "with only automatic updates on, a save waits for Publish changes; with parts
  on, it is published in parts". With `auto_publish` on and `partial_writes` off: an edit is
  saved (`documents.rev` moves), the panel offers Publish changes (`panel-publish-changes`), and
  no `control_shows` write and no `control_publish_parts` call follows within
  `OTHERS_GRACE_MS` + 5 s (25 s). That window is the longest an active publisher waits before it
  publishes a known save (`src/control/autoPublish.ts`), so a publisher that wrongly runs
  publishes inside it. `published_rev` stays. Then `partial_writes` on and a reload: the save is
  published through `control_publish_parts` with no `control_shows` write, and the served
  publication carries it. Source: #3040 check 1 (comment on #3030); 0135.
- **A4** W5's cold-reload whole path (#2532): an automatic publish no longer falls back to whole,
  so the whole path is a Publish changes press with automatic updates off and
  `control_publish_parts` answering 503. A press still falls back
  (`src/control/hostedControl.ts`, `publishControlShow`; #3040: "a press is unchanged"). The
  assertion stays: every stored box is kept. Added: the press wrote `control_shows` whole.
  Automatic updates go back on before the next step. Source: #3040; G4 section 4.

**The stale-head check (W5, was "output recomposed from the parts")**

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
  header; #2670 step 3; #3030 body.

## Regression proof (planned)

Each mutation is a temporary source patch, reverted before commit. The updated spec must fail on
each:

1. Automatic publishing falls back to a whole write (`publishControlShow` writes whole when parts
   fail during an automatic publish): A1 fails on the `control_shows` write.
2. The publisher runs with `partial_writes` off (`automaticUpdatesOn` ignores the parts switch):
   A3 fails on the `control_publish_parts` call or `control_shows` write inside the window.
3. A reader takes stale `output`: on the local stack only, `control_head_current` is replaced for
   the run so that it answers false, and readers serve `output`. S1 and H2 must fail. The
   function is put back from 0134 afterwards.
