# IMPLEMENTATION SUMMARY — SIB-R1-ITCON-001 WP3 Geometry Comparator v1.3

Date 2026-11-30, Asia/Jakarta. Implementor: GPT-6.2 Sol (High reasoning). The parent objective is to resume WP3 and complete all 24 families under the frozen per-family budget. Production credit remains 7/24.

- [Governing plan v1.1](https://github.com/KaisAbiyyi/sibambo-benchmark/blob/240d30f600e979e228d6334ee4537d9fc04694bb/docs/research/glb-baselines/MASTER_IMPLEMENTATION_PLAN_2026-11-30_SIB-R1-ITCON-001-WP3-GEOMETRY-COMPARE_v1.1.md)
- [Review v1.2 P1 on G](https://github.com/KaisAbiyyi/sibambo-benchmark/blob/0d00db309bec473f886462587e9606d6d0f29ae7/docs/research/glb-baselines/IMPLEMENTATION_REVIEW_2026-11-30_SIB-R1-ITCON-001-WP3-GEOMETRY-COMPARE_v1.2.md)
- Supersedes workspace implementation summary v1.2, `IMPLEMENTATION_SUMMARY_2026-11-29_SIB-R1-ITCON-001-WP3-GEOMETRY-COMPARE_v1.2.md`.
- Governing follow-up: owner I1 and repeat-control instructions, followed by the 2026-11-30 WP-H2 reviewer verdict **PASS BERSYARAT** naming H. That verdict authorizes H3 and adds C1–C5. Production acceptance is a later reviewer decision.

| Work package | Status | Evidence |
| --- | --- | --- |
| WP-H0 | done | Origin base `b6f3aa29ee1de248004db510eeae75696d252bad`, tree `d32be73fdeb840460cdec0f1214d7698a474d6d9`, the three base blobs, clean worktree and harness import matched. Frozen patch SHA-256 `ec148b188254dee42c165fa0220fd7077c3db8322de6f42380ee99aa1f8e5154`. |
| WP-H1 | done | Git Bash `git apply --check` and `git apply` succeeded. Frozen test blob `48a8bb841dde975b5d60127c76517ad7120b8adb` was recorded at `415dc081426b06138a3a031ccd5fc79031c57824`. The authorized comment-only change resulted in H below. Local suite and TypeScript passed again. |
| WP-H2 | done | Initial comparator time missed the gate. Subsequent paired controls met the owner's unchanged threshold and the reviewer issued conditional permission to proceed to H3. C1 verifies that the historical receipt evidence carries across the comment-only delta. |
| WP-H3 | done | Draft PR #33 contains C1–C5. Both hosted workflows passed on H. The byte-identical copy is on the docs-only branch. |
| WP-H4 / WP-G5 / WP-G6 | not started in this scope | Reviewer acceptance of H and a separate owner production start are required before WP-G5. |

## Commit and diff evidence

- H `08b69ae1977c7981ff63c2e5cd8dd1ca153055c8`, branch `work/sib-r1-wp3/geometry-boundary-regression`. [Draft PR #33](https://github.com/KaisAbiyyi/sibambo-benchmark/pull/33), head in the upstream repository under the publication permission recorded in chat.
- Base `work/sib-r1-wp3/xkt` confirmed at `b6f3aa29ee1de248004db510eeae75696d252bad`. Compared with the frozen expected +125 -2, H is +126 -2 in the same single file, `tooling/glb-baselines/test/geometry.test.ts`. The sole difference from `415dc08` is the comment at line 318 required by the owner. The runtime, frozen legacy oracle, dependencies, tolerances and time limits match the pinned baseline. `git diff --check` passed. The original three-file scope against `5d089c8` still holds.
- C1 confirms that the old and new H differ by a single added comment: “The legacy result of 90 degrees is a grid artifact and an intentional exception to I1.” C2 confirms that the decoded GLB fixture checks the 8/9 vertex pair at lines 379–380 and calls the helper that asserts `normalDeviationDegreesMax` is exactly `0` at line 330. C3 is the explanatory comment at line 318. C4 is the base identity check. C5 is the hosted CI evidence below.

| File under `tooling/glb-baselines` | Blob at H |
| --- | --- |
| `src/geometry.ts` | `ffd0ae49b75de47f0b8ef4532050bac4bf9477e9` |
| `test/legacy-compare-geometry.ts` | `3ce967b6a0643c1d96d06f500ed1345613675fc9` |
| `test/geometry.test.ts` | `f02985ccc3b42272315c23eca56bc9f8ac8f1a7f` |

## Contract and local checks

D1 remains normative. A reference vertex is in the inclusive mathematical ball when `Math.hypot(ref − cand) <= radius`. I1 requires equality with the `5d089c8` oracle for finite positions except when rounded distance lands exactly on the radius at a legacy grid cell boundary and the oracle skips that reference vertex. The mathematical ball is authoritative there. Historical equivalence remains 21/21 receipts from M01–M07. The 8/9-vertex GLB regression locks the normative normal deviation to 0°. The legacy 90° value comes from the grid artifact.

On Windows with Bun 1.3.14, both the frozen patch and the subsequent comment-only H produced 90 tests across 9 files, with 89 pass, 1 skip, and 0 fail. `bunx --no-install tsc -p .` exited 0 on both. The optional real gltfpack binary test was the existing skip. The final H suite took 57.91 seconds. Logs are local under `scratch/r1-wp3/tmp-h2-controls/`.

## G2 receipt evidence and M08 controls

Evidence files are local under `outputs/sib-r1-itcon/wp3/geom-equivalence-H-2026-11-30/`.

- `receipt-equivalence.jsonl`, SHA-256 `3f1da9e9bffd076e09d9f79fb9ac0831c34a8953847752175f9f8728f2c98835`. All 21 M01–M07 receipts matched, with `mismatchedComparisons: 0`. This run was at `415dc08`. H inherits its 21/21 evidence because its only change is the C1 test comment.
- Run #1 measured M08 staged at **140.82 s**, over the **120 s** gate. It remains **FAIL** in the original JSONL and an environmental outlier under the owner's decision rule. The cause is unidentified. Cross-session M08 comparison times from about 30 to 141 seconds remain unexplained.
- `receipt-equivalence-controls-ghghgh.jsonl`, SHA-256 `9aed7719ed1d6dc8f9505be37db76441160578c3c0a9046735a3acf3c21c23b1`. Each control used the unchanged harness and staged fixture. All six showed 3,676,658 candidate vertices, position deviation `0.008322941008122227` and normal deviation `0.555377518557536`.
- `machine-load-ghghgh.jsonl`, SHA-256 `a91307bf0bd1b56fc23a0c8a2a45fd0ed1ffd5dbfe5b8f95ebd39276708ba47e`. AC power and Windows `Performance` plan were active at the start and end of each run. Defender real-time protection stayed enabled. Bun 1.3.14 was used throughout. CPU measurements include decoding.

| Pair | G comparator seconds | H comparator seconds | H relative to G |
| --- | ---: | ---: | ---: |
| 1 | 30.53 | 29.31 | −4.00% |
| 2 | 31.77 | 28.43 | −10.51% |
| 3 | 29.86 | 27.59 | −7.60% |

Median H is **28.43 s**, and every absolute paired difference is within 15%. The owner rule passes without changing the 120 s threshold.

## Hosted CI

- [SIB-R1 GLB baselines](https://github.com/KaisAbiyyi/sibambo-benchmark/actions/runs/46372438764) **success** on Windows and Ubuntu. Both logs report 90 tests, 89 pass, 1 skip and 0 fail. TypeScript and synthetic sample regeneration ran successfully on both.
- [Five-way browser integration](https://github.com/KaisAbiyyi/sibambo-benchmark/actions/runs/46372438742) **success** on H (Windows and Ubuntu matrix).
- Both Actions runs are recorded with head H. Five-way checks out H explicitly. The GLB workflow checks out the PR test-merge ref `a60e0dca5d0c9e6f67b2b5d844fce2f957c243c3`, whose tree is identical to H (`f372dec4717a5a767b5fcaa8b5e8e486e04cb969`). This ref is generated for testing.

The earlier runs on `b6f3aa2` were successful on attempt 2. They apply to that commit. [GLB baselines](https://github.com/KaisAbiyyi/sibambo-benchmark/actions/runs/46284727095/attempts/2) · [Five-way browser integration](https://github.com/KaisAbiyyi/sibambo-benchmark/actions/runs/46284727100/attempts/2)

## Deviations, unverified claims and handoff

- H contains the one owner-authorized comment beyond the frozen patch. G2 performance used the owner-authorized six-run paired control and preserved the original failure evidence. The upstream became public and GitHub rejected PR creation from the detached private fork with HTTP 422 (head invalid). With owner authorization, the identical H was pushed to a new branch in the upstream for PR #33. The PR stays draft for the reviewer.
- Timing proves the comparator on M08 staged only. Encode times, real M09–M24 results, full-family times and M18 peak memory remain unverified. WP3 production remains at 7/24. No production files, driver scripts or review artifacts were changed.
- **Next action:** WP-H4 review by Claude. The independent production verdict must name one exact H. WP-G5 also requires a separate owner start instruction. No merge was performed.

## Manual tests

None apply to phase H. The production start is a separate owner gate.

## Revision history

| Version | Date (Asia/Jakarta) | Change |
| --- | --- | --- |
| v1.3 | 2026-11-30 | Records the boundary regression, authorized comment, original timing failure, paired controls and WP-H3 publication evidence. |
