# Sibambo Benchmark

The standalone workspace follows the versioned [Sibambo UI contract](https://github.com/KaisAbiyyi/sibambo/blob/main/docs/sibambo-ui-contract-ui-reunification-001-v1.1.md), based on the production `model-eval` interface. Benchmark owns its layout and styles locally; shared appearance does not move local datasets, evaluations, or capture evidence between apps.

Sibambo Benchmark is a standalone SvelteKit research app for importing model artifacts, recording rendering observations, and comparing saved runs. Use it to organize controlled research. Its records do not certify exporter fidelity, model completeness, or universal performance.

**E4 status:** **candidate_pending_cross_model_validation**.

## What is here

- E1, E2, and E3 historical import views, plus the E4 BOMC 1.2 capture workflow.
- Browser-local run records and visual evaluations with JSON and CSV export.
- A GET-only server API for the build identity and registered artifacts.
- Shared contract, importer, provenance, scene-runtime, and viewport packages.

This repository contains no source SKP models or BOMC capture files. It has no hosted database or server-side dataset storage. The publication catalog is intentionally empty; a deployment configured with this catalog has no capture entries to serve. This snapshot does not establish a hosted deployment.

## Routes

| Route | Purpose |
| --- | --- |
| **/** | Opens **/benchmark** |
| **/benchmark** | The one-form journey: format → files → Load 3D → automatic performance → optional comment → Save Benchmark. Saved results, export and import sit in a collapsed section below the form |
| **/dataset** | Saved results: run dataset, comparisons, and evaluations |
| **/five-way** | Five-way research study (under **More** in the header) |
| **/capture** | Import and observe a BOMC 1.2 E4 artifact |
| **/historical/e1** | Import a historical E1 tiered JSON artifact |
| **/historical/e2** | Import a historical E2 canonical JSON v3 artifact |
| **/historical/e3** | Import a historical E3 CleanPKG ZIP artifact |
| **GET /__build.json** | Read this app build identity |
| **GET /api/research/catalog** | List available registered artifacts; accepts an optional **engine=e1|e2|e3|e4** filter |
| **GET /api/research/artifacts/{id}** | Read a registered artifact when its file is provisioned |

All server endpoints are GET-only. Uploads are selected in the browser and processed by app-owned workers. The server has no upload or dataset-write endpoint.

Use **New benchmark**: pick one format from a single list — BOMC 1.2 (Exact, Visual, Research), GLB (Standard, Meshopt, Draco), CleanPKG ZIP (E3) or Canonical JSON v3 (E2, plain or gzip) — add your exported file (and, optionally, the original SketchUp file), press **Load 3D**, and the app measures performance for you. Provenance records and exporter receipts are optional extras under *Add verification evidence*; without them the result is saved as **file-only** and says what could not be verified. The form records the observed model, an optional architect note, and optional source and performance evidence. See [Benchmark evidence](docs/data-and-evidence.md#one-form-benchmark).

In the tested E4 replacement flow, a rejected candidate leaves the previous loaded result and viewport available; rollback re-arms the prior viewport readiness. See [Verification and release status](docs/verification.md) for the scope of this synthetic workflow evidence.

## Run locally

Use a complete repository checkout from the repository root. The app workspace depends on five shared packages, the root workspace manifest and lockfile, and the build-identity helper. Copying only the app folder is insufficient.

~~~sh
bun install --frozen-lockfile
bun run dev
~~~

Open **http://localhost:5173**. The root scripts also provide:

~~~sh
bun run check
bun run test
bun run build
~~~

The app-specific package scripts are under **apps/benchmark/package.json**. The frozen install, check, unit tests, browser tests, and local production build passed for this staged snapshot. One browser test that requires a configured local E4 capture was skipped because this snapshot has no capture corpus. See [Verification and release status](docs/verification.md) for the exact limits of that evidence.

## Data and evidence

The browser stores runs and evaluations in local storage for the current browser profile and site origin. Export JSON to back up or move records; run metrics and evaluations can also be exported as CSV. Each configured site origin has separate browser storage. No records are synchronized between devices or written to a hosted database.

The publication catalog at **apps/benchmark/src/lib/server/research-catalog.json** is empty, and the repository includes no referenced capture binaries. A deployment using this publication catalog therefore returns **[]** from **GET /api/research/catalog**. A catalog entry appears when its registered file is provisioned and its byte count matches the manifest; the artifact endpoint checks the SHA-256 when the file is requested.

**Input checks:** E4 BOMC import has no fixed app-level file-size, section, record, geometry, or render-work cutoff; it validates encoded structure, declared lengths, checksums, and references. Historical model imports retain their 256 MiB input cap. Selected provenance JSON is read through a byte-bounded helper before parsing. CleanPKG checks entry and expansion budgets while decompressing, counts emitted bytes, and stops the stream when a bound is crossed. Benchmark dataset JSON import and export remains capped at 16 MiB, and browser persistence at 8 MiB of serialized data; browser storage may impose a lower quota. These checks do not authenticate input. See [Data and evidence](docs/data-and-evidence.md#input-resource-limits) for details.

See [Architecture](docs/architecture.md) for routes, request flow, and package boundaries. The [Vercel deployment guide](docs/deployment.md) records project settings and their current verification limit. See [Data and evidence](docs/data-and-evidence.md) for storage, timing definitions, and limits. [Verification and release status](docs/verification.md) records the checks run for this snapshot. The app-specific guide is [apps/benchmark/README.md](apps/benchmark/README.md). See [LICENSE](LICENSE) for the project license.

## Vercel configuration

The app config selects the Vercel adapter in a Vercel build environment and the Node adapter locally. See [Vercel deployment](docs/deployment.md) for project settings and the unverified hosted Bun workspace install detail. In a configured Vercel deployment, the app serves its routes but does not provide a hosted research-data service. With this publication catalog and no capture files, the catalog endpoint returns an empty list. A standalone hosted build or deployment is not verified by this snapshot.

## Multi-agent orchestration

For agent-neutral roadmap tasks, exclusive claims, remote checkpoints, safe recovery, verified Git attribution and integration across all four Sibambo child repositories, read [AGENTS.md](AGENTS.md) and [docs/AGENT-ORCHESTRATION.md](docs/AGENT-ORCHESTRATION.md). This policy does not change the existing evidence or deployment status.
