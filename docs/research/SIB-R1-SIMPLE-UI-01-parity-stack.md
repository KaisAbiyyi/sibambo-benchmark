# SIB-R1-SIMPLE-UI-01 — one-form Benchmark stacked on the Evolution parity branch (option A, prepared)

Branch `work/sib-r1-simple-ui-01-on-parity`, a **new** branch. It is PR #18's work merged onto `feat/evolution-profile-parity-001` @ `3f9d26f`. **Nothing was merged into `main`. PR #18, PR #10 and the parity branch are unchanged.** This is the preparation for option A in `SIB-R1-SIMPLE-UI-01-e4-material-v2-dependency.md`; it does not replace the owner's decision to land the parity branch.

## Why this exists
PR #18 re-implemented modern Evolution E2/E3 support because `main` lacks it, and it still cannot read E4 material v2. The parity branch already has reviewed versions of both. Stacking shows what remains of PR #18 once that branch is the base.

## What was resolved
| Conflict (all in files PR #18 re-implemented) | Resolution |
|---|---|
| `apps/benchmark/src/lib/research/engines/evolution-document.ts` (971 vs 1,212 lines) | parity version |
| `historical-admission.ts`, `historical-import.ts` | parity versions |
| `packages/provenance/src/index.ts`, `policies/evolution-fidelity-v1.ts` | parity versions |
| `historical-import.worker.ts`, `historical-worker-client.ts`, `engines/cleanpkg/clean-package-loader.ts`, `packages/provenance/package.json` (clean merges that only served PR #18's importer flag) | reverted to parity |

Net: about 1,000 lines of PR #18's modern-Evolution code are no longer needed.

## What changed in the one-form layer (`simple-benchmark.ts`)
* **Embedded fidelity profile** is the importer's `diagnostics.sourceProfile` (`exact|visual|research`); legacy labels (`canonical`, `cleanpkg`) are not fidelity profiles and record `UNKNOWN`.
* **Explicit Exact/Visual/Research** forces the Evolution reader; a mismatch or a legacy artifact gets the same clear messages as before. **Auto-detect** lets the importer choose by content (E2 is tried without a legacy profile first, then with `canonical`).
* **A sidecar's profile never drives the reader.** Parity hard-errors when a receipt disagrees with the artifact; the one-form flow must instead downgrade to file-only and still save, so the receipt is cross-checked afterwards.
* **Embedded producer tree.** Parity's importer does not expose the artifact's `evolution.source_tree_sha256`, so it is read directly (E3: only `manifest.json` is inflated; E2: the JSON, gunzipped if needed) and compared with the receipt. It is read **before** the worker call because the worker client transfers (detaches) the buffer; an E2 retry gets a copy. Missing or unreadable means fail closed to file-only.
* **Timings.** Historical `parseDecodeMs` and `adaptationMs` are now recorded from the importer and their definitions updated; `workerTotalMs` stays BOMC-only.

## Verification (this branch, cloud)
| Gate | Result |
|---|---|
| `bun run check` | 0 errors, 1 existing warning |
| `bun test ./unit` (app) | 87 pass, 1 fail — `capture-root` asserts a Windows drive path; identical on `main`, passes on Windows CI |
| `bun test packages` | 120 pass, 0 fail (includes parity's v2 reader tests and the new real-codec test) |
| `bun test tooling/research/acceptance-matrix.test.ts` | 7 pass |
| Production build | PASS |
| Focused `simple-benchmark.spec.ts` | 15 pass, 1 skip (local-only E4 artifact) |
| Broad browser suite, same environment | stack 51 pass / 12 fail / 2 skip; **pristine parity 36 / 12 / 1**; `main` 22 / 10 / 1 |

The stack fails exactly the **same 12 tests as the pristine parity branch** (the 10 that fail on `main`, plus two parity-owned semantic-material tests that need the owner's private local assets: an `ENOENT` for a review BOMC container and for a sibling-repo `fixtures.json`). There are **0 new failures**. This is not a full-suite PASS.

## E4 material v2: what is and is not proven
* **Proven in the cloud:** the v2 section parses (parity tests), and `hydrateSemanticMaterials` decodes a **real PNG through the pinned `@jsquash/png` decoder/encoder**, applies the colorize regression vector, reproduces its output RGBA SHA-256 and emits a PNG asset; a wrong declared hash, a truncated PNG and an unsupported section version all fail closed (`packages/e4-import/src/bomc-materials-v2-real-codec.test.ts`, a new file in the e4-import package). The test initialises the same WASM from bytes because Bun cannot use the app's Vite `?url` loader.
* **Not proven:** a **native-producer v2 BOMC** loading through `/benchmark` in a browser. That needs the owner's real Exact and Visual files; the one-form flow is otherwise unchanged for E4. This remains `NOT_RUN`.

## Findings for the parity lane (not changed here)
* `apps/benchmark/tests/model-tab-title.unit.test.ts` imports `bun:test` but lives in Playwright's `testDir`, so an unfiltered `playwright test` cannot load the suite on the parity branch (every test errors before running). The broad runs above ignore only that file through an out-of-repo wrapper config.
* Two parity browser tests depend on files outside the repository (a private review container and a sibling repo), so they cannot pass in cloud CI.

## Remaining owner steps for option A
1. Decide to land `feat/evolution-profile-parity-001` (and PR #10 as its owner decides) into `main`.
2. Retarget or recreate PR #18 from this branch (or rebase PR #18 onto the new `main`; the five resolutions are recorded above).
3. Native Windows acceptance per `SIB-R1-SIMPLE-UI-01-windows-acceptance.md`, now including real E4 material v2 Exact/Visual and the unchanged pinned E3 artifacts.
