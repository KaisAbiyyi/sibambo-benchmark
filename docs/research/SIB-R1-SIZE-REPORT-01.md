# SIB-R1-SIZE-REPORT-01 — BOMC file-size research

**As-of:** 2026-10-27 (Asia/Jakarta)  
**Task:** [Notion](https://app.notion.com/p/406c4a6aaf738112a39ae77bb4f54af2) · [GitHub claim #11](https://github.com/KaisAbiyyi/sibambo-benchmark/issues/11)  
**Scope:** additive read-only report and [21-row receipt inventory](SIB-R1-SIZE-REPORT-01-receipt-inventory.csv) in Sibambo Benchmark. No changes to F1L, exporter, RBZ, native host, Editor or Rooms.

> **Scoped verdict (CLOUD REPORT): PASS for independently reviewed documentation, citations, and arithmetic; eligible for report-only merge without any local `D:` file audit.** The 18 historical receipts remain **PROVISIONAL**, the 3 published native size observations remain **OWNER_ATTESTED**, and all 21 inventory rows retain `cloud_rehashed=no`. Independent original-file SHA/provenance qualification is a separate downstream Local Gate, **NOT RUN** here; this report does not certify native export speed, fidelity, F1O, universal E4 superiority or the product (`certified=false`).

## Findings

1. Owner-published actual SketchUp E4 BOMC Exact candidate010: **RUMAH Y** 41,785,434 B SKP vs 34,496,021 B BOMC (**17.4449% less**); **RUMAH I** 38,999,997 B SKP vs 28,726,721 B BOMC (**26.3417% less**).
2. Actual native candidate013 **RUMAH I**: 28,218,569 B BOMC (**27.6447% below** original 38,999,997 B SKP), saving another **508,152 B** versus candidate012/010's identical I output. However candidate013 native elapsed, Fiber responsiveness and heartbeat **FAIL unchanged gates**, and fresh full consumer material/pixel/source UV validation has not been signed.
3. A historical same-producer-source **reported ledger** shows E4 as the smallest output in all six comparable model/profile groups (3 models × Exact/Visual across three formats). Its original private D: ledger and each artifact/source digest are **not available for independent cloud rehash**. Therefore those figures are not yet independently admitted size evidence and cannot certify universal E4 superiority.
4. This is **size research only**. Export elapsed compares E2, E3 and E4 **against each other**, for identical model/host/runtime and repeated conditions; **NOT against the time to save/export SKP in SketchUp**. Browser loading/runtime CPU/GPU/RAM is a separate optional study.

### Definitions and method

| Physical engine ID | Display alias | Actual format | Active profiles |
|---|---|---|---|
| E2 | E1 | Canonical JSON v3.1 + Gzip | Exact, Visual |
| E3 | E2 | CleanPKG v1.1 | Exact, Visual |
| E4 (slot 4) | E3 | BOMC v1.2 | Exact, Visual |

Retired E1/Research records are historical **read-only**; engine numbers and wire profile enums are not renumbered. Values are **whole-file bytes**; 1 MiB = 1,048,576 B. Compare only identical model/source/profile and matched producer/runtime where claimed. No across-host speed or size ranking is admitted.

**SKP savings % = 100 × (SKP_bytes − BOMC_bytes) / SKP_bytes.**  
**E4 savings vs other Evolution % = 100 × (comparator_bytes − E4_bytes) / comparator_bytes.**  
Missing values or SHA evidence are **unknown**, never zero or implicitly PASS.

## A. Owner-native SKP vs BOMC Exact

| Model / native runtime | SKP B | BOMC B | Saved B | Saved % | Source SKP SHA-256 | BOMC SHA-256 |
|---|---:|---:|---:|---:|---|---|
| Y / candidate010 | 41,785,434 | 34,496,021 | 7,289,413 | 17.4449% | 5291179e1f4eac5ebf6b5eedc66135469a913f8df6a6d5a28238f497c75af119 | 61b2699ed01b928fccce551f00e04ca1bd9387b315fffb209303e1ec4d03dac8 |
| I / candidate010 | 38,999,997 | 28,726,721 | 10,273,276 | 26.3417% | 5bca2df092a6c28eca87eaf18584ab7b7519117ebd1dcb5e5c5faee8d77f10d2 | f5bae9da30799fb1af25df6f607005fac03946be0b1489b39580386d90c0e4a6 |
| I / candidate013 | 38,999,997 | 28,218,569 | 10,781,428 | 27.6447% | 5bca2df092a6c28eca87eaf18584ab7b7519117ebd1dcb5e5c5faee8d77f10d2 | 83268a986ba07ef75b908762b720a06ccbea11aec6387e18f5b928af8f905869 |

**Producer/runtime provenance:**

- 010: SketchUp 2026 (reported 26.2.243) Windows native owner runtime; loaded E4 source-tree SHA-256 **97c37330511d18b95ac3f41735aaeb21a4872250cdecf2e42d618ae0a96cbdfe**; RBZ SHA-256 **ef918b314f685e8b089280c449636f44bc9956888e8de2b1f5bf69f34513dd6d**; reported installed 90/90. Y uses native fast runner; I uses UI interactive export. User accepted visual appearance Y and I. Historical reported producer + full consumer Y PASS, semantic materials 15/15, crosscheck 30/30; I producer + full Editor/Rooms loader PASS, semantic materials 17/17.
- 013: one actual owner native I **Auto** run; loaded E4 source-tree SHA-256 **24d8b9dd402d6d458ce76cbdd3317d5c9bfc522c931b73f446215e8eb9a36d4b**, producer code HEAD **6725a0e7ecbfb37a4be16c9bff7ad3c7321a60f0**, RBZ SHA-256 **b9fe8e59614c0a4872de88a53071017cf345b631c29ab52ee305834264c04dfc**, installed 93/93. Native **932,004.244 ms > 589,166 ms**; max Fiber **5,929 ms > 250 ms**; heartbeat **5,918.211 ms > 500 ms**, all FAIL. Independent offline container sections **21/21** PASS; **18/21** raw section hashes identical to 012; materials/texture sections changed and fresh full Editor/Rooms pixel/material and native source UV checks **NOT RUN**. No Y/3×I repeat on 013. Ambient system load during export not sampled; after-export free RAM is not a controlled speed metric.
- Exact source-SKP native UV/numeric parity **not independently established**: historical exported Y had 147,456 triangle-vertex UV uses missing across 7 materials, I 506,067 uses across 14 materials, and direct source SKP UV reference remains pending. Do not infer a source-loss defect or certify absence of one from the export alone. Historical texture43 PNG ancillary WASM issue and partially failing older cross-checks must not be overwritten by subsequent decoder work.
- **Cloud provenance limitation:** SHA strings, byte counts and validation claims are **reported in owner GitHub/Notion receipts**; raw binaries, sidecars and private D: receipt files were **not opened or hashed in this cloud session**. Their paths in the CSV are **locators**, not downloadable public evidence.

Sources: [producer issue #7](https://github.com/KaisAbiyyi/sibambo-bom-engine-plugin/issues/7), [size issue #9](https://github.com/KaisAbiyyi/sibambo-bom-engine-plugin/issues/9), [exact native 013 owner checkpoint](https://github.com/KaisAbiyyi/sibambo-bom-engine-plugin/issues/7#issuecomment-6386442948), [producer Notion task](https://app.notion.com/p/402c4a6aaf7381c5a325ece6ff957697), [draft/unmerged producer PR #29](https://github.com/KaisAbiyyi/sibambo-bom-engine-plugin/pull/29).

## B. Reported historical matched 3-format sizes — PROVISIONAL

Prior owner workflow on **2026-10-20** described a same-runtime Windows / SketchUp 26.2.243 historical ledger at **D:/projects/sibambo/docs/worklogs/EVOLUTION-CONVERSION-PERFORMANCE-001/step7-parity-60-row-ledger.json**, with reported producer-tree SHA-256 **70109a21c142a84a80ac7395ccb7e419a28e214ee0baa8acceaa9afa0da0dc48**. The six-way groups below are from that prior recorded account, **not independently verified by cloud file reads**. Source SKP SHA, each output SHA and cold/warm/background-load conditions are **missing** in the available cloud evidence.

| Model | Profile | E2 Canonical B | E3 CleanPKG B | E4 BOMC B | E4 saved vs E2 | E4 saved vs E3 |
|---|---|---:|---:|---:|---:|---:|
| house2 | Exact | 307,716 | 307,555 | 213,434 | 30.6393% | 30.6030% |
| house2 | Visual | 288,165 | 285,457 | 192,259 | 33.2816% | 32.6487% |
| presentation20 | Exact | 2,024,722 | 1,957,926 | 1,157,186 | 42.8472% | 40.8974% |
| presentation20 | Visual | 1,400,995 | 1,376,432 | 1,107,148 | 20.9742% | 19.5639% |
| PROJECT SBOOST 2 | Exact | 4,542,621 | 4,498,031 | 2,319,634 | 48.9362% | 48.4300% |
| PROJECT SBOOST 2 | Visual | 1,655,230 | 1,654,997 | 1,288,147 | 22.1772% | 22.1662% |

Each is a **reported model/profile matched group**, not a cross-format format-production performance certification. Six groups / 18 artifact sizes do **not** stand in for the **30 new native rows** (5 real models × 3 formats × 2 profiles) required by F1O on one fresh final runtime. RUMAH L/Y E2/E3 historical rows from different producer source SHAs are **excluded as mixed runtime**, along with differently built Y/I candidate010/013. E4 is smallest **within these reported rows**, not universally.

**Rejected misleading proxy:** [August 2026 BENCHMARK_REPORT](https://github.com/KaisAbiyyi/sibambo-bom-engine-plugin/blob/main/BENCHMARK_REPORT.md) has 1,598,216 B BOMC “complex Model-Eval” vs 41,785,434 B SKP, but explicitly did **not** run native SketchUp and had **zero embedded textures and UV**. It is not an accepted full-fidelity Y comparison. [Synthetic 7-fixture profile report](https://github.com/KaisAbiyyi/sibambo-bom-engine-plugin/blob/main/bom_engine/benchmarks/results/EVOLUTION_PROFILE_BENCHMARK.md) and [F1L synthetic six-choice draft](https://github.com/KaisAbiyyi/sibambo-benchmark/pull/5) likewise do not certify these private native samples.

## Downstream Local Gate — original native evidence qualification (not required for cloud report merge)

1. On a separately owned Windows/D: evidence reader (without uploading or changing private source files), inspect local immutable native Y010/I010/I013 receipts and original SKPs. Rehash each source/BOMC and RBZ using **Get-FileHash -Algorithm SHA256**, assert reported raw bytes, source unchanged, provenance sidecar, actually loaded producer source-tree, host SketchUp identity, Exact mode and capture method.
2. Read the **original** step7 historical ledger and all 18 reported row receipts: verify source model identity and SKP SHA, engine physical E2/E3/E4 and profile, output byte count/SHA, installed/loaded producer-tree identity **per row**, same-host and same-build provenance, and actual run conditions. If any unavailable/mismatched, mark **NOT_VERIFIED/INCOMPARABLE**; never fill gaps with fixtures or infer all-row identity from only a ledger header. Preserve original ledger.
3. Recalculate the percentages above from integer bytes. For native Y/I verify accepted consumer semantic scope and enumerate unresolved source UV/missing material gates. Changed 013 materials need fresh full consumer pixel/UV verification in **the separate owner/product gate**, not necessarily to demonstrate its numeric file-size result.
4. Record independent evidence reviewer identity, exact reviewed receipt SHA and per-row decisions in the downstream Notion Local Gate and linked GitHub evidence. **Native research evidence certification requires that separate review; cloud report acceptance and merge do not.** Self-review of report arithmetic/source citations is not independent inspection of raw native inputs. No additional native export is authorized by this report.

## Acceptance separation

| Gate | Status |
|---|---|
| Native 010 Y/I under original saved SKP | **PASS, owner-attested samples**; raw receipt cloud SHA check **NOT RUN** |
| Native 013 I under original saved SKP | **PASS, owner-attested size only**; response/fresh fidelity FAIL/NOT RUN |
| Historical E2/E3/E4 18 sizes | **Provisional**; exact D: ledger and original SHA audit **PENDING** |
| Cloud report + 21-row inventory | **PASS — independent cloud document/math review**; report-only merge eligible; no local SHA audit prerequisite |
| Independent original-file provenance / native evidence qualification | **LOCAL GATE / NOT RUN**; do not label raw evidence certified without separate review |
| Exporter SIB-PERF-SIZE-01 / native responsiveness | **LOCAL GATE; FAIL** on 013. PR #29 remains draft/unmerged |
| SIB-F1O 30-row fresh certification | **BLOCKED / NOT RUN**, distinct from historical 18 |
| Overall product certification | **certified=false** |

See also the [dual-profile v2.0 plan](https://github.com/KaisAbiyyi/sibambo/blob/main/docs/implementation-plan/MASTER_IMPLEMENTATION_PLAN_2026-10-21_EVOLUTION-DUAL-PROFILE-001_v2.0.md), [Benchmark current research contract](https://app.notion.com/p/404c4a6aaf73817abc07ddf489e8b7ad), and [Benchmark data/evidence policy](../data-and-evidence.md).