# Old GitHub branches and emptied worktrees clean themselves up

Status: AGREED, 2026-12-17. Extends `docs/work-specs/worktree-lifecycle/spec.md`.

## Why

GitHub deletes a branch when its pull request merges, yet 136 branches had piled up. Only 6 were
merged. The rest came from pull requests closed without merging and from probes that never had one,
and nothing removed those. On the laptop, about 70 worktrees in temp folders had lost their files to a
temp-folder cleaner; each read as thousands of uncommitted deletions, so every sweep kept it.

## Goal

The branch list on GitHub shows live work only, with nobody running a command and no commit lost.

## Non-goals

- Deciding whether unmerged work is good. Product code nobody has decided about is reported, not removed.
- A new scheduled GitHub job. It would spend the CI budget and need write access to the repository,
  and GitHub refuses a workflow's token a ref whose commits change workflow files, as many probes do.
- Expiring the archive. It is invisible in normal use and costs next to nothing.
- Worktrees in `~/.codex/worktrees`, which the Codex app manages.

## Decisions

1. **When a branch goes.** Seven days after its last pull request ended, if nothing was committed or
   pushed since. Otherwise thirty days after the last commit or push. A push counts by itself, so a
   branch restored from the archive is not archived again the next day.
2. **What always stays:** `main`, `agent-toolkit-dist`, recovery checkpoints, a branch with an open
   pull request or that one merges into, a branch checked out in a worktree on this machine, and a
   branch an open issue names.
3. **What needs a person:** a branch due under the thirty-day rule that holds product code (20 or
   more lines, or a binary file) or a spec that `main` does not have, or that cannot be compared with
   `main`. It stays and is listed with the sweep's other open items.
4. **Archive and delete are one atomic push**, leased to the head that was judged, to
   `refs/archive/branches/<name>/<sha>`. GitHub shows that nowhere and a clone does not fetch it.
5. **A failed read stops the run before any deletion**, and the next sweep tries again.
6. **It runs in the existing unattended sweep**, once a day, under the same lock.
7. **An emptied worktree** has at least 90% of its tracked files missing and no other change. It
   may go, with or without a branch, once its commit is in `origin/main` and it has been quiet for
   three days. Whatever is left in it is archived first, as for any other worktree.

## Acceptance

### AC-1: a branch that is due leaves GitHub's branch list, and its exact commit can be restored

Node test with a real bare remote, plus one archive and delete on GitHub itself.

### AC-2: a branch somebody still wants stays

Node test covering every case in decision 2 and the report in decision 3, plus a dry run on the real
repository.

### AC-3: nothing is deleted when GitHub cannot answer, or when the branch moved

Node tests: a failing read, and a branch pushed to after it was judged.

### AC-4: an emptied worktree goes, and one with an unlanded commit or any other change stays

Node tests, plus an assessment of the real repository.
