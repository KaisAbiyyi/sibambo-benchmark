# SIB-F3D — Independent room/opening metric baseline

**Gate:** Cloud-only evaluator and **synthetic label regression**, not real detector accuracy.
**Source:** [Rooms F3A PR #15](https://github.com/KaisAbiyyi/sibambo-rooms/pull/15), accepted Rooms commit `6bc1e1f0d9533be5215b83fe47ce2d71ff4d3e15`.
**Detector source pinned by F3A:** `33185ca80ede186f8a7a0298dde07bd5e3cf5d7a`.
**Evaluation ownership:** Benchmark; lock `benchmark-rooms`.

## Scope, provenance, and boundaries

`tooling/room-metrics/upstream/` contains **verbatim frozen** F3A contract and synthetic dataset from the accepted Rooms commit. Upstream Git blob SHAs are `d4dfedf8db36ad20b0548eb218fe333e95c57650` and `19dcd32e84bb4a647c437afa2fc19165ae6f3919` respectively. The regression suite reconstructs each Git blob SHA from local bytes; altering an upstream fixture or validator intentionally breaks CI, even if synthetic label totals remain the same.

The evaluation algorithm, counts, rates, split aggregation and failure taxonomy in `tooling/room-metrics/evaluate.ts` are independent **Benchmark-owned code**. F3A's frozen validator is used for strict input admission, including source SHA, provenance, levels, geometry, opening adjacency, unique truth match, exact expected misses and split disjointness. No dependency on a live Rooms runtime, UI, network or owner/private model. No production Benchmark loader, visual dataset, renderer, or provenance catalogue is modified.

F3A observations are **manually designed** (`observationOrigin: synthetic-simulation`); a label of TP does **not** mean current detector inference found a room. All reported figures are QA instrumentation sanity/regression results, not real-world precision, recall, product quality, throughput, or acceptance. For the latter, F3B/F3C detector results, source-matched real/annotated models, human review and F3F gates remain necessary.

## Definitions

For each domain independently (rooms vs openings), only **confirmed** truth is eligible for TP/FN. An observation labeled `TP` must map exactly one confirmed truth **on the same level**; duplicate mappings are invalid. `FP` observations contribute FP. `FN` equals the exact set of unmatched confirmed truth IDs (checked by F3A contract). Ambiguous and ignored observations, and ambiguous/excluded ground truths, have separate counters, **never silently enter denominators**.

- Precision = TP / (TP + FP).
- Recall = TP / (TP + FN).
- F1 = 2TP / (2TP + FP + FN).
- If a denominator is zero, corresponding rate = `null`, never assumed 0 or 100%. The no-room negative fixture contributes false positives when labeled, but never fictitious true negatives.
- Each development/holdout/overall score is **micro-aggregated counts before computing rates**. Never average per-case rates or opening and room counts.
- Failure categories F3A-01…08 annotate fixtures and may **overlap**. Their rows are useful per-hazard diagnostics; do not sum across tags.
- F3A observations do not score opening type, interior/exterior semantic correctness, face coverage, matching geometry, IoU or seven-point measurement; those are outside this suite.

## Frozen regression expectations

| Case | Split | Rooms TP/FP/FN | Openings TP/FP/FN | Special handling |
| --- | --- | --- | --- | --- |
| courtyard-inner-ring | holdout | 0/1/1 | 0/0/0 | One ambiguous room truth; one ambiguous room prediction; one ambiguous opening truth/prediction |
| level-overlap | development | 1/1/1 | 1/0/1 | Wrong-storey phantom FP; upper-storey FN |
| no-room-negative | development | 0/1/0 | 0/1/0 | Negative-only fixture; no invented TN |
| wall-near-closed | development | 1/1/1 | 1/0/0 | Gap phantom FP; missed neighbor room |

**Overall:** Rooms 2/4/3 → precision 0.333333, recall 0.4, F1 0.363636; openings 2/1/1 → precision 0.666667, recall 0.666667, F1 0.666667. These intentionally low synthetic baseline numbers are **not a benchmark ranking**.

**Development:** Rooms 2/3/2; openings 2/1/1.
**Holdout:** Rooms 0/1/1; openings 0/0/0 (rates `null`).

## Reproduction and explicit gates

From a complete cloud checkout of `KaisAbiyyi/sibambo-benchmark`:

```sh
bun install --frozen-lockfile
bun test ./tooling/room-metrics
bun tooling/room-metrics/print-baseline.ts
bun run check
bun run build
```

CI: `.github/workflows/sib-f3d-room-metrics.yml` runs these cloud steps on scoped PRs and main changes. JSON output is deterministically sorted by fixture ID, carries source/contract provenance and caveats, and intentionally contains no raw SKP or other private files. Regression tests fail closed on source blob drift, split leakage, incorrect FN, wrong-level/double-linked TP, malformed opening geometry, and source/provenance mismatch.

**Not validated here:** F3B/F3C final detector behavior; real/native/private SketchUp test corpus; owner model annotation and human acceptance; spatial IoU against real footage; door/window detection precision; deployed app state. All are `NOT_RUN`; no promotion to `certified=true` or F3F PASS. Final CI and implementor self-review must be attached to the exact Benchmark PR head before considering a cloud-scope merge.
