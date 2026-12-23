# components/surface-reports-save-only-once-storage

Rule: `components/surface-reports-save-only-once-storage`. Recorded 2026-12-22 on `noacg/project-thread-zkirr5` at 8767b64.

Issue #1360. Waiting for every pending write lost a refusal: when a slower write of another document was still pending, the refused one was handed to the app-level notice first, and the wait then answered that everything landed. The production page moved to waiting for its own write (`keptWrite`).

Why a rule rather than a fix, a mechanism or a check: It restates an existing rule with the right way to claim; no check can tell which outcome a surface reports.
