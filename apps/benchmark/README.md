# Sibambo Benchmark

Benchmark is the model-import and research-record workspace. It offers E1–E3 historical import views and an E4 BOMC 1.2 capture workflow, then stores rendering observations and human evaluations in the current browser.

[Repository overview](../../README.md) · [Architecture](../../docs/architecture.md) · [Data and evidence](../../docs/data-and-evidence.md) · [Deployment](../../docs/deployment.md) · [Verification](../../docs/verification.md) · [License](../../LICENSE)

## Routes and workflow

- **/** opens the run dataset, comparisons, and evaluations.
- **/capture** opens one BOMC 1.2 artifact, with an optional provenance JSON, imports it in a worker, and records an observation after the viewport reports a frame and texture settlement.
- **/historical/e1**, **/historical/e2**, and **/historical/e3** import their registered historical formats through Benchmark-owned adapters.
- **GET /__build.json** reports the app build identity.
- **GET /api/research/catalog** lists available registered captures; **engine=e1|e2|e3|e4** can filter the list.
- **GET /api/research/artifacts/{id}** serves a registered artifact only when the matching file is provisioned.

The server API is GET-only. It has no file-upload or dataset-write endpoint. Artifact selection and parsing happen in the browser.

For the tested E4 replacement path, rejecting a candidate preserves the previously loaded result and viewport, and rollback re-arms its readiness. This documents import and viewport state behavior, not exporter fidelity or cross-model validation; see [Verification](../../docs/verification.md).

## Run locally

Run these commands from the repository root:

~~~sh
bun install --frozen-lockfile
bun run dev
bun run check
bun run test
bun run build
~~~

The app is available at **http://localhost:5173**. The workspace install is required because this app imports shared packages from the repository root.

## Storage and files

The published catalog is intentionally empty, and this repository contains no SKP models or BOMC capture files. A deployment configured with this catalog therefore returns **[]** from the catalog endpoint. To make a registered artifact appear, a deployment needs both a catalog record and the corresponding file with the declared byte count. The artifact endpoint checks the SHA-256 when that file is requested. Filesystem path overrides do not provide durable storage; a hosted build or deployment is not verified by this snapshot.

Runs and evaluations are saved in browser local storage under a key scoped to this app and site origin. Dataset JSON import and export are capped at 16 MiB; local persistence is capped at 8 MiB of serialized data, and browser storage may impose a lower quota. Export JSON for backup or transfer; CSV exports are available for run metrics and evaluations. Records may contain model names, source and artifact hashes, browser details, screenshots, evaluator identifiers, and notes. Review an export before sharing it. Browser storage is not a hosted database or a backup service.

Selected artifacts are capped at 256 MiB. File-only imports report `file-only · producer not recorded`; a sidecar upgrades that label only after policy, byte-count, and SHA-256 checks pass. A failed optional sidecar does not discard a valid loaded artifact. Portable dataset JSON and run-metrics CSV carry an explicit evidence-level label; legacy runs keep their existing schema and derive the label from whether provenance is present. The E4 importer applies bounded section, count, geometry, and work checks; those caps remain provisional pending cross-model corpus validation. Selected provenance JSON uses a byte-bounded reader. CleanPKG enforces entry and expansion limits while streaming decompression and fails fast when emitted output crosses a bound. These controls do not authenticate files or guarantee that arbitrary input is safe to parse.

## Vercel project configuration

The app uses the Vercel adapter in a Vercel build environment and the Node adapter for local builds. A standalone hosted build or deployment is not verified by this snapshot. If configuring a Vercel project:

1. Connect this GitHub repository to enable branch and pull-request previews.
2. Set **Root Directory** to **apps/benchmark**.
3. Enable **Include source files outside of the Root Directory** for the shared **packages/** and **tooling/** folders.
4. Leave the install command auto-detected. Bun 1.3.10 found the root workspace and lockfile when installed from this app directory locally, but Vercel's hosted install path has not been verified; see [Vercel deployment](../../docs/deployment.md). Leave the SvelteKit build command at its default, or use **bun run build** from the app root if an override is needed.
5. Leave output handling to the SvelteKit adapter.

The catalog is empty until capture files and matching catalog entries are provisioned. Browser-local records remain in each visitor’s browser and site origin.
