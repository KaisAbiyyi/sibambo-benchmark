# Sibambo Benchmark

Benchmark is the model-import and research-record workspace. It offers E1–E3 historical import views and an E4 BOMC 1.2 capture workflow, then stores rendering observations and human evaluations in the current browser.

[Repository overview](../../README.md) · [Architecture](../../docs/architecture.md) · [Data and evidence](../../docs/data-and-evidence.md) · [Deployment](../../docs/deployment.md) · [Verification](../../docs/verification.md) · [License](../../LICENSE)

## Routes and workflow

- **/** opens the run dataset, comparisons, and evaluations.
- **/capture** admits a BOMC 1.2 artifact with its provenance sidecar, imports it in a worker, and records an observation after the viewport reports a frame and texture settlement.
- **/historical/e1**, **/historical/e2**, and **/historical/e3** import their registered historical formats through Benchmark-owned adapters.
- **GET /__build.json** reports the app build identity.
- **GET /api/research/catalog** lists available registered captures; **engine=e1|e2|e3|e4** can filter the list.
- **GET /api/research/artifacts/{id}** serves a registered artifact only when the matching file is provisioned.

The server API is GET-only. It has no file-upload or dataset-write endpoint. Artifact selection and parsing happen in the browser.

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

The published catalog is intentionally empty, and this repository contains no SKP models or BOMC capture files. As a result, the preview catalog endpoint returns **[]**. To make a registered artifact appear, a deployment needs both a catalog record and the corresponding file with the declared byte count. The artifact endpoint checks the SHA-256 when that file is requested. Filesystem path overrides do not provide durable storage.

Runs and evaluations are saved in browser local storage under a key scoped to this app and site origin. Export JSON for backup or transfer; CSV exports are available for run metrics and evaluations. Records may contain model names, source and artifact hashes, browser details, screenshots, evaluator identifiers, and notes. Review an export before sharing it. Browser storage is not a hosted database or a backup service.

Use files from trusted sources until parsing budgets are in place. The current admission layer rejects zero-byte files and files larger than 256 MiB, validates provenance and SHA-256, and checks the declared format. These checks do not establish that arbitrary input is safe to parse.

## Vercel preview

The app uses the Vercel adapter when building in Vercel and the Node adapter for local builds. In the Vercel project settings:

1. Connect this GitHub repository to enable branch and pull-request previews.
2. Set **Root Directory** to **apps/benchmark**.
3. Enable **Include source files outside of the Root Directory** for the shared **packages/** and **tooling/** folders.
4. Leave the install command auto-detected. Bun 1.3.10 found the root workspace and lockfile when installed from this app directory locally, but Vercel's hosted install path has not been verified; see [Vercel deployment](../../docs/deployment.md). Leave the SvelteKit build command at its default, or use **bun run build** from the app root if an override is needed.
5. Leave output handling to the SvelteKit adapter.

The preview has no registered artifacts until capture files are provisioned. Browser-local records remain in each visitor’s own browser and site origin.
