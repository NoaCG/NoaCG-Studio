# components/background-write-reports-nothing-leaves-failure

Rule: `components/background-write-reports-nothing-leaves-failure`. Recorded 2026-12-22 on `noacg/project-thread-zkirr5` at 8767b64.

Issue #1360. Waiting for every pending write lost a refusal: when a slower write of another document was still pending, the refused one was handed to the app-level notice first, and the wait then answered that everything landed. The production page moved to waiting for its own write (`keptWrite`). In the same change, a background call of `commitDurableWrites()` whose answer nobody read was found to swallow the refusal it claimed.

Why a rule rather than a fix, a mechanism or a check: It restates an existing rule; whether a write reports anything is a judgement no check makes.
