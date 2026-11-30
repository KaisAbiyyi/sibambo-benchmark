# MASTER IMPLEMENTATION PLAN — SIB-R1-ITCON-001 WP3 Geometry Comparator v1.1

| Field | Value |
|---|---|
| Plan ID / version | `SIB-R1-ITCON-001-WP3-GEOMETRY-COMPARE` · v1.1 |
| Date | 2026-11-30 03:10, Asia/Jakarta |
| Author | Claude Opus 5.5 (`claude-opus-5-5`), Claude Code session. Eligible: `AGENTS.md` names Claude Opus 5.5 as a qualifying PLAN author. |
| Status | **FROZEN — SAFE FOR LOWER-CAPABILITY EXECUTION** for WP-H0 to WP-H3, WP-G5 and WP-G6. WP-H4 (acceptance) belongs to the reviewer and is **not delegable to the implementor**. |
| Scope | Close the I1 conflict found by REVIEW v1.2. Pin the metric to its literal definition, add the boundary counterexample as a permanent regression, re-prove the receipt gate on a new commit **H**, then resume WP3 production M08–M24 on H. |
| Parent | [Canonical WP3](MASTER_IMPLEMENTATION_PLAN_2026-11-15_SIB-R1-ITCON-001_v1.0.md). Recipes, steps, receipts and acceptance rules are unchanged. |
| Supersedes | [v1.0](MASTER_IMPLEMENTATION_PLAN_2026-11-28_SIB-R1-ITCON-001-WP3-GEOMETRY-COMPARE_v1.0.md) in full. v1.0 WP-G0–G3 are done at G (`20734d1…`). v1.0 WP-G4 ended **BLOCK**. |
| Evidence base | REVIEW v1.2: `sibambo-benchmark` branch `origin/codex/wp3-geometry-review-v1.2`, file `docs/research/glb-baselines/IMPLEMENTATION_REVIEW_2026-11-30_SIB-R1-ITCON-001-WP3-GEOMETRY-COMPARE_v1.2.md` (GPT-6.2 Sol, verdict BLOCK on G). [REVIEW v1.1](../implementation-review/IMPLEMENTATION_REVIEW_2026-11-28_SIB-R1-ITCON-001-WP3-GEOMETRY-COMPARE_v1.1.md). Planner probe, 2026-11-30 (see Current-State Findings). |
| Delivery to implementor | This file and the frozen test patch are also committed to `sibambo-benchmark` branch **`origin/docs/wp3-geometry-plan-v1.1`**, under `docs/research/glb-baselines/`. |

## Owner decisions recorded for this version (2026-11-30, in chat)

1. **Option A.** The metric is its literal mathematical definition, the inclusive ball `Math.hypot(ref − cand) <= radius`. The frozen `5d089c8` grid oracle is historical evidence, not the definition. Where the two disagree, the definition wins.
2. **Implementor = Alvin's agent, implement only.** It executes the WPs below literally. It does not plan, redesign, edit this plan, self-accept or merge.
3. **Reviewer = Claude.** Either this planner session (Opus 5.5) or Claude Sonnet 5.5 is owner-approved to author the WP-H4 review. The reviewer may post PR comments, submit a GitHub "Request changes" review, and merge after acceptance. For this scope, this overrides the `sibambo-benchmark/AGENTS.md` rule that the implementor self-reviews and merges.
4. **Hosted CI is available again.** The owner asked on 2026-11-30 for every billing-blocked run to be re-run. The planner re-ran 14 runs from 2026-11-24 to 2026-11-29, and **all 14 completed with success**. That includes `SIB-R1 GLB baselines` run 46284727095 and `Five-way browser integration` run 46284727100 on merge SHA `b6f3aa2`, whose tree equals G. This is hosted evidence for G's tree only. H still needs its own run (D21).

## Objective and User-Visible Definition of Done

**Owner-visible result.** WP3 production finishes all 24 families in hours, not weeks. Geometry numbers follow one clearly stated rule, and that rule is proven against a brute-force oracle. Every one of the 21 accepted M01–M07 comparisons is reproduced bit for bit.

**Definition of done.** All of the following hold:

1. Commit **H** exists. It is G plus exactly the frozen test patch. `src/` is byte-unchanged from G.
2. On H, `bun test` in `tooling/glb-baselines` gives **90 tests, 89 pass, 1 skip, 0 fail** (9 files), and `bunx tsc -p .` exits 0.
3. G2 at H gives 21/21 bit-identical receipts plus the M08 staged values in WP-H2.
4. Hosted CI for H's PR actually ran, and the `SIB-R1 GLB baselines` workflow passed.
5. REVIEW v1.3 names H as **ACCEPTED for production**.
6. `models/M01..M24/family-result.json` exist. M08–M24 were produced at H, with no family over 6 hours.
7. Summary `SIB-R1-ITCON-001-WP3` v1.12 records all of the above.

Items 1–4 are the implementor's phase. Item 5 is the reviewer's. Items 6–7 follow only after the owner gives the production start instruction.

## Current-State Findings

All of these were verified by the planner on 2026-11-30.

- **Merge state.** [PR #32](https://github.com/KaisAbiyyi/sibambo-benchmark/pull/32) (head repo `Alfe1n/sibambo-benchmark`) was merged into `work/sib-r1-wp3/xkt` as `b6f3aa29ee1de248004db510eeae75696d252bad`. That merge commit's tree is `d32be73fdeb840460cdec0f1214d7698a474d6d9`, the same tree as G (`20734d132edf3ca7742b4959781d982047d1937c`). `git diff --stat 5d089c8 b6f3aa2` lists exactly the three expected files.
- **Blob identities at `b6f3aa2`, all under `tooling/glb-baselines/`:**

  | Path | Blob |
  |---|---|
  | `src/geometry.ts` | `ffd0ae49b75de47f0b8ef4532050bac4bf9477e9` |
  | `test/legacy-compare-geometry.ts` | `3ce967b6a0643c1d96d06f500ed1345613675fc9` |
  | `test/geometry.test.ts` | `1bb0f6819aa32d25a934e80fb4b182784f93be06` |

  The test file is attributed `text eol=lf`, so blob ids are stable across `core.autocrlf`.
- **Comparator at G.**
  - `compareGeometry` computes Hausdorff with `KdTree.nearestBounded`. It then sets `radius = max * 2 + extent * 1e-9`.
  - It collects UV and normal max-min through `KdTree.forEachWithin`, with the predicate `Math.hypot(p − q) <= radius`.
  - The legacy oracle `compareGeometryLegacy` uses `PointGrid.within`. That method scans cells `floor(q / cell) ± ceil(radius / cell)` and only then applies the same predicate.
- **Counterexample (REVIEW v1.2 P1), reproduced by the planner.** Probe worktree `scratch/worktrees/plan-probe-geom-20261130` at `b6f3aa2`.
  - Reference has x positions {0 ×3, 1 ×3, 2 ×2}: 8 vertices, bbox diagonal 2. Under `PointGrid`, cell = 2 / cbrt(8) = 1 and reach = 1.
  - A candidate vertex sits at x = `0.9999999999999999` (1 − 2⁻⁵³). `Math.hypot(2 − x) === 1 === radius`, so the inclusive ball contains the reference vertex at x = 2.
  - The grid puts the query in cell 0 and that reference in cell 2, and misses it.
  - Measured: legacy `normalDeviationDegreesMax` = **90**, G = **0**, brute force = **0**. `positionDeviationMax` = 0.499999999 in all three, and radius is exactly 1.
  - The same result holds for a GLB pair written with `@gltf-transform/core` and decoded by `summarizeGeometry`: 8 and 9 vertices, 3 and 3 triangles, node translations in float64.
- **Frozen test patch, already proven on the probe.**
  - Applying it to `b6f3aa2` gives `test/geometry.test.ts` blob `48a8bb841dde975b5d60127c76517ad7120b8adb`.
  - The full suite gives 90 tests, 89 pass, 1 skip, 0 fail across 9 files in 48 s (Bun 1.4.4, Windows). `geometry.test.ts` alone takes 27 s. `tsc -p .` exits 0.
  - Patch file SHA-256: `ec148b188254dee42c165fa0220fd7077c3db8322de6f42380ee99aa1f8e5154`.
- **Brute-force cost.** About 3.1 s for a 5,400 × 5,400 pair. That is why T3 gets a 60 s timeout.
- **Hosted CI.** `sib-r1-glb-baselines.yml` and `sib-r1-five-way.yml` trigger on `pull_request` for any base branch (glb-baselines has a path filter on `tooling/glb-baselines/**`). G had 0 runs. PR #32 came from a fork, and GitHub may hold fork-PR runs until a maintainer approves them.
- **Production state on the owner's workspace.** `outputs/sib-r1-itcon/wp3/baseline-2026-11-25/models/` holds M01–M08. M08 is the uncommitted partial attempt with staged `glb/.meshopt-XgScbO/standard.meshopt.glb`. v1 scripts `scratch/r1-wp3/run-wp3-family.ps1` and `run-wp3-batch-resume.ps1` are present.
- **Implementor workspace (REVIEW v1.2).**
  - Worktree `D:/projects/sibambo/scratch/worktrees/sib-r1-wp3-geometry` on branch `work/sib-r1-wp3/geometry-kdtree` at G, clean.
  - G2 harness `scratch/r1-wp3/geom-equivalence/receipt-equivalence.ts` produced JSONL SHA-256 `f732568f…48588`.
  - REVIEW v1.2 G2 values: M08 staged has 3,676,658 candidate vertices, `positionDeviationMax` 0.008322941008122227, `normalDeviationDegreesMax` 0.555377518557536, and compare time 53.55 to 56.99 s.

## Root Cause / Gap

v1.0 contained two contracts that cannot both hold:

- **D1** fixed the inclusive `Math.hypot` ball.
- **I1** demanded field identity with the grid oracle for **all** finite inputs.

The grid derives cell membership from rounded quotients `floor(x / cell)`. A point that is inside the ball by exactly the rounding margin can therefore sit `reach + 1` cells away, and the grid never tests it. v1.0's edge-case table assumed the 21-receipt gate would expose such a divergence. REVIEW v1.2 proved a decodable GLB pair diverges while that gate still passes.

The fix is a **contract** change, not a code change. G already implements D1 exactly. What was missing was:

1. A normative statement of which result wins.
2. A test oracle for the definition itself.
3. A permanent regression for the boundary case.

## Locked Architecture Decisions

**Carried from v1.0. All are already implemented at G and frozen. H must not alter them.**

| # | Decision (abridged, unchanged) |
|---|---|
| D1 | Metric definitions unchanged: two-sided vertex Hausdorff (candidate pass first), then for UV and normal, max over candidate vertices of min over reference vertices with `Math.hypot(ref − cand) <= radius`, where `radius = max * 2 + extent * 1e-9` and `extent = Math.max(diagonal, 1e-9)`. |
| D2 | Static k-d tree: leaf 8, largest-spread axis, 3-way quickselect with median-of-three, `Uint32Array` permutation, iterative build. No new dependency. |
| D3 | Exact early exits. Normal and UV early exit only when both arrays are entirely finite. |
| D4 | Arithmetic verbatim (operand order of `Math.hypot`, dot, clamp, `acos`, `Math.min`/`Math.max` accumulation). |
| D5 | Pruning slack `1 + 1e-9`. `Infinity` never prunes. |
| D6 | Non-finite positions throw `Error('Decoded world-space positions are non-finite.')`. |
| D7 | `WeakMap<Float64Array, KdTree>` tree cache. |
| D8 | `PointGrid` exported and byte-identical. It backs the legacy oracle only. |
| D9 | No change to `summarizeDocument`, `convert.ts`, `verify.ts`, `research-meshopt.ts`, recipes, pins or receipt schema. |
| D12 | New driver/batch files `run-wp3-family-v2.ps1` and `run-wp3-batch-v2.ps1` with a 6-hour per-family budget. v1 files stay byte-unchanged. |
| D13 | Output root `baseline-2026-11-25` is unchanged. Partial `models/M08` is hashed and archived before production. |
| D14 | Attribution follows `sibambo-benchmark/AGENTS.md`: the agent is recorded in the PR body, with no unsolicited co-author trailer. |

**New or revised in v1.1:**

| # | Decision |
|---|---|
| D15 | **The literal definition is normative.** The oracle for `positionDeviationMax`, `uvDeviationMax` and `normalDeviationDegreesMax` is `bruteForceDeviations` in `test/geometry.test.ts`: an O(N·M) loop using exactly the D1/D4 expressions. `compareGeometryLegacy` stays frozen as historical evidence. |
| D16 | **Permitted divergence from legacy.** Only the three deviation fields may differ from legacy, and only on inputs where legacy differs from `bruteForceDeviations`. The other 13 comparison fields must equal legacy for every input. Known causes of legacy departure: the proven grid-boundary miss (pinned by T8/T9), and by code inspection only the `nearest()` 4,096-ring cap. The ring cap has no fixture and needs none. Any divergence from **brute force** is a defect. |
| D17 | **H = G plus a test-only patch.** No file under `src/` changes. The patch is frozen: `docs/research/glb-baselines/WP3-GEOMETRY-COMPARE-v1.1-geometry-test.patch` on `origin/docs/wp3-geometry-plan-v1.1`, SHA-256 `ec148b18…f8e5154`. It is applied with `git apply` and never edited or hand-typed. |
| D18 | **Branch and worktree.** Branch `work/sib-r1-wp3/geometry-boundary-regression`, created from `origin/work/sib-r1-wp3/xkt` at exactly `b6f3aa2`, in the existing worktree `D:/projects/sibambo/scratch/worktrees/sib-r1-wp3-geometry`. Reusing that path keeps the G2 harness import and the v2 driver path valid. If the worktree does not exist, create it at that path from `b6f3aa2` with that branch. Push to the same head repository as PR #32 (`Alfe1n/sibambo-benchmark`). Open a PR against `KaisAbiyyi/sibambo-benchmark`, base `work/sib-r1-wp3/xkt`. |
| D19 | **Roles.** The implementor executes WP-H0 to WP-H3, then stops. It never merges, never marks its own work accepted, and never edits plan or review files. The reviewer executes WP-H4: posts the verdict as a PR comment, uses GitHub "Request changes" for CHANGES REQUIRED with numbered items, and merges after ACCEPT. The implementor addresses only the numbered items, within this plan's change surface. |
| D20 | **Production pin = H**, the full 40-character SHA of the accepted PR head, whether or not it is merged. `run-wp3-family-v2.ps1` line 14 carries H, not G. |
| D21 | **CI rule.** The `SIB-R1 GLB baselines` workflow must actually run on H's PR and pass. If GitHub holds a fork run for approval, the reviewer or owner approves it. A `glb-baselines` failure → STOP. A `Five-way browser integration` failure is recorded with its link, and the reviewer decides whether it relates to this diff. That diff touches no app or package code. |
| D10′ | **Provenance (revised).** M01–M07 stay as committed at `5d089c8` and are not re-run. M08–M24 are produced at H. Mixed source identity is justified because H equals the definition by brute-force proof, H equals legacy on all 21 accepted comparisons, and H's only runtime difference from legacy is the documented D16 class. Summary v1.12 must state this paragraph. |

## Data and Control Flow

**Runtime is unchanged from G.** `convert` / `verify --measure` → `summarizeGeometry` → `compareGeometry` → `treeFor(...)` → `nearestBounded` (Hausdorff) → `forEachWithin` (UV, normal) → receipt. H changes no runtime byte.

**Test flow added by H:**

- T3 seeds 1–8 now compare G against **both** the legacy oracle (all 16 fields) and brute force (3 deviation fields).
- T8 and T9 build the boundary pair, at summary level and as decoded GLB.
- T8 and T9 assert G = brute force, assert legacy = 90°, and assert every other field equals legacy.

## Change Surface

| Class | Paths |
|---|---|
| **Must change** (benchmark) | `tooling/glb-baselines/test/geometry.test.ts`, only through the frozen patch. |
| **Must add** (implementor workspace, untracked) | `outputs/sib-r1-itcon/wp3/geom-equivalence-H-<yyyy-MM-dd>/receipt-equivalence.jsonl` · `docs/implementation-summary/IMPLEMENTATION_SUMMARY_<yyyy-MM-dd>_SIB-R1-ITCON-001-WP3-GEOMETRY-COMPARE_v1.3.md` |
| **Must add** (benchmark, docs-only branch, no PR) | `docs/research/glb-baselines/IMPLEMENTATION_SUMMARY_<yyyy-MM-dd>_SIB-R1-ITCON-001-WP3-GEOMETRY-COMPARE_v1.3.md` on branch `docs/wp3-geometry-summary-v1.3`, created from `origin/docs/wp3-geometry-plan-v1.1` |
| **Conditional** | None. |
| **Read-only** | `tooling/glb-baselines/src/**` · `test/legacy-compare-geometry.ts` · the G2 harness `scratch/r1-wp3/geom-equivalence/receipt-equivalence.ts` (run it, do not edit it) · all receipts · this plan and the patch file |
| **Forbidden** | Any other benchmark file, including `src/geometry.ts`, `package.json` and lockfiles · editing the patch · tolerance-based assertions · re-running or touching M01–M07 · starting WP-G5 without its two preconditions · merging any PR · editing review or plan documents |

## Implementation Contracts

### C-H1 — `test/geometry.test.ts`: frozen patch (owner: implementor)

The patch makes exactly these edits to the blob `1bb0f681…`:

1. **Imports.** Add `import { Document, NodeIO } from '@gltf-transform/core';`, and add `summarizeGeometry` to the `../src/geometry` import.
2. **Helpers**, inserted directly before `function pointCloud()`:
   - `bruteForceDeviations(reference, candidate)` returns `{ positionDeviationMax, uvDeviationMax, normalDeviationDegreesMax }`, computed literally per D1/D4. The candidate pass uses `hypot(rp − cp)` and the reference pass uses `hypot(cp − rp)`. Accumulation uses `Math.min`/`Math.max`. UV worst takes `Number.isFinite(best) ? best : Infinity`.
   - `expectBruteForce(actual, reference, candidate)` asserts `Object.is` on those three keys.
3. **T3 loop.** After the existing `expectIdentical(...)`, add `expectBruteForce(comparison, reference, candidate);`, and change the test timeout from `30_000` to `60_000`.
4. **Appended at end of file:**
   - Constants `BOUNDARY_EDGE_X = 0.9999999999999999` and `BOUNDARY_NEAR_X = 0.499999999`.
   - `expectBoundaryDivergence`, which asserts:
     - brute-force identity
     - `bboxDiagonal === 2`
     - `positionDeviationMax === 0.499999999`
     - radius expression `=== 1`
     - `Math.hypot(2 − EDGE) === 1`
     - G normal `=== 0`, legacy normal `=== 90`
     - `expectIdentical(comparison, { ...legacy, normalDeviationDegreesMax: 0 })`
   - **T8**, a summary-level pair:
     - Reference positions x = {0,0,0,1,1,1,2,2}. Normals: (1,0,0) ×6, then (0,0,1) ×2.
     - Candidate positions x = {EDGE, NEAR, 2}. Normals: (0,0,1), (1,0,0), (0,0,1).
   - **T9**, a GLB pair via `boundaryGlb`. Each group is one node translated to `[x,0,0]` with float32 zero positions, a constant normal and Uint16 indices.
     - Reference groups: (0, (1,0,0), 3 vertices, [0,1,2]), (1, (1,0,0), 3, [0,1,2]), (2, (0,0,1), 2, [0,1,1]).
     - Candidate groups: (EDGE, (0,0,1), 3, [0,1,2]), (NEAR, (1,0,0), 3, [0,1,2]), (2, (0,0,1), 3, [0,1,2]).
     - Asserts counts `[8, 3, 9, 3]`, then `expectBoundaryDivergence`.

**Result.** The blob must be `48a8bb841dde975b5d60127c76517ad7120b8adb`. Any other blob → STOP.

### C-H2 — G2 rerun at H (owner: implementor)

1. Run the existing harness `scratch/r1-wp3/geom-equivalence/receipt-equivalence.ts` **unchanged**, with the worktree checked out at H and clean.
2. Its import already points at `D:/projects/sibambo/scratch/worktrees/sib-r1-wp3-geometry/tooling/glb-baselines/src/geometry.ts`. If it points anywhere else → STOP.
3. Write output to `outputs/sib-r1-itcon/wp3/geom-equivalence-H-<yyyy-MM-dd>/receipt-equivalence.jsonl`.
4. Set TEMP and TMP to `D:/projects/sibambo/scratch/r1-wp3/tmp-g2-h`.

**Acceptance (all of):**

- `mismatchedComparisons: 0`, with 21 rows `bitIdenticalToReceipt: true`.
- The M08 staged row has `candVertices = 3676658`, `positionDeviationMax === 0.008322941008122227`, `normalDeviationDegreesMax === 0.555377518557536` and `compareSeconds <= 120`.

### C-H3 — PR (owner: implementor)

1. Title: `test(glb-baselines): pin comparator to the inclusive-radius definition (SIB-R1 WP3)`.
2. Open it as a draft until WP-H2 passes, then mark it ready for review.
3. The body contains, in this order:
   - the plan link: branch `docs/wp3-geometry-plan-v1.1` plus the file path
   - H
   - `git diff --stat b6f3aa2 H`
   - blob ids of the three files
   - test counts and `tsc` exit code
   - G2 JSONL path, SHA-256 and the two acceptance lines
   - the hosted CI status
   - the statement "no private bytes"
   - the agent identity (D14)

### C-H4 — Summary v1.3 (owner: implementor)

1. Status of WP-H0 to WP-H3 (`done` / `partial` / `blocked`).
2. H, PR URL, branch.
3. Every check actually run, with output counts.
4. G2 results.
5. CI links and conclusions.
6. Deviations: expected none, and any deviation is material.
7. Unresolved claims.
8. Next action: "WP-H4 review by Claude".
9. A manual-test section stating that none apply for phase H.

Write the file in the workspace path and commit a byte copy on `docs/wp3-geometry-summary-v1.3` (see Change Surface).

### C-G4 — Production driver and supervisor (WP-G5, carried from v1.0 with H)

**`run-wp3-family-v2.ps1`** is a byte copy of `run-wp3-family.ps1` with exactly two edits:

- Line 8: `$benchmark = "$workspace/scratch/worktrees/sib-r1-wp3-geometry"`
- Line 14: replace `'5d089c82ec0f0ffc2c7531cd22133e05ba31d50d'` with `'<H, 40 chars>'`

**`run-wp3-batch-v2.ps1`**, verbatim:

```powershell
param([int]$From = 8, [int]$To = 24, [int]$BudgetHours = 6)
$ErrorActionPreference = 'Stop'
$root = 'D:/projects/sibambo/outputs/sib-r1-itcon/wp3/baseline-2026-11-25'
$audit = "$root/resume-audit-2026-11-25"
$driver = 'D:/projects/sibambo/scratch/r1-wp3/run-wp3-family-v2.ps1'
$log = "$audit/batch-v2-$(Get-Date -Format yyyy-MM-dd).log"
function Log($m) { "$(Get-Date -Format o) $m" | Add-Content -LiteralPath $log }
Log "Batch v2 started: ranks $From..$To, budget $BudgetHours h per family, stops on first failure."
foreach ($rank in $From..$To) {
  $id = 'M{0:00}' -f $rank
  if (Test-Path -LiteralPath "$root/models/$id/family-result.json") { Log "$id already committed; skipped."; continue }
  if (Test-Path -LiteralPath "$root/models/$id") { Log "$id FAILED: uncommitted directory exists; archive it first. Batch stopped."; exit 1 }
  Log "$id starting."
  $started = Get-Date
  $p = Start-Process pwsh -ArgumentList @('-NoProfile','-File',$driver,'-Rank',"$rank",'-OutputRoot',$root) -RedirectStandardOutput "$audit/batch-v2-$id.out.log" -RedirectStandardError "$audit/batch-v2-$id.err.log" -NoNewWindow -PassThru
  $null = $p.Handle
  if (-not $p.WaitForExit($BudgetHours * 3600 * 1000)) { & taskkill /PID $p.Id /T /F | Out-Null; Log "$id BUDGET_EXCEEDED after $BudgetHours h; process tree killed. Batch stopped."; exit 2 }
  $p.WaitForExit()
  if ($p.ExitCode -ne 0 -or -not (Test-Path -LiteralPath "$root/models/$id/family-result.json")) { Log "$id FAILED (exit $($p.ExitCode)). Batch stopped."; exit 1 }
  Log ("{0} committed in {1:N1} min." -f $id, ((Get-Date) - $started).TotalMinutes)
}
Log 'Batch v2 complete.'
```

## Invariants

1. **I1 (revised, four parts).**
   - **I1a.** For finite positions, `compareGeometry`'s `positionDeviationMax`, `uvDeviationMax` and `normalDeviationDegreesMax` are `Object.is`-identical to `bruteForceDeviations`. Evidence: T3 ×8, T8, T9.
   - **I1b.** The other 13 fields equal `compareGeometryLegacy` for every input. Evidence: T3, T4, T6, T8, T9, and the byte-identical lines outside the deviation block.
   - **I1c.** All 16 fields equal the 21 accepted receipts. Evidence: G2.
   - **I1d.** Divergence from legacy is allowed only as defined in D16.
2. **I2.** Receipt schema, field names and field order are unchanged.
3. **I3.**
   - `git diff --stat 5d089c8 H` lists exactly `src/geometry.ts`, `test/geometry.test.ts` and `test/legacy-compare-geometry.ts` under `tooling/glb-baselines/`.
   - `git diff --stat b6f3aa2 H` lists exactly `tooling/glb-baselines/test/geometry.test.ts`.
4. **I4.** At H: `src/geometry.ts` blob `ffd0ae49…e9`, `test/legacy-compare-geometry.ts` blob `3ce967b6…fc9`, `test/geometry.test.ts` blob `48a8bb84…adb`.
5. **I5.** M01–M07 files and the v1 driver and batch files are byte-unchanged across WP-G5. They are hashed before and after.
6. **I6.** Each family directory is created exactly once by the driver. A failure or budget breach stops the batch.
7. **I7.** No private SKP, GLB, BOMC or XKT bytes enter any commit, PR, log or CI artifact. T9's GLBs are synthetic and built in memory.
8. **I8.** TEMP and TMP point under `D:/projects/sibambo/scratch/` for every run.

## Edge Cases and Failure Semantics

| Case | Required behavior |
|---|---|
| Neighbour inside the ball by a rounding margin but `reach + 1` grid cells away | Follows D15: G includes it. Legacy differs. Pinned by T8/T9 (90° legacy vs 0° G). |
| Legacy `nearest()` ring cap (4,096 rings) | Follows D15. Not exercised, because accepted receipts have relative deviation ≤ 9.54e-5. |
| Identical multiset, duplicates, N ≤ 8, empty side, null bbox | Unchanged from G: T3 seed 1, T4, the existing guards. |
| Non-finite positions | Throw per D6 → FAIL receipt or check (T5). |
| Non-finite normals or UVs | Early exit disabled. The result equals legacy and brute force, including NaN (T6). |
| `git apply --check` fails | Base differs from `b6f3aa2` → STOP. |
| T3 brute-force assertion fails on any seed | STOP → REVIEW with seed, field and both values. Do not edit the test. |
| M08 staged file missing on the implementor's machine | STOP, with the directory listing as evidence. Do not substitute another file. |
| M18 OOM or process death in WP-G5 | STOP → PLAN. |
| Family over 6 h | The supervisor kills the process tree and logs `BUDGET_EXCEEDED` → STOP → REVIEW. |
| Reboot mid-family | A committed family is skipped. An uncommitted directory makes the supervisor refuse. Archive it per WP-G5 step 2, then restart. |

## Work Packages

### WP-H0 — Preflight (implementor)

Low risk.

1. `git -C D:/projects/sibambo/sibambo-benchmark fetch origin`
2. `git rev-parse origin/work/sib-r1-wp3/xkt` must print `b6f3aa29ee1de248004db510eeae75696d252bad`. If the branch has moved: STOP, unless the only new commits are docs-only. If so, report them and still branch from `b6f3aa2`.
3. `git rev-parse b6f3aa2^{tree}` must print `d32be73fdeb840460cdec0f1214d7698a474d6d9`.
4. `git rev-parse b6f3aa2:<path>` must print the three blob ids in Current-State Findings.
5. Extract the patch **in Git Bash, not PowerShell**. PowerShell redirection re-encodes text and can add CRLF, which breaks the hash:

   ```bash
   mkdir -p /d/projects/sibambo/scratch/r1-wp3/plan-v1.1
   git -C /d/projects/sibambo/sibambo-benchmark show origin/docs/wp3-geometry-plan-v1.1:docs/research/glb-baselines/WP3-GEOMETRY-COMPARE-v1.1-geometry-test.patch > /d/projects/sibambo/scratch/r1-wp3/plan-v1.1/geometry-test.patch
   sha256sum /d/projects/sibambo/scratch/r1-wp3/plan-v1.1/geometry-test.patch
   ```

   The SHA-256 must be `ec148b188254dee42c165fa0220fd7077c3db8322de6f42380ee99aa1f8e5154`.
6. The worktree `D:/projects/sibambo/scratch/worktrees/sib-r1-wp3-geometry` exists and `git status --porcelain` is empty. If it does not exist, it is created in WP-H1 step 1.
7. The G2 harness exists, and its import path is as stated in C-H2.
8. Record `bun --version`.

**Stop rule.** Any mismatch → STOP and report the evidence.

### WP-H1 — Apply patch and test (implementor)

Depends on H0. Low risk.

1. In the worktree: `git switch -c work/sib-r1-wp3/geometry-boundary-regression b6f3aa29ee1de248004db510eeae75696d252bad`. If the worktree is absent, create it instead: `git -C D:/projects/sibambo/sibambo-benchmark worktree add -b work/sib-r1-wp3/geometry-boundary-regression D:/projects/sibambo/scratch/worktrees/sib-r1-wp3-geometry b6f3aa29ee1de248004db510eeae75696d252bad`, then run `bun install --frozen-lockfile` at the repo root and in `tooling/glb-baselines`. Set TEMP, TMP and `BUN_INSTALL_CACHE_DIR` under `D:/projects/sibambo/scratch/r1-wp3/`.
2. In Git Bash, from the worktree root: `git apply --check /d/projects/sibambo/scratch/r1-wp3/plan-v1.1/geometry-test.patch`, then `git apply /d/projects/sibambo/scratch/r1-wp3/plan-v1.1/geometry-test.patch`.
3. `git hash-object tooling/glb-baselines/test/geometry.test.ts` must print `48a8bb841dde975b5d60127c76517ad7120b8adb`.
4. In `tooling/glb-baselines`, with TEMP and TMP on D:, run `bun test`, then `bunx --no-install tsc -p .`.
5. Commit with message `test(glb-baselines): pin comparator to the inclusive-radius definition (SIB-R1 WP3)`. The body references this plan, REVIEW v1.2 P1 and the test counts. Follow D14 for attribution. Record **H** = `git rev-parse HEAD`.
6. Verify I3 and I4 with `git diff --stat` and `git rev-parse H:<path>`.

**Acceptance.** 90 tests, 89 pass, 1 skip, 0 fail across 9 files. `tsc` exits 0. I3 and I4 hold.

### CHECKPOINT H1

| Item | Requirement |
|---|---|
| Should exist | Local commit H with exactly one changed file vs `b6f3aa2`. |
| Must not exist | Any `src/` change, pushed branch, PR, production file or v2 script. |
| Failure means | Plan contradicted → STOP. A failing T3, T8 or T9 assertion is evidence for REVIEW. Never adjust a test to pass. |

### WP-H2 — G2 at H (implementor)

Depends on H1. Run C-H2. Acceptance is as stated in C-H2.

**Stop rule.** Any mismatch → STOP → REVIEW, with the JSONL attached. Do not push a failing H.

### WP-H3 — Publish and report (implementor)

Depends on H2.

1. Push the branch to the PR #32 head repository.
2. Open the PR per C-H3 as a draft, fill in the body, then mark it ready.
3. Wait for hosted CI. If the runs show "approval required", state that in the PR body and leave them for the reviewer or owner. Record each workflow's conclusion and link.
4. Write summary v1.3 per C-H4, and push the docs-only branch.
5. **STOP.** Report to the owner. Do not start WP-G5. Do not merge.

**Acceptance.** PR open and ready with C-H3 content. Summary v1.3 is in both locations. CI recorded per D21.

### WP-H4 — Acceptance review (reviewer: Claude Opus 5.5 or Sonnet 5.5, owner-approved; NOT the implementor)

NOT SAFE FOR LOWER-CAPABILITY DELEGATION. This is judgement work.

The reviewer confirms all of the following:

- I3 and I4 from the remote PR head.
- 90/89/1/0 and `tsc` 0 by its own local run.
- An independent re-check of G2: the 21 receipts and M08 staged values exist in the owner workspace.
- The CI conclusions.
- That T8 and T9 really fail against the legacy oracle and pass against brute force.

The reviewer then writes `docs/implementation-review/IMPLEMENTATION_REVIEW_<date>_SIB-R1-ITCON-001-WP3-GEOMETRY-COMPARE_v1.3.md` and posts the verdict on the PR.

- **ACCEPT:** the verdict names H as accepted for production, and the reviewer merges into `work/sib-r1-wp3/xkt`.
- **CHANGES REQUIRED:** a GitHub "Request changes" review with numbered items. The implementor fixes only those items, the result gets a new H, and the review repeats.

### WP-G5 — Production resume M08–M24

Depends on: WP-H4 ACCEPT naming H, **and** the owner's explicit start instruction naming the machine. Medium risk. Any agent may operate it.

1. Worktree `sib-r1-wp3-geometry` is at H and clean. Hash M01–M07 directories and the v1 scripts into `resume-audit-2026-11-25/pre-v2-identities.json`.
2. Hash every file under `models/M08` (relative path, bytes, SHA-256) into `resume-audit-2026-11-25/interrupted-M08-2026-11-28.json`. Then `Move-Item` the directory to `resume-audit-2026-11-25/interrupted-M08-2026-11-28/`.
3. Create C-G4. `git diff --no-index` must show v2 differs from v1 only at lines 8 and 14.
4. Set TEMP and TMP to `D:/projects/sibambo/scratch/r1-wp3/tmp-batch-v2`. Start `pwsh -NoProfile -File run-wp3-batch-v2.ps1 -From 8 -To 24` in the background.
5. Monitor through `batch-v2-<date>.log` and the per-family logs only.
6. After completion, re-hash per step 1 and require identity (I5).

**Acceptance.** 17 new `family-result.json` files, each with `glbExit` 0. XKT outcomes are PASS, or FAIL/DNF with a reason, as the canonical WP3 allows. No `BUDGET_EXCEEDED` entry.

### CHECKPOINT G5

Stop rules:

- gltfpack crash on more than 2 models → REVIEW.
- Systematic XKT invalid-texture failure → REVIEW.
- `BUDGET_EXCEEDED` → REVIEW.
- M18 OOM or process death → PLAN.
- Any I5 identity change → STOP.

### WP-G6 — Summary

Depends on G5. Write `IMPLEMENTATION_SUMMARY_<date>_SIB-R1-ITCON-001-WP3_v1.12.md`, superseding WP3 v1.11. It contains:

- Status of each WP.
- H and the PR link.
- H1 and H2 results.
- Per-family wall minutes from the batch log.
- XKT and size outcomes.
- Peak memory, if observed.
- The D10′ provenance paragraph.
- The handoff: canonical WP3 step 5 (manifest plus `validate --root --measure`) is next.

## Test and Verification Contract

| Test | File / input | Expected | Negative assertion | Protects |
|---|---|---|---|---|
| T1, T2 (unchanged) | `geometry.test.ts`, 5,000-point cloud | Tree equals brute force | No `Infinity`, no index outside radius | D2, D5 |
| T3 ×8 (strengthened) | Walls plus outlier, seeds 1–8 | All 16 fields = legacy **and** 3 deviations = brute force | Seed 1 PASS, seeds 3–8 FAIL | I1a, I1b, I1d |
| T4–T7 (unchanged) | Empty, NaN position, NaN normal, 200 k degenerate | As at G | As at G | D6, D3, performance |
| **T8** (new) | Summary boundary pair | G = brute force = 0°, legacy = 90°, other fields = legacy | Radius exactly 1, edge distance exactly 1 | D15, D16, REVIEW v1.2 P1 regression |
| **T9** (new) | Decoded GLB boundary pair | Same as T8, counts [8,3,9,3] | Same as T8 | Same, through the real decoder |
| G2 | 21 real receipts plus M08 staged | 21/21 bit-identical, M08 values, ≤ 120 s | — | I1c, performance |
| Hosted CI | PR at H | `SIB-R1 GLB baselines` success | — | D21 |

**Note on T8/T9 before the fix.** Against legacy, these tests fail by design (legacy gives 90°). They are the regression that would have caught the v1.0 contract gap.

## Expected Final Diff

- **Benchmark PR:** exactly `tooling/glb-baselines/test/geometry.test.ts`, +125 −2, equal to the frozen patch.
- **Docs branches:** only the plan, the patch file and summary v1.3 under `docs/research/glb-baselines/`.

**Scope-drift indicators.** Any of these means the diff is wrong:

- Any `src/` change.
- A changed `legacy-compare-geometry.ts`.
- A changed `package.json` or lockfile.
- A blob other than `48a8bb84…`.
- A changed tolerance or timeout other than T3's 60 s.
- New production scripts during phase H.

## Stop Conditions

Stop and report evidence, without redesigning, when any of these occurs:

- Any H0 identity mismatch, or `git apply --check` fails.
- The resulting blob is not `48a8bb84…`.
- Any test fails, or `tsc` is non-zero.
- G2 shows any mismatch, a missing M08 staged file, or more than 120 s.
- Hosted `glb-baselines` CI fails.
- WP-H4 does not accept H.
- Any CHECKPOINT G5 rule fires.
- Real input shows a case not covered here.

## Manual Gates

No SketchUp or physical-device test applies. Owner actions:

- Approve fork CI runs if GitHub holds them (or let the reviewer do it).
- After WP-H4 ACCEPT, give the WP-G5 start instruction naming the machine, and keep it awake and un-rebooted during the batch.

## Executor Completion Report Requirements

**Implementor, end of WP-H3:**

- Files changed.
- H, PR URL, branch.
- Blob ids.
- Test counts and `tsc` exit code.
- G2 JSONL path, SHA-256 and acceptance lines.
- CI conclusions and links.
- Deviations (expected none).
- Remaining unverified claims.
- The diff-scope comparison against Expected Final Diff.
- Summary v1.3 path and the docs branch.

**Reviewer:** the REVIEW v1.3 link, the verdict on the PR, and the merge SHA if accepted.

**WP-G5 operator:** per-family minutes and the pre/post identity comparison.

## Revision history

| Version | Date | Change |
|---|---|---|
| v1.0 | 2026-11-28 | Initial frozen plan (Opus 5.5). k-d tree comparator, G gates, production resume. |
| v1.1 | 2026-11-30 | After REVIEW v1.2 BLOCK. Owner chose the literal definition (option A): D15–D21 and D10′ added, I1 split into I1a–I1d. Frozen test-only patch with brute-force oracle and boundary regressions T8/T9, proven on a probe (90/89/1/0). Implement-only role for Alvin; Claude reviews and merges. Production pinned to H. |
