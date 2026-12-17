---
v: 1
scope: benchmarks/**, scripts/short-bench.mjs, scripts/ai-bench.mjs, .agent-workflows/orchestrator.md, .claude/agents/**
kind: rule
fires: contract
status: active
since: 2026-12-15
record: contracts/records/orchestrator/2026-12-15-ask-owner-before-any-bench-test.md
---
Ask the owner before any bench or test round that runs agent sessions on the owner's subscription, and before any use of a Fable model, a judge included; name the run count and the model. When a task needs stronger reasoning, use Opus at high effort.
