---
v: 1
scope: src/components/**
kind: invariant
fires: contract
status: active
since: 2026-12-22
supersedes: components/never-report-save-storage-layer-has
record: contracts/records/components/2026-12-22-surface-reports-save-only-once-storage.md
---
A surface reports a save only once storage has agreed to THAT save: run the write through `keptWrite` (`model/keptWrite.ts`) and await its `kept`, because a model mutator returns when the write is accepted, not when it landed. A flow that CONTINUES on success awaits it BEFORE the next step, or it builds half a thing on a save that did not happen.
