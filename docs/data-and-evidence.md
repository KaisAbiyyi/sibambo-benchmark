# Data and evidence

Benchmark is a research recorder. It validates declared artifact metadata, imports model data, records observed rendering conditions, and stores user evaluations. Its records support controlled comparison; they do not certify the exporter, viewer, model completeness, or a universal performance ranking.

## Files and provenance

E1 accepts tiered JSON with Visual, Standard, or Full profiles. E2 accepts canonical JSON v3 or gzip-compressed JSON. E3 accepts CleanPKG ZIP. E4 accepts BOMC 1.2 with a producer source-tree identity allowed by the E4 policy. Historical E1–E3 admissions are checked against their registered producer commit identities.

For each selected artifact, the app checks its size, SHA-256, and route-specific format signature or BOMC header. A provenance sidecar is optional. When supplied, the app checks its declared engine, format, profile, producer identity, byte count, and artifact hash. A sidecar that is missing, unreadable, or mismatched leaves the artifact at `file-only`; it does not change the producer label or discard an otherwise importable file. See the [E4 admission path](../apps/benchmark/src/lib/research/e4-admission.ts) and [historical admission path](../apps/benchmark/src/lib/research/historical-admission.ts).

File-only means the selected bytes passed the app's local format and safety checks while no matching source record was available. Provenance-matched means the optional operator-attested sidecar passed policy and hash checks; it is not producer authentication. New observations store `provenance: null` and `evidenceLevel: "file-only"` when no sidecar matches. Portable JSON and run-metrics CSV label both file-only and provenance-matched records explicitly. Existing dataset records remain readable without a schema migration.

## Input resource limits

E4 BOMC import has no fixed app-level file-size, section, record, geometry, or render-work cutoff. It validates encoded structure, declared lengths, checksums, and references. Historical model imports retain their 256 MiB input cap. Selected provenance JSON is read through a byte-bounded helper before parsing. CleanPKG applies entry-count and per-entry and aggregate expansion limits while decompressing: it counts actual emitted bytes and stops the stream when a bound is crossed. Benchmark dataset JSON and browser persistence also keep their separate limits. These checks do not establish producer identity.

These imports run in the user's browser. A worker can be cancelled, but cancellation does not replace parser bounds or make every malformed input safe to process. Provenance and format checks do not authenticate the producer or guarantee safe parsing.

Research provenance is operator-attested metadata. It is not a cryptographic producer signature or an independent proof that a producer created the bytes. An accepted sidecar and artifact hash do not establish model fidelity or certification.

## Where data lives

Runs and evaluations are stored in browser local storage under **sibambo-research-dataset-v1**, scoped to the current browser profile and site origin. There is no hosted database, account sync, or server-side dataset write endpoint. Browser storage may be cleared and does not move across devices or origins.

Export JSON to preserve or move a dataset. Dataset JSON import and export are capped at 16 MiB. Browser persistence is capped at 8 MiB of serialized dataset data; the browser may impose a lower storage quota, and save errors are reported. Run metrics and evaluations can be exported as CSV. A dataset can include file names, model identifiers, artifact and source hashes, provenance, consumer build identity, browser and device environment, measurements, screenshots, evaluator identifiers, reference notes, and evaluation notes. Review an export before sharing it.

The server catalog is a static JSON manifest. The publication copy of [research-catalog.json](../apps/benchmark/src/lib/server/research-catalog.json) is empty, and no SKP or BOMC capture binaries are included. A deployment configured to use this publication manifest returns an empty array from **GET /api/research/catalog**. A non-empty deployment needs each catalog entry’s file provisioned at the configured filesystem root; the catalog endpoint omits missing or size-mismatched files and the artifact endpoint checks bytes and SHA-256 before responding. Filesystem overrides do not provide durable hosted storage. A standalone hosted build or deployment is not verified by this snapshot.

## Timing definitions

Measurements use separate origins and may overlap. Do not add them together as if they were non-overlapping phases.

| Measurement | Current meaning and limit |
| --- | --- |
| **fileReadMs** | Time for the browser File.arrayBuffer() read; excludes SHA-256 calculation |
| **admissionMs** | SHA-256 and format/header checks, plus sidecar policy and hash checks when a record is supplied, with file-read time subtracted |
| **parseDecodeMs** | **null**; this app does not isolate parse/decode wall time |
| **adaptationMs** | **null**; this app does not isolate adaptation wall time |
| **workerTotalMs** | E4 loader’s internal totalReadyMs reported from within the worker; historical adapters do not report the same field |
| **workerRoundTripMs** | Main-thread worker request to returned result; includes worker startup and result transfer |
| **firstFrameAfterBuildMs** | Viewport build start to the first observed renderer frame |
| **texturesSettledAfterBuildMs** | Viewport build start to the first frame after requested textures settle, including settled decode failures |
| **firstFrameFromLoadMs** | Main-thread load request to the first observed renderer frame |
| **readyFromLoadMs** | Main-thread load request to the first frame after requested textures settle |

The renderer’s **ready** state means that a frame was observed after geometry upload and requested texture settlement. A settled texture failure can still be part of that state; **ready** does not mean that every texture rendered correctly. Renderer frame observations are submission and counter data, not GPU frame time or FPS.

**totalGpuMemoryBytes** is recorded as unavailable in these runs. Browser heap readings may also be unavailable. Renderer geometry or texture counters are not a complete measurement of GPU memory. Missing values are N/A or **null**, never zero.

Historical JSON texture references are not embedded, so material and texture fidelity is not measured for those records. A rendered frame, screenshot, successful import, or passing test does not establish visual parity with a historical viewer.

## Comparability and open evidence

Compare runs only when model and artifact identity, profile, camera, viewport, browser and device environment, and consumer build conditions match. Differences in renderer, textures, export profile, camera, or environment can change the observed output and timings.

Visual evaluations use seven descriptive criteria on a 1–5 scale, where higher is better; N/A means a criterion could not be judged. Evaluations join to a saved ready run and remain human ratings. The app does not calculate a validated universal fidelity score.

E4 remains **candidate_pending_cross_model_validation**. Cross-model validation, historical-viewer parity, producer authenticity beyond recorded attestation, representative ground-truth comparison, and certification remain unproven. A configured deployment or successful capture does not close those evidence gaps.

For route and storage behavior, see [Architecture](architecture.md).

## F1L current candidate evidence

The optional-sidecar/file-only behavior above applies to historical routes. Current `/compare/{e2,e3,e4}` admission requires matching provenance and an explicit measured candidate source tree, with no fallback to file-only when identity, profile, format, bytes or digest disagree. Current E2 is gzip JSON DAG; current E3 is ZIP binary CleanPKG; E4 remains BOMC 1.2. The source policy does not authenticate the producer or establish an installed runtime.

Current comparison selectors exclude historical/unqualified observations by default; explicit historical comparisons remain available and labeled. Mixed producer source trees are marked **mixed-runtime illustrative**, never controlled size or speedup proof. Raw artifact bytes and MiB (bytes / 1,048,576) are shown and exported alongside source identity. Existing null timing/memory values stay unavailable. E2/E3 worker parse/adaptation times are now measured by the existing adapter; E4 separate parse/adaptation remains null. No UI observation count supplies the 30 native acceptance rows, and no historical record is promoted into that corpus.
