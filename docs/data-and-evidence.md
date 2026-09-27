# Data and evidence

Benchmark is a research recorder. It validates declared artifact metadata, imports model data, records observed rendering conditions, and stores user evaluations. Its records support controlled comparison; they do not certify the exporter, viewer, model completeness, or a universal performance ranking.

## Files and provenance

E1 accepts tiered JSON with Visual, Standard, or Full profiles. E2 accepts canonical JSON v3 or gzip-compressed JSON. E3 accepts CleanPKG ZIP. E4 accepts BOMC 1.2 with a producer source-tree identity allowed by the E4 policy. Historical E1–E3 admissions are checked against their registered producer commit identities.

For each selected artifact, the app requires a provenance sidecar and checks its declared engine, format, profile, producer identity, file size, and SHA-256. It also checks the format signature or BOMC header. See the [E4 admission path](../apps/benchmark/src/lib/research/e4-admission.ts) and [historical admission path](../apps/benchmark/src/lib/research/historical-admission.ts).

The size limit is 256 MiB for an artifact. Parsing budgets for decompression, geometry expansion, texture work, and parser resource use are not a complete boundary across the supported formats. Use files from trusted sources until parsing budgets are in place. A checksum, sidecar, format check, or worker does not make arbitrary input safe to parse.

Research provenance is operator-attested metadata. It is not a cryptographic producer signature or an independent proof that a producer created the bytes. An accepted sidecar and artifact hash do not establish model fidelity or certification.

## Where data lives

Runs and evaluations are stored in browser local storage under **sibambo-research-dataset-v1**, scoped to the current browser profile and site origin. There is no hosted database, account sync, or server-side dataset write endpoint. Browser storage may be cleared and does not move across devices or origins.

Export JSON to preserve or move a dataset. Run metrics and evaluations can be exported as CSV. A dataset can include file names, model identifiers, artifact and source hashes, provenance, consumer build identity, browser and device environment, measurements, screenshots, evaluator identifiers, reference notes, and evaluation notes. Review an export before sharing it.

The server catalog is a static JSON manifest. The publication copy of [research-catalog.json](../apps/benchmark/src/lib/server/research-catalog.json) is empty, and no SKP or BOMC capture binaries are included. Therefore **GET /api/research/catalog** returns an empty array in local publication builds and Vercel previews. A non-empty deployment needs each catalog entry’s file provisioned at the configured filesystem root; the catalog endpoint omits missing or size-mismatched files and the artifact endpoint checks bytes and SHA-256 before responding. Filesystem overrides do not provide durable hosted storage.

## Timing definitions

Measurements use separate origins and may overlap. Do not add them together as if they were non-overlapping phases.

| Measurement | Current meaning and limit |
| --- | --- |
| **fileReadMs** | Time for the browser File.arrayBuffer() read; excludes SHA-256 calculation |
| **admissionMs** | Provenance policy, SHA-256, and format/header checks, with file-read time subtracted |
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

E4 remains **candidate_pending_cross_model_validation**. Cross-model validation, historical-viewer parity, producer authenticity beyond recorded attestation, representative ground-truth comparison, and certification remain unproven. A preview deployment or a successful capture does not close those evidence gaps.

For route and storage behavior, see [Architecture](architecture.md).
