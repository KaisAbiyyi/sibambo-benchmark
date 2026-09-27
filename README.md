# Sibambo Benchmark

Sibambo Benchmark is a standalone SvelteKit research app for importing model artifacts, recording rendering observations, and comparing saved runs. Use it to organize controlled research. Its records do not certify exporter fidelity, model completeness, or universal performance.

**E4 status:** **candidate_pending_cross_model_validation**.

## What is here

- E1, E2, and E3 historical import views, plus the E4 BOMC 1.2 capture workflow.
- Browser-local run records and visual evaluations with JSON and CSV export.
- A GET-only server API for the build identity and registered artifacts.
- Shared contract, importer, provenance, scene-runtime, and viewport packages.

This repository contains no source SKP models or BOMC capture files. It has no hosted database or server-side dataset storage. The publication catalog is intentionally empty, so a preview deployment returns an empty capture list.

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

The app-specific package scripts are under **apps/benchmark/package.json**. The frozen install and local production build passed for this staged snapshot; the check, unit, and browser-test suites were not rerun here. See [Verification and release status](docs/verification.md) for the exact limits of that evidence.

## Data and evidence

The browser stores runs and evaluations in local storage for the current browser profile and site origin. Export JSON to back up or move records; run metrics and evaluations can also be exported as CSV. The Vercel preview origin has its own browser storage. No records are synchronized between devices or written to a hosted database.

The publication catalog at **apps/benchmark/src/lib/server/research-catalog.json** is empty, and the repository includes no referenced capture binaries. Therefore **GET /api/research/catalog** returns **[]** in the preview. A catalog entry appears when its registered file is provisioned and its byte count matches the manifest; the artifact endpoint checks the SHA-256 when the file is requested.

Use files from trusted sources until parsing budgets are in place. Admission checks and provenance metadata do not make arbitrary files safe to parse.

See [Architecture](docs/architecture.md) for routes, request flow, package boundaries, and Vercel settings. See [Data and evidence](docs/data-and-evidence.md) for storage, timing definitions, and limits. [Verification and release status](docs/verification.md) records the checks run for this snapshot. The app-specific guide is [apps/benchmark/README.md](apps/benchmark/README.md). See [LICENSE](LICENSE) for the project license.

## Vercel preview

The app config selects the Vercel adapter when the Vercel build environment is present and the Node adapter for local builds. Connect this GitHub repository to Vercel to get preview deployments for branch pushes and pull requests.

Configure the Vercel project as follows:

1. Set **Root Directory** to **apps/benchmark**.
2. Enable **Include source files outside of the Root Directory**, because shared packages and the build-identity helper live at the repository root.
3. Let Vercel detect Bun from the root **bun.lock**. Keep the install step at the workspace root.
4. Set the build command to **bun run build**; Vercel runs it from **apps/benchmark**.
5. Leave the output directory to the SvelteKit adapter.

A Vercel preview serves the app, not a hosted research-data service. With the publication catalog empty and no capture files included, its catalog endpoint remains empty.
