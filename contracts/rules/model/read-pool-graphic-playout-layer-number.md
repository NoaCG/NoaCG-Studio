---
v: 1
scope: src/model/shows.ts
kind: invariant
fires: contract
status: retired
since: 2026-12-26
supersedes: model/air-pool-graphic-layer-number-carried
record: contracts/records/model/2026-12-26-read-pool-graphic-playout-layer-number.md
---
Read a pool graphic's playout layer with `graphicLayer`, the NUMBER carried on its own entry, NEVER one derived from its position in the pool: the production page, the show export and the graphics pack all read that number. Two entries may share a layer, so the production page marks a shared layer rather than silently reordering; `packageLayerPeers` alone decides what a Take does to the others there.
