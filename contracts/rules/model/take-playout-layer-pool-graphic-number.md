---
v: 1
scope: src/model/shows.ts
kind: invariant
fires: contract
status: active
since: 2026-12-26
supersedes: model/read-pool-graphic-playout-layer-number
record: contracts/records/model/2026-12-26-take-playout-layer-pool-graphic-number.md
---
Take the playout layer of a pool graphic from `graphicLayer`, the NUMBER carried on its own entry, NEVER one derived from its position in the pool: the production page, the show export and the graphics pack all read that number. Two entries may share a layer, so the production page marks a shared layer rather than silently reordering; `layerPeers` alone decides which of the others a Take replaces there.
