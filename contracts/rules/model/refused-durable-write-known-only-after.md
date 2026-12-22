---
v: 1
scope: src/model/durableStore.ts
kind: invariant
fires: contract
status: active
since: 2026-12-22
supersedes: model/durable-write-confirmed-after-call-returns
record: contracts/records/model/2026-12-22-refused-durable-write-known-only-after.md
---
A refused durable write is known only AFTER the call returns: a caller that branches on it claims the receipts of ITS OWN write (`keptWrite` in `model/keptWrite.ts`), or awaits `commitDurableKey(key)` for every pending edit of a key. Never report one save from `commitDurableWrites()`: it waits for every key, so a slower unrelated write can hide the refusal. An unclaimed failure reaches `App.tsx` as `spx-storage-error`.
