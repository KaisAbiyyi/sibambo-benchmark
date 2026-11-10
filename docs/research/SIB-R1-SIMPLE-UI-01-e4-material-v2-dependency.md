# SIB-R1-SIMPLE-UI-01 — E4 Material v2 dependency analysis

Claim generation 2 · lock `benchmark-simple-ui` · analysis only. **No code from `feat/evolution-profile-parity-001` or Draft PR #10 was merged, cherry-picked or modified.** Integration needs an owner decision (below).

## Verified facts

| Fact | Evidence |
|---|---|
| PR #18's reader rejects material section v2 | `packages/e4-import/src/bomc-loader.ts:479` — `if (reader.readUint8() !== 1) throw new Error('BOMC invalid: material section version.')`. The `/benchmark` E4 path (`admitE4File` → `loadE4InWorker`) reuses this reader, so any current v2 BOMC fails with exactly this message. |
| v2 support is **one commit**, `18056f98a9838355105d67783a622418b79acb8e` ("feat(viewer): add materials v2, titles, and camera navigation") | `git log origin/main..origin/feat/evolution-profile-parity-001 -- packages/e4-import`. It is not in `main`. The same SHA is the tip of `bench/bomc-loader-luna` and an ancestor of both `feat/evolution-profile-parity-001` and PR #10's head. |
| That commit is **not a standalone patch** | It bundles unrelated work: camera navigation and `prepared-scene-viewport` changes, model-tab titles, viewer-recovery tests, and a 20 k-line semantic-colorize fixture, in addition to the v2 reader. |
| v2 adds **new runtime dependencies** | `packages/e4-import/package.json` gains `@jsquash/png 3.1.1` and `@jsquash/webp 1.5.0` (WASM image codecs; the lockfile gains 8 lines including `wasm-feature-detect`). Adopting it changes the root `bun.lock`. |
| v2 is a **semantic-material pipeline**, not a field widening | `decodeMaterials` accepts version 1 or 2; for v2 it reads per-material type, colorize mode, HLS deltas and an output RGBA SHA-256. `hydrateSemanticMaterials` then decodes the base texture with the WASM codec, applies the HLS colorize, **verifies the output RGBA hash**, re-encodes PNG and adds the asset. A v2 file therefore depends on pixel-exact decode/encode behaviour. |
| PR #10 is a **different, narrower change** that the v2 pipeline relies on | PR #10 (`work/sib-f1-readiness-20261024` @ `41e9948`) targets `feat/evolution-profile-parity-001` @ `3f9d26f`. Its whole diff against that base is 4 files / +188 −1: a validated PNG-iTXt omission applied at the pixel-decode input (`image-pixel-codec.ts`, `png-pixel-decode-input(.test).ts`, one readiness script). It does not add v2 support; it makes the codec robust for textures whose PNG carries malformed iTXt. Its own description says the browser raw-pixel gate is **not PASS**. |
| The parity branch is large | 67 files, +24,831 / −1,044 against `main` (12 commits: dual-profile contract, Evolution E2/E3 adapters, CleanPKG 1.1 reader, v2 materials, viewer navigation, provenance policies, …). |
| Existing tests at each tip pass in this environment (read-only, unmodified checkouts) | `bun test packages/e4-import`: **43 pass / 0 fail** at parity `3f9d26f`; **66 pass / 0 fail** at PR #10 `41e9948`. This qualifies the reader chain's own unit tests only; it is not a browser or native result. |
| PR #18 and the parity branch **overlap** | A trial `git merge-tree` of PR #18 (`886b79c`) with parity (`3f9d26f`) reports exactly 5 content conflicts, all in files PR #18 re-implemented for modern E2/E3: `apps/benchmark/src/lib/research/engines/evolution-document.ts` (PR #18: 971 lines; parity: 1,212), `historical-admission.ts`, `historical-import.ts`, `packages/provenance/src/index.ts`, `packages/provenance/src/policies/evolution-fidelity-v1.ts`. |

## What is and is not affected today

* E2/E3 modern Exact/Visual: supported in PR #18 for the pinned synthetic Ruby-writer fixtures (focused tests pass). Native SketchUp-produced artifacts remain `NOT_RUN`.
* E4 Exact/Visual **with material section v1**: loads (`BOMC invalid` is not raised); the focused Windows CI covers a synthetic BOMC 1.2 fixture and the local-only test covers the owner's v1 artifact (reported by the previous implementor on Windows; it is skipped in CI and in this cloud session, so it was not re-verified here).
* E4 Exact/Visual **with material section v2** (the current producer output): **blocked** at the reader.

Until the reader is integrated, `acceptance-matrix` reports `materialV2` as `NOT_RUN` for every E4 cell (it is `PASS` only when a run recorded `semanticMaterials.sectionVersion === 2`).

## Options for the owner (nothing here is authorised yet)

| | Option | Cost / risk | Fits the ownership rules |
|---|---|---|---|
| **A (recommended)** | Land `feat/evolution-profile-parity-001` (with PR #10 as its own owner decides) into `main` through its own gates, then rebase PR #18 onto `main`. Resolve the 5 conflicts by **dropping PR #18's re-implemented modern-Evolution copies in favour of the reviewed parity versions** and keeping only the one-form UI, receipts, history and acceptance tooling. | Largest review surface (67 files) but each piece is already separately owned and reviewed; removes ~1,000 duplicated lines from PR #18; no cherry-picking. | Respects PR #10's lock and the importer-readiness lane; needs the owner's merge decision. |
| B | Owner-authorised **narrow port** on a new branch off PR #18: only the `packages/e4-import` part of `18056f9` (`bomc-loader.ts`, `types.ts`, `image-pixel-codec.ts`, `semantic-colorize.ts`, `package.json`, `bun.lock`), excluding viewer/app/tab-title changes. | Changes the root lockfile and adds WASM codecs; touches the image-codec file PR #10 also edits, so PR #10 would then conflict; duplicates work that exists on another branch. | Only with explicit owner authorisation and PR #10 owner coordination. |
| C | Keep E4 v1-only; report v2 as `NOT_RUN` and accept v1 diagnostics only. | None; but real current Exact/Visual E4 cannot be accepted. | Default today. |

Whichever option is chosen, afterwards: re-run the unchanged pinned E3 Ruby artifacts (the previous implementor reported that they failed at `main`'s 1.0-only CleanPKG reader; PR #18's modern adapter is what lets its synthetic fixtures load), then current E4 Exact and Visual with the same scene and camera, then the Windows protocol in `SIB-R1-SIMPLE-UI-01-windows-acceptance.md`.
