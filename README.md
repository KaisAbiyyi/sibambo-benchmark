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
| **/** | Run dataset, comparisons, and evaluations |
| **/capture** | Import and observe a BOMC 1.2 E4 artifact |
| **/historical/e1** | Import a historical E1 tiered JSON artifact |
| **/historical/e2** | Import a historical E2 canonical JSON v3 artifact |
| **/historical/e3** | Import a historical E3 CleanPKG ZIP artifact |
| **GET /__build.json** | Read this app build identity |
| **GET /api/research/catalog** | List available registered artifacts; accepts an optional **engine=e1|e2|e3|e4** filter |
| **GET /api/research/artifacts/{id}** | Read a registered artifact when its file is provisioned |

All server endpoints are GET-only. Uploads are selected in the browser and processed by app-owned workers. The server has no upload or dataset-write endpoint.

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

**Resource limits:** selected model artifacts are capped at 256 MiB. The E4 importer applies bounded section decoding and count, geometry, and work checks; these parser caps remain provisional pending cross-model corpus validation. Selected provenance JSON is read through a byte-bounded helper before parsing. CleanPKG checks entry and expansion budgets while decompressing, counts emitted bytes, and fails fast by stopping the stream when a bound is crossed. Benchmark dataset JSON import and export is capped at 16 MiB, and browser persistence is capped at 8 MiB of serialized data; browser storage may impose a lower quota. These defensive limits do not authenticate input or guarantee safe processing. See [Data and evidence](docs/data-and-evidence.md#input-resource-limits) for details.

See [Architecture](docs/architecture.md) for routes, request flow, and package boundaries. The [Vercel deployment guide](docs/deployment.md) records project settings and their current verification limit. See [Data and evidence](docs/data-and-evidence.md) for storage, timing definitions, and limits. [Verification and release status](docs/verification.md) records the checks run for this snapshot. The app-specific guide is [apps/benchmark/README.md](apps/benchmark/README.md). See [LICENSE](LICENSE) for the project license.

## Vercel configuration

The app config selects the Vercel adapter in a Vercel build environment and the Node adapter locally. See [Vercel deployment](docs/deployment.md) for project settings and the unverified hosted Bun workspace install detail. In a configured Vercel deployment, the app serves its routes but does not provide a hosted research-data service. With this publication catalog and no capture files, the catalog endpoint returns an empty list. A standalone hosted build or deployment is not verified by this snapshot.
