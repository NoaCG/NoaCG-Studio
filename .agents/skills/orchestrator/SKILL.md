---
name: orchestrator
description: Run a wave of autonomous work through a time window - the prompt's work, then the backlog in GOALS rank, each row landed through the merge queue, with a short report
---

Read `.agent-workflows/orchestrator.md` (relative to the repo root) now and follow it in full;
it is the canonical procedure, shared with the Claude Code command of the same name. Text after
`$orchestrator` is the owner's prompt and time window.

Codex runs a wave as the procedure's "Local waves" section says: native subagents through the
cloud-delegate procedure, each row in its own worktree with an absolute command working directory.
