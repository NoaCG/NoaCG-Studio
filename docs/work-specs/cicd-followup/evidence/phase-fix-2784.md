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

Each line is observable in what `node scripts/e2e-quarantine.mjs close-superseded` prints and does
to the repository's open pull requests, given `main`'s `e2e/quarantine.json` and those PRs.

**The position of a spec.** A store puts one spec in one of three states: quarantined at count n
(`specs[spec].count`), released at count n (`released[spec].count`), or absent. Counts only rise,
and every step goes through `main`: an entry at count n is written from a released count n-1 (or
none), and a release keeps the count. So the steps of one spec are ordered: quarantined 1 <
released 1 < quarantined 2 < released 2 < ... Absent has no position.

- R1. **A bot quarantine PR**, and only one, is a candidate: open, base `main`, head branch in this
  repository named `quarantine/enter-*` or `quarantine/release-*`, opened by a bot account
  (`user.type` is `Bot`), exactly one commit, and that commit changes `e2e/quarantine.json` and no
  other file. Any other PR, a person's PR or a bot branch a person pushed to, is never closed and
  never counts as superseding anything.
- R2. **Its change** is read from the store at its commit's parent and at its head: every spec
  whose state differs between the two, each with its target, the state it has at the head. An
  enter branch's targets are all quarantined and a release branch's all released; a PR whose
  change is empty, whose target is absent, or whose targets do not match its branch kind has an
  unreadable change.
- R3. **Main holds a target** when `main`'s position for that spec is at or past the target's:
  quarantined n is held by quarantined n or anything later; released n by released n or anything
  later. An absent spec on `main` holds nothing. (Departure from the brief's "equals": #2643 is a
  listed case and only "at or past" closes it. A main at or past the step has already been through
  it, so the PR can only repeat a step or undo a later one: a release of count n merged after `main`
  re-entered the spec at n+1 would release an entry that has not earned its passes.)
- R4. **A newer PR supersedes a target** when it is a candidate (R1) with a readable change (R2),
  has a higher number, and its target for the same spec is at or past this one's.
- R5. A candidate PR is **closed** when every target in its change is held by `main` (R3) or
  superseded (R4). One target that is neither keeps the whole PR open.
- R6. The close is a comment and then the close, never a merge and never a branch deletion. The
  comment names, for each target, `main`'s commit SHA that was read and the spec's state there, or
  the newer PR's number.
- R7. **Fail safe.** If `main`'s commit or its store cannot be read, or the open PR list cannot be
  read, nothing is closed. If one PR's commits, files or store versions cannot be read, that PR is
  neither closed nor used to supersede another. A comment that fails leaves the PR open (no close
  without the comment).
- R8. Nothing here writes `e2e/quarantine.json`, opens a PR, or changes which specs are entered or
  released, the release rule (20 passes), the gate, selector code, spec headers or covers lines.
- R9. **Where it runs.** A job in `quarantine.yml` on every push to `main`, after the release job
  (so it sees a release PR that run just opened), whether that job ran or was skipped, with the
  workflow token and `pull-requests: write`. It never fails the workflow's other jobs, and one
  run at a time. An enter PR opened by `ci.yml` or `configured-suite.yml` is swept on the next push
  to `main`.
- R10. **Bounded reads.** One pass makes at most 100 GitHub API calls: it reads at most 15
  candidates (the newest by number) and says so when it skips older ones.
- R11. Replay: against the five cases' stores as they were on `main` when each was closed by hand,
  each of #2633, #2643, #2753, #2830 and #2797 is closed; an open PR whose change `main` does not
  hold (the bot's current open PRs, if any) is not.

## Rules found after coding

(none yet)
