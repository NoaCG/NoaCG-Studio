---
v: 1
scope: src/components/**
kind: rule
fires: contract
status: active
since: 2026-12-22
supersedes: components/background-write-reports-nothing-may-skip
record: contracts/records/components/2026-12-22-background-write-reports-nothing-leaves-failure.md
---
A background write that reports nothing leaves its failure unclaimed, because the app-level dialog already announces it. Never call `commitDurableWrites` or claim a receipt there and drop the answer: that swallows the refusal. Awaiting it in an autosave also delays the next edit.
