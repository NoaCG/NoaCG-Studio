---
name: orchestrator
description: Land the owner's goal and ranked backlog through the merge queue within a time window, then report.
---

Follow `.agent-workflows/orchestrator.md` in full. Text after `$orchestrator` is the goal and window.

- In cloud run the network preflight in `.agent-workflows/cloud-delegate.md` first. If private
  Git access fails, stop before opening a wave. Keep coordination on the owner's machine.
  Public rows can still run remotely with a qualified binding, launcher and return path.
  A listed environment or `--cloud` flag alone is insufficient. Use bounded `wait_threads`
  and read the result for known remote threads where supported.
- For same-machine rows use `git worktree add -b codex/<row> <absolute-path> <SHA>` and `spawn_agent`
  with a fresh brief. Require absolute command directories and a branch, path and SHA receipt.
  Subagents share one machine. Limit by free slots and resources. Record IDs. Use `send_message`
  for active workers, `followup_task` for idle ones or cloud `send_input` where exposed.
  Confirm replies. Use completion messages and bounded `wait_agent` in the active turn.
- Without PR events, check owned PRs together via `gh api` after a minute. Back off to five
  while unchanged, reset on change. Include inline and issue comments and base conflicts.
  For scheduled check-ins choose one owning-thread heartbeat (`automation_update`) or hosted
  `automations.create` one-shot where supported. Record ID, deadline and stop conditions.
  Without proven delivery keep waiting actively. Active waits do not survive restart.
- Use `request_user_input_async` when present. Silence grants nothing. `get_usage_limits`
  measures account-wide use. Without a meter report run and retry counts, never guess spend.
