# Sibambo benchmark — claimable task index

Parent [Sibambo six-phase implementation roadmap](https://github.com/KaisAbiyyi/sibambo/blob/main/docs/BIG-IMPLEMENTATION-PLAN.md) is the **canonical multi-repository DAG** and source of truth for exact complete acceptance criteria. This local index is only the sibambo-benchmark subset, not an alternative roadmap. A task is **unassigned** until an agent explicitly declares `CLAIM SIB-F... ` with its branch, session, base SHA, logical resource locks and expected checks.

## P0 override: Dual-profile Benchmark, Research historical only

[MASTER IMPLEMENTATION PLAN — EVOLUTION-DUAL-PROFILE-001 v1.0](https://github.com/KaisAbiyyi/sibambo/blob/main/docs/implementation-plan/MASTER_IMPLEMENTATION_PLAN_2026-10-21_EVOLUTION-DUAL-PROFILE-001_v1.0.md) is a **PROPOSED** contract for new exports: only Exact/Visual; existing Research files remain labeled legacy-read-only. Do not remove legacy readback tests or silently count old receipts in the future 40-row native matrix. This takes priority over the three-profile active section below.

| P0 task | Scope | Prerequisite | Lock | Gate |
|---|---|---|---|---|
| `SIB-F1L` | Active Exact/Visual admission UI, E1–E4 profiles/provenance, legacy Research compatibility, independent comparisons | F1I contract frozen | `benchmark-profile-admission` | Cloud, eligible cross-repo review |
| `SIB-F1N` | Design/review then implement bounded multi-GiB E1 streaming JSON consumer, independent parsing and real first-frame/memory proof | F1I; F1L admission changes released | `e1-large-input` | PLAN/REVIEW first, then Cloud + Browser |

E1 writer is already **minified streaming JSON**. The browser importer still uses whole-file `File.arrayBuffer()` with a **256 MiB** guard; do not increase the guard without a separately frozen memory/backpressure/renderer contract and real multi-GiB evidence. F1L may run in parallel with F1J/F1K/F1M after their shared interface is frozen; F1N code must not edit F1L's claimed files simultaneously.

| Task | Deliverable | Predecessor tasks | Resource lock |
|---|---|---|---|
| `SIB-F1E` | E1–E4 conversion/profile performance comparison | `SIB-F1B` | `benchmark-evolution` |
| `SIB-F2D` | Editor-generated BOMC roundtrip benchmark and bounds | `SIB-F2A` | `benchmark-editor` |
| `SIB-F3D` | Room topology/opening detection evaluation metrics | `SIB-F3A` | `benchmark-rooms` |
| `SIB-F4C` | Room classification confusion matrix and split reproducibility | `SIB-F4A` | `benchmark-classification` |
| `SIB-F5D` | AI-generated BOMC performance/editability benchmark | `SIB-F5B` | `benchmark-generation` |
| `SIB-F6D` | MCP idempotency/replay/false-result qualification | `SIB-F6B`, `SIB-F6C` | `mcp-house-tests` |

## Claim and parallel rules

A request like `ambil F1G` within sibambo-benchmark means claim `SIB-F1G` after checking GitHub branches/PRs, completed predecessors, conflicting logical resource locks and any existing owner. Other agents must not edit a claimed unit; review-only is okay. GitHub comments/labels are not atomic locks, so conflicting tasks require explicit serialized claim coordination until a fenced controller exists. Push safe intermediate checkpoint commits on a unique task branch, open a draft PR early and label any unpushed Codex VM work as at risk. Interruptions do not automatically transfer write authority.

For a parent unit involving multiple repositories, record SHA and CI for **all four** child repos even if three were unaffected. Shared BOMC/E4 producer/consumer contract changes require a single logical owner and exact-SHA integration. Real SketchUp source SKPs remain local-only and cannot enter Git; human/browser/native acceptance is not replaced by CI. Independent tasks with disjoint contracts can run in parallel as the umbrella plan describes. Dynamic ChatGPT/Codex roles are allowed; no vendor is preassigned. The user's preferred verified noreply attribution remains, while agent execution is transparently recorded in PR/task metadata.
