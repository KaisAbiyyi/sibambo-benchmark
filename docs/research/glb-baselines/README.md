# SIB-R1-FULL-BENCH-01 — five-way GLB / BOMC baseline preparation

Issue [#19](https://github.com/KaisAbiyyi/sibambo-benchmark/issues/19) · lock `benchmark-glb-baselines` · claim generation 1 · Draft only, no merge.

This directory documents **preparation tooling**. It adds no runtime code, no loader and no UI, and it does not touch PR #18, PR #16 or PR #10. **No measurement in this change is a research result**: every experiment that needs SketchUp, Windows or an architect is `NOT_RUN` until the owner collects it.

## The five conditions

| # | Condition id | What it is | How it is produced |
|---|---|---|---|
| 1 | `glb-standard` | GLB exported by SketchUp from one source SKP | Owner gate: real SketchUp export on Windows; exporter version and every option recorded |
| 2 | `glb-meshopt` | Standard GLB + Meshopt | `convert` on the exact Standard file (pinned glTF-Transform `meshopt` command) |
| 3 | `glb-draco` | Standard GLB + Draco | `convert` on the same Standard file (pinned `draco` command) |
| 4 | `bomc-exact` | BOMC 1.2 Exact | Owner gate: native producer |
| 5 | `bomc-visual` | BOMC 1.2 Visual | Owner gate: native producer |

A Standard GLB is closer to BOMC **Visual** for the rendering use case. It is not declared fidelity-equivalent to BOMC **Exact**. Rendering appearance and the preservation of analytical geometry, identities, scenes, material mappings, metadata and topology are separate gates (`rendering` vs `analyticalPreservation`). The initial 17 paired SKP models are a provisional subset, never a cap (`corpus.provisional` must stay `true`).

## What this change delivers

| Deliverable | Where | Status |
|---|---|---|
| Versioned manifest + strict cross-field validator | `tooling/glb-baselines/src/manifest.ts` | Cloud-READY, tested |
| Generated structural JSON Schema (drift-guarded by a test) | `tooling/glb-baselines/schema/corpus-manifest.v1.schema.json` | Cloud-READY |
| Strict GLB container parser (corrupt/truncated/mismatched files) | `src/glb.ts` | Cloud-READY |
| Pinned `copy`/`meshopt`/`draco` conversion CLI with receipts, logs, resume, fail-closed checks | `src/convert.ts`, `src/cli.ts convert` | Cloud-READY |
| Decoded-geometry measurement (order-insensitive, world space) | `src/geometry.ts` | Cloud-READY |
| Artifact re-hash and lineage verification | `src/verify.ts`, `cli validate --root` | Cloud-READY |
| JSON/CSV evidence with explicit `PASS`/`FAIL`/`NOT_RUN` | `src/evidence.ts`, `cli evidence` | Cloud-READY |
| Seeded randomized trial plan, trial sheet, blinded review sheet and key | `src/plan.ts`, `cli plan` | Cloud-READY |
| Size metrics (raw, gzip-9, brotli-11) | `src/sizes.ts`, `cli sizes` | Cloud-READY |
| Public synthetic fixture + all-NOT_RUN owner template + samples | `src/synthetic-fixture.ts`, `samples/` | Cloud-READY |
| Windows owner protocol | [WINDOWS-PROTOCOL.md](WINDOWS-PROTOCOL.md) | Written; execution is an **owner gate** |
| Real SketchUp GLB exports, native BOMC Exact/Visual, corpus manifest rows | owner machine | **BLOCKED — owner** |
| Controlled cold/warm loading runs on Windows | owner machine | **BLOCKED — owner** |
| Common-viewer measurement harness (GLB decode + render) | not in this change | **BLOCKED — needs owner/follow-up task** (see below) |
| Architect fidelity review | owner/architect | **BLOCKED — owner** |
| Statistical analysis (paired CIs, effect sizes, Pareto) | after data exists | NOT_RUN |

## Run it

Requires Bun 1.4.4 and Node 20+ (the pinned CLI is spawned with `node`).

```bash
cd tooling/glb-baselines
bun install --frozen-lockfile
bunx tsc -p .
bun test
```

```bash
# derive the three controlled files from the exact Standard GLB (write them to a different folder)
bun src/cli.ts convert --standard <standard.glb> --out-dir <derived-dir> --manifest-prefix derived/
# validate the manifest and re-hash every claimed artifact against the artifact root
bun src/cli.ts validate <manifest.json> --root <artifact-root> --measure
# machine-readable evidence
bun src/cli.ts evidence <manifest.json> --out <evidence-dir> --root <artifact-root>
```

`convert` also writes `<stem>.manifest-fragments.json` containing ready-to-paste `glb-meshopt` and `glb-draco` conditions whose `lineage.parentSha256` is the hash of the Standard file that was actually converted.

## Status vocabulary

* `PASS` — the evidence exists and was verified. For a gate, `PASS` requires its condition to be `PASS` too.
* `FAIL` — measured or verified and the property does not hold. A lossy Meshopt/Draco result is a `FAIL` of `decodedGeometry` (**not** a tool error); it is recorded with its measurements.
* `NOT_RUN` — not collected. CSV cells for anything unmeasured are the literal `NOT_RUN`, never `0`, blank or a guess.

## What the validator refuses

Unknown or missing fields; non-lowercase or malformed SHA-256; absolute, drive-letter or `..` paths; a `PASS` row without a `PASS` source SKP identity; a BOMC or GLB row whose `sourceSha256` differs from the family source; a derivative whose parent is not this family's Standard GLB, whose hash equals the Standard hash, or that was derived from another derivative; the wrong or an unrelated compression extension; flags, effective operations, exporter version or exporter options that differ from the declared recipe (mixed options); the generic `optimize` command; texture processing on a compression-only derivative; duplicate families, sources or artifact hashes; a gate `PASS` without a `PASS` artifact; a loading gate `PASS` without five cold and five warm positive trials; and a non-provisional corpus.

A *partial* five-way set is valid input but is reported as `NOT_RUN` (or `FAIL`) with the missing conditions listed and is never counted in `qualifiedFiveWay`. A `public-synthetic` family can validate the GLB toolchain but can never qualify.

## Boundaries kept

No SKP, GLB or BOMC file from a real model is committed or uploaded; the only binaries involved are generated in memory or in a temp directory from public synthetic code. No file under `apps/`, `packages/`, the shared loaders, the dataset or provenance modules was changed. The common-viewer harness is deliberately absent: injecting a GLB loader into the Benchmark application would overlap the separately owned `benchmark-simple-ui` lock (PR #18).
