# Sibambo benchmark — claimable task index

Parent [Sibambo six-phase implementation roadmap](https://github.com/KaisAbiyyi/sibambo/blob/main/docs/BIG-IMPLEMENTATION-PLAN.md) is the **canonical multi-repository DAG** and source of truth for exact complete acceptance criteria. This local index is only the sibambo-benchmark subset, not an alternative roadmap. A task is **unassigned** until an agent explicitly declares `CLAIM SIB-F... ` with its branch, session, base SHA, logical resource locks and expected checks.

## P0 override v2.0: E2/E3/E4 dual-profile Benchmark, E1/Research historical only

[MASTER IMPLEMENTATION PLAN — EVOLUTION-DUAL-PROFILE-001 v2.0](https://github.com/KaisAbiyyi/sibambo/blob/main/docs/implementation-plan/MASTER_IMPLEMENTATION_PLAN_2026-10-21_EVOLUTION-DUAL-PROFILE-001_v2.0.md) is the **PROPOSED** new product contract: **E2/E3/E4 × Exact/Visual only**. E1 and Research remain historical read-only and excluded from the new 30-row corpus; old provenance and fixtures must remain accessible. This P0 override supersedes the active E1–E4 performance task wording below without erasing past evidence.

| P0 task | Scope | Prerequisite | Lock | Gate |
|---|---|---|---|---|
| `SIB-F1L` | Active **E2/E3/E4 × Exact/Visual** admission, legacy E1/Research read support, three-format size+perf/quality comparison | F1I contract frozen | `benchmark-profile-admission` | Cloud, eligible cross-repo review |
| `SIB-F1N` | **CANCELLED** — retire the multi-GiB E1 streaming browser development; retain existing bounded legacy reader | none | none | Not claimable |

The E1 historical writer was already **minified streaming JSON**; its huge world-space expansion motivated retirement, not E1 pretty printing. Keep its legacy browser `File.arrayBuffer()` **256 MiB** guard unchanged; no 10 GiB E1 import project. F1L can proceed in parallel with F1J/F1K/F1M after the shared profile/format interface is frozen and resource ownership remains disjoint. E4 benchmark controls on older `70109a21…` versus newer E2/E3 on `de4f463f…` must be clearly tagged as **mixed-runtime illustrative**, never paired speedup proof.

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

## F1I contract checkpoint and user execution override

[Dual-profile v2 contract](contracts/evolution-dual-profile-v2.md) and [machine-readable pins](contracts/evolution-dual-profile-v2.json) define the six target choices and historical-read boundary. F1I documentation contract is FROZEN_REVIEWED; no runtime migration is implied. F1J is **HOLD BY USER**. F1K proceeds only with isolated proof tooling until Rooms resource release; its native acceptance also waits F1J. [Coordination record](https://github.com/KaisAbiyyi/sibambo/issues/2).

## SIB-F1L execution authorization — 2026-10-21

The latest owner instruction supersedes the historical F1J HOLD above: defer further F1K work, perform feasible F1J source migration, then F1L/F1M. Frozen F1I contract files remain unchanged as historical pins. F1L is CLAIMED by Codex (session `sib-f1jlm-20261021`, generation 1), branch `codex/sib-f1l-dual-profile-20261021`, base `94abe04b8f3917d5e0eb6e3aa0f521174bfc66f5`, lock `benchmark-profile-admission`; coordinator claim [benchmark issue #4](https://github.com/KaisAbiyyi/sibambo-benchmark/issues/4). See [execution receipt](receipts/SIB-F1L-2026-10-21.md). Native/browser/human qualification remains separate from source migration.
