# Fix #2784: the quarantine bot closes its superseded enter and release PRs

Scoped fix in the cicd-followup plan run (run issue #1967), outside its numbered phases. Row
class: Risky (a workflow and the quarantine script, which decide what protection is in the
blocking gate).

## The defect

`scripts/e2e-quarantine.mjs` names each enter or release branch by date and spec set
(`quarantine/enter-<date>-<slug>`, `quarantine/release-<date>-<slug>`) and checks only that one
branch before opening a pull request. When one bot PR waits and another one with the same outcome
lands first (a later day's release, or the same entry from another run), the first stays open,
conflicting with `main`, until a person closes it. Five cases: #2633, #2643, #2753, #2830, #2797.
#2643 is the one where `main` has moved past the PR: it would enter `import-svg-credits` at count
3, and `main` had entered it at count 3 through another PR and then released it at count 3.

## Rules (written before coding)

Each line is observable in what `node scripts/e2e-quarantine.mjs close-obsolete` prints and does
to the repository's open pull requests, given `main`'s `e2e/quarantine.json` and those PRs. The
first draft (12c97830) had a Rules-first `/so`: AGREE WITH CORRECTIONS, B, five findings. This
version answers them (marked /so-n) and folds in the owner's scope additions relayed by the
coordinator on 2026-12-05 (marked owner-n).

**The state of a spec.** A store puts one spec in one of: quarantined at count n
(`specs[spec].count`), released at count n (`released[spec].count`), absent, or unreadable (a
count that is not a positive integer, or the spec in both `specs` and `released`) (/so-5). State
is kind plus count only; `since`, `run` and `last` are not compared (/so-5). Counts only rise and
every step goes through `main`: an entry at count n is written from released n-1 (or absent, for
n = 1) and a release keeps the count. So one spec's steps are ordered: quarantined 1 < released 1 <
quarantined 2 < released 2 < ... (position 2n-1 and 2n). Absent and unreadable have no position.

- R1. **A bot quarantine PR**, and only one, is a candidate: open, base `main`, head branch in this
  repository named `quarantine/enter-*` or `quarantine/release-*`, opened by
  `noacg-automation-ci-prs[bot]` or `github-actions[bot]` (the two logins the bot opens PRs as),
  exactly one commit, that commit's author and committer both the bot identity
  (`41898282+github-actions[bot]@users.noreply.github.com`, `scripts/queue-pr.mjs`) and its one
  parent known, and it changes `e2e/quarantine.json` and no other file (/so-1). Any other PR is
  never closed and never supersedes anything. The branch name only selects candidates; it never
  decides obsolescence (owner-1).
- R2. **Its change** is read from the store at its commit's parent and at its head, never from its
  title, branch name or a comment (owner-1). Every key besides `specs` and `released` must be
  equal on both sides, and every spec whose entries differ must make a step the bot writes: absent
  to quarantined 1, released n-1 to quarantined n, or quarantined n to released n. The change is
  the list of target states at the head. A change that is empty, touches anything else, makes any
  other step, or involves an unreadable state is unreadable, and the PR stays open (owner-2).
- R3. **Main holds a target** when `main`'s position for that spec is at or past the target's.
  An absent or unreadable spec on `main` holds nothing. `main` is read at its current head through
  the API, not at the workflow's commit (/so-2). (Departure from the brief's "equals", agreed by
  the Rules `/so`: #2643 is a listed case and only "at or past" closes it. A bot PR is cut from
  `main` as it stood, so a `main` at or past the PR's step got there after the PR's evidence;
  merging it could only repeat a step or undo a later one, such as releasing an entry re-entered
  at n+1 that has not earned its passes.)
- R4. **Superseded.** A PR whose change has exactly one target is superseded when a candidate
  with a higher number and a readable change has the same target (same spec, kind and count)
  (/so note: equals, not at-or-past). A PR with more than one target is never closed as
  superseded, only when `main` holds every target (owner-2). A PR opened by the App is never
  superseded by one opened by the workflow token (found after coding, see below).
- R5. A candidate PR is **obsolete** when `main` holds every target (R3), or it is superseded
  (R4). Anything else stays open.
- R6. **Re-read before closing** (owner-3). Just before closing, `main`'s head, the PR, and the
  superseding PR are read again. If the PR is no longer open it is left alone. If `main`'s head or
  the PR's head moved, the PR's change and the decision are made again on the fresh reads; if the
  superseding PR is no longer open at the head that was read, it no longer supersedes. Not
  obsolete on the fresh reads: left open.
- R7. **The close** is one comment and then the close, never a merge and never a branch deletion.
  The comment says why the PR is obsolete and links the evidence: for each target, `main`'s commit
  that was read and the spec's state there, or the superseding PR (owner-4). It carries a fixed
  marker.
- R8. **Idempotent** (owner-3, /so-2). A PR that already carries the marker is not commented on
  again: if a person reopened it after the marker (an issue `reopened` event), it is left open for
  good; otherwise (the close failed after the comment) it is closed without a second comment. A
  second run over the same state closes nothing new and posts nothing.
- R9. **Fail safe** (R7 of the first draft). If `main`'s head or its store, or the open PR list,
  cannot be read, nothing is closed. If anything about one PR cannot be read, that PR is neither
  closed nor used to supersede another. A comment that fails leaves the PR open.
- R10. Nothing here writes `e2e/quarantine.json`, opens a PR, or changes which specs are entered
  or released, the release rule (20 passes), the gate, selector code, spec headers or covers lines.
- R11. **Where it runs** (owner-5). A step in `quarantine.yml`'s existing release job, with that
  job's token and permissions (`pull-requests: write` is already there); no new credential or
  permission. The job now runs on every push to `main` (its release step still only when the store
  lists a spec), so an emptied store is still swept, and the sweep runs after the release step so
  it sees a PR that step just opened. It never fails the workflow's other jobs. An enter PR opened
  by `ci.yml` or `configured-suite.yml` is swept on the next push to `main`. (Changed after coding:
  no concurrency group, see below; two overlapping sweeps keep one comment instead.)
- R12. **Bounded reads.** One pass makes at most 100 GitHub API calls; a call past that fails,
  and what it was for stays open. It reads at most 12 candidates (the newest by number) and says
  so when it skips older ones.
- R13. **A bot close reads as "a person said no"** to `alreadyQueued` (/so-4): the same branch
  (same date and spec set) is not proposed again that day. Accepted, not changed (R10): a closed
  PR's change is already on `main` or carried by an open newer PR, and the next day's run uses a
  new branch. (Changed 2026-12-30: for an entry, the no covers only runs created before the close;
  a spec that flakes in a later run the same day is entered on `<branch>-2`. `dock-cards` flaked
  again on 2026-12-29 after its repair and nothing recorded it.)
- R14. **Replay** (/so-3). Against `main`'s store as it was when each was closed by hand (read
  through the API), #2633, #2643, #2753, #2830 and #2797 are each obsolete. Fixed negative cases
  stay open: #2643 against `main` before its competing entry landed (released at 2), and a release
  PR against a `main` that still has the spec quarantined at the same count.

## Rules found after coding

From the `/check` review (8 findings, all confirmed and fixed in one pass):

- A1. A job-level concurrency group would cancel a waiting release job when pushes land close
  together, and a cancelled job concludes the whole Quarantine run `cancelled`, which
  `nightly.yml` reads as "not green" and re-runs its E2E shards. So no group. Instead two
  overlapping sweeps that both post a close comment keep the earliest: after posting, the sweep
  re-reads the comments and deletes its own if an earlier marker comment exists (R8).
- A2. The PR that finally supersedes is the one re-read before the close (R6), whichever it is,
  until one is still open at the head that was read, or none is left.
- A3. A `reopened` event counts only when it is not before the earliest marker comment (R8).
- A4. A PR opened by the App (`noacg-automation-ci-prs[bot]`) is never superseded by one opened
  with the workflow token (`github-actions[bot]`): that PR's CI waits for a person, the App's
  does not.
- A5. `$comment` is not compared in R2: `serializeStore` rewrites it on every bot write, so a
  reworded comment is the bot's own change.
- A6. Comments, events and the open PR list are read across every page of 100, within the budget.
  `gh api` output is read with a 64 MB buffer, since one page of 100 PRs is several MB.
- A7. The release step also requires the `list` job to have succeeded (it used to run when
  `list` failed, because an empty output is not `'[]'`).

From `/simplify`: the bot email comes from `BOT_IDENTITY` (now exported by `scripts/queue-pr.mjs`),
store reads are cached per sha, the open PR list is read before `main` (a push with no bot PR
costs one call), and a PR's commits and files are read two at a time. Skipped, with reasons:
naming branches by outcome instead of date (it changes what a person's close blocks, an owner
decision, and does not close PRs already open); carrying the targets in the PR body (the owner
asked for the decision from the store and the diff, never from a PR's text); sharing helpers with
`scripts/repair-wake.mjs` or `passHistories` (they differ in how they fail, and `passHistories` is
release-rule code this fix must not touch).

## Verification

- `node --test scripts/e2e-quarantine.test.mjs`: 29 pass. The new tests derive from the Rules: a
  reference model of `main`'s history (300 random histories; R3 against "has main's history been
  through this state", which never compares counts), R2 steps, R4 supersession, and a fake GitHub
  for held, superseded, still needed (two negative replays), mixed or unrelated or human changes,
  running twice, a half-finished close, a reopened PR, overlapping sweeps, state that moves
  between read and close (main, PR head, one or two superseding PRs), unreadable state, the call
  budget and pagination.
- Mutations, each one turns the suite red: held as "equals" instead of "at or past" (2 fail);
  no files check; no commit identity check; multi-target supersession; no fresh decision; main
  not re-read; no marker check; no reopen check; reopen time ignored; no overlap dedupe; other
  store keys ignored (2 fail); any `[bot]` login; superseding PR not re-read; a workflow-token PR
  superseding an App PR; `$comment` compared.
- Replay (R14) through the API, reading each PR's own parent and head stores and `main`'s store
  at the first-parent commit before each hand close: #2633 at e0e6395d, #2643 at e0e6395d, #2753
  at ba0886ae, #2830 and #2797 at 48acbc78 are each obsolete; #2643 against its own base 33ec1465
  (released at 2) is not. 24 API calls.
- Live dry run of `closeObsolete` on the repository with writes refused: no bot PR open now,
  nothing closed, 1 API call.
- `npm run gates -- run --changed origin/main`: 190 tests pass, workflow and contract checks ok.
  `npx eslint` on the three scripts: clean.
