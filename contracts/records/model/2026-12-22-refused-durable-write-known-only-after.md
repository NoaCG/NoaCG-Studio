# model/refused-durable-write-known-only-after

Rule: `model/refused-durable-write-known-only-after`. Recorded 2026-12-22 on `noacg/project-thread-zkirr5` at 8767b64.

Issue #1360. Waiting for every pending write lost a refusal: when a slower write of another document was still pending, the refused one was handed to the app-level notice first, and the wait then answered that everything landed. The production page moved to waiting for its own write (`keptWrite`).

Why a rule rather than a fix, a mechanism or a check: It restates an existing rule with the right way to claim; the specs prove the mechanism, not that a new caller uses it.
