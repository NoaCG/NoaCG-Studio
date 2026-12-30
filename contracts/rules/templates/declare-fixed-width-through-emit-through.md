---
v: 1
scope: src/templates/**
kind: rule
fires: contract
status: active
since: 2026-12-29
supersedes: templates/declare-fixed-footprints-through-emit-them
record: contracts/records/templates/2026-12-29-declare-fixed-width-through-emit-through.md
---
Declare a fixed WIDTH through `stageWidth` and emit it through `stageBoxCss` and `stageExtraJs`, including the `--stage-width` marker; never substitute a `min-width` floor. The panel height follows its current words, up to the rows of its own example text; past that the text shrinks, and only at its smallest size, or with more list rows, does the panel grow. Only the panels `stageSteady` names keep their height. Verify with `scripts/footprint-stability-sweep.mjs` and `e2e/stage-fit-determinism.spec.ts`.
