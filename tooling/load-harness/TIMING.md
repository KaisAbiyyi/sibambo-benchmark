# SIB-R1-ITCON-001 `E-TIMING` Loading Harness Specification

Governing plan: `SIB-R1-ITCON-001` (`v1.0` §C5 / `WP4` & `v1.10`).

---

## 1. Unified `window.__trial` Contract (`sibambo-load-trial-v2`)

Both `/harness` (SvelteKit: `bomc-exact`, `bomc-visual`, `glb-standard`, `glb-meshopt`, `glb-meshopt-gt`, `glb-draco`) and `/xkt-harness/` (materialized Xeokit harness: `xkt`) expose `window.__trial` with identical top-level timing and failure semantics:

| Field | Type | Meaning |
| --- | --- | --- |
| `schema` | `'sibambo-load-trial-v2'` | Contract identifier. |
| `condition` | `string \| null` | One of the 7 study conditions (`bomc-exact`, `bomc-visual`, `glb-standard`, `glb-meshopt`, `glb-meshopt-gt`, `glb-draco`, `xkt`). |
| `src` | `string \| null` | Validated same-origin loopback URL fetched for this trial. |
| `status` | `'loading' \| 'ready' \| 'failed'` | Terminal states are `'ready'` or `'failed'`. |
| `bytes` | `number \| null` | Exact fetched `ArrayBuffer.byteLength` (verified > 0). |
| `t0Ms` | `number \| null` | `performance.now()` recorded at harness boot prior to artifact `fetch`. |
| `fetchStartMs`, `fetchEndMs`, `fetchMs` | `number \| null` | `fetch` start/end timestamps (`performance.now()`) and `fetchEndMs - fetchStartMs`. |
| `decodeStartMs` | `number \| null` | `performance.now()` immediately before decoder/worker handoff. |
| `fmfMs` | `number \| null` | `internalFirstAtMs - t0Ms`: elapsed ms from `t0Ms` to first meaningful frame (`null` on failure). |
| `readyMs` | `number \| null` | Elapsed ms from `t0Ms` to visually settled presented frame (`null` on failure). |
| `totalMs` | `number \| null` | Elapsed ms from `t0Ms` to terminal `'ready'` / `'failed'` transition. |
| `decodeToFmfMs`, `fmfToReadyMs` | `number \| null` | Phase deltas (`internalFirstAtMs - decodeStartMs` and `readyMs - fmfMs`). |
| `internalFirstAtMs`, `internalReadyAtMs` | `number \| null` | Raw internal renderer/viewport timestamps before subtracting `t0Ms`. |
| `failureReason` | `string \| null` | `TIMEOUT` \| `FETCH_ERROR` \| `DECODE_ERROR` \| `TEXTURE_ERROR` \| `WEBGL_ERROR` \| `EMPTY_GEOMETRY` \| `INVALID_ARGS` \| `VISIBILITY_FAILED` \| `UNKNOWN` (`null` on `'ready'`). |
| `error` | `string \| null` | Human-readable error message (`null` on `'ready'`). |
| `renderer` | `string \| null` | WebGL `UNMASKED_RENDERER_WEBGL` (fallback `RENDERER`) / Xeokit SDK + GL renderer string. |
| `pipeline` | `string \| null` | Loader + viewport pipeline description. |
| `buildId`, `buildIdentity` | `string \| null`, `object \| null` | `__SIBAMBO_APP_BUILD__` (`sourceSha256`) or XKT `build.json` (`buildId`). |
| `visibilityAtStart`, `visibilityAtReady` | `string \| null` | `document.visibilityState` captured at boot and at settled `'ready'`. |

---

## 2. Per-Pipeline `FMF` and `Ready` Instrumentation Anchors

| Pipeline | First Meaningful Frame (`fmfMs`) | Settled Ready (`readyMs`) | Source Anchor |
| --- | --- | --- | --- |
| **BOMC** (`bomc-exact`, `bomc-visual`) | `PreparedSceneViewport` `obs.firstFrameAtMs` (`onFrameRendered`, first rendered viewport frame) minus `t0Ms`. | `PreparedSceneViewport` `checkReady()` (`initialFitComplete && firstFrameAtMs !== null && pending === 0` after `onTextureSettled`), followed by one `requestAnimationFrame` presentation boundary in `openViewer` (`presentedReadyAtMs - t0Ms`); fails closed if any texture path fails, is missing, or is unsupported. | `apps/benchmark/src/lib/fiveway/viewer.ts`, `packages/viewport/src/prepared-scene-viewport.ts` |
| **GLB** (`glb-standard`, `glb-meshopt`, `glb-meshopt-gt`, `glb-draco`) | After `GLTFLoader.parseAsync`, non-empty `Box3`, texture `.decode()`, and `renderer.initTexture(tex)` across unique textures: `renderer.render` Frame 1 followed by `await requestAnimationFrame` (`first - t0Ms`). | Second `renderer.render` followed by second `await requestAnimationFrame` (`ready - t0Ms`). Default `/harness` timeout = `300_000 ms` (`/five-way` preserves `30_000 ms` default). | `apps/benchmark/src/lib/fiveway/viewer.ts` |
| **XKT** (`xkt`) | `viewer.scene.on('rendered')` #1 after `model.on('loaded')` + `jumpTo` + `glRedraw()`, followed by scheduling `requestAnimationFrame(() => glRedraw())`. | `viewer.scene.on('rendered')` #2 when `pendingTranscodes === 0` (`KTX2TextureTranscoder` Basis transcode count settled). | `tooling/xkt-baselines/harness/index.html` |

### Cross-Pipeline Comparability Boundary

The harness aligns user-wait boundaries at **`t0Ms`** (pre-fetch) and enforces post-texture-settlement / presented-frame completion across all three renderers. However, internal FMF hooks differ across engines (`PreparedSceneViewport.onFrameRendered` inside frame 1 vs Three.js GLB post-`rAF` after `initTexture` vs Xeokit `scene.on('rendered')`). Analyze `fmfMs` and `readyMs` as end-to-end condition latencies within each documented pipeline rather than claiming sub-millisecond identity across WebGL engine internals.

---

## 3. Cold vs Warm Context Isolation & Environment Controls

1. **Cold Trial:** Dedicated fresh `browser.newContext({ viewport })` -> single page -> navigate once -> poll `window.__trial` until `status !== 'loading'` -> record trial -> close `BrowserContext`. Zero prior HTTP disk/memory cache or compiled shader state persists across cold trials.
2. **Warm Trial:** Dedicated fresh `browser.newContext({ viewport })` -> **1 unrecorded warmup load** of the exact same URL (`status === 'ready'`; if warmup fails, fail the warm trial as `WARMUP_FAILED` without measuring Page 2) -> `warmupPage.close()` -> open fresh measured `Page` inside the **same `BrowserContext`** (preserving HTTP cache + WASM/shader caches within that context) -> navigate -> record trial -> close `BrowserContext`.
3. **Single-Origin Loopback:** `serve.ts` serves `/harness`, `/xkt-harness/*`, `/five-way-decoders/*`, and allowlisted `/api/harness/artifacts/*` on `127.0.0.1:<port>` (`Cache-Control: private, max-age=3600` on artifacts so fresh Cold contexts fetch cold while Warm Page 2 can exercise browser caching). External network URLs and raw filesystem paths are rejected.
4. **Windows Headed Chrome vs Headless SwiftShader:** Formal Windows owner trials (`WP5`) run `--headed --channel chrome` on AC power (`visibilityState === 'visible'` required when `--require-visible` is set). Automated CI / smoke checks run Chromium headless with `--use-angle=swiftshader` and record `window.__trial.renderer` verbatim in `trials.csv` and `trials-summary.json`.
5. **Bounded Time-Box & Resume (`--max-minutes`, `--resume`):** Large multi-model schedules can be bounded with `--max-minutes <n>`, stopping cleanly between trials while flushing completed rows to `trial-receipts.jsonl`, and resumed with `--resume` without re-running trials whose recorded `order` already reached `status: 'ready'`.
