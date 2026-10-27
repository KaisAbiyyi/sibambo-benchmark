# Architecture

Benchmark is a SvelteKit app inside a Bun workspace. Its route UI and import workers live under **apps/benchmark**; the app shares data contracts, E4 import, provenance policy, scene preparation, and viewport code with five workspace packages. The Vite configuration computes a build identity from the app source and configuration, the shared package closure, the root workspace manifest and lockfile, and the build-identity helper.

## Routes and browser flow

| Route | Behavior |
| --- | --- |
| **/** | Loads browser-local runs and evaluations, compares observations, and imports or exports the dataset |
| **/capture** | Admits an E4 BOMC 1.2 file and sidecar, sends artifact bytes to the E4 worker, mounts the prepared scene, and records a viewport observation |
| **/historical/e1** | Admits and imports E1 tiered JSON in the historical worker |
| **/historical/e2** | Admits and imports E2 canonical JSON v3 or gzip JSON in the historical worker |
| **/historical/e3** | Admits and imports an E3 CleanPKG ZIP in the historical worker |
| **GET /__build.json** | Returns the app build identity |

The main page is implemented in [plus-page component](../apps/benchmark/src/routes/+page.svelte). The E4 workflow is in [capture page component](../apps/benchmark/src/routes/capture/+page.svelte). The historical route tree is under [src/routes/historical](../apps/benchmark/src/routes/historical).

The browser reads the user-selected artifact and sidecar, checks admission requirements, and transfers the admitted bytes to an app-owned worker. The worker returns parsed and prepared geometry for the viewport. A run is saved only after the user captures an observation. Uploading a file alone does not create a saved run.

For tested rejected E4 replacements, Benchmark keeps the previous loaded result and viewport. Rollback re-arms the prior viewport readiness so the restored view can again report ready. This is synthetic workflow coverage and does not establish exporter fidelity or cross-model parity; see [Verification](verification.md).

## Server API

The app exposes GET-only server routes:

| Method and route | Behavior |
| --- | --- |
| **GET /__build.json** | Returns commit, build fingerprints, workspace closure, version, and capture time |
| **GET /api/research/catalog** | Returns available static-catalog rows; an optional **engine** query filters to E1, E2, E3, or E4 |
| **GET /api/research/artifacts/{id}** | Streams a registered file after checking its declared byte count and SHA-256 |

There are no POST, PUT, PATCH, or DELETE handlers and no server endpoint that accepts uploads or writes research datasets. The UI imports and exports dataset JSON in the browser.

The static manifest is [research-catalog.json](../apps/benchmark/src/lib/server/research-catalog.json). The published copy is intentionally **[]**. The catalog reader in [research-catalog.ts](../apps/benchmark/src/lib/server/research-catalog.ts) only exposes entries whose files are present under the configured capture root and whose byte counts match the manifest. With the publication catalog empty, **GET /api/research/catalog** returns **[]**, and artifact IDs are unknown. No SKP or BOMC capture binaries are included. Provisioning files later requires a catalog entry and the matching artifact; it does not create a database or durable storage service.

## Build identity and workspace boundary

The app Vite config calls [build-identity.ts](../tooling/research/build-identity.ts). It fingerprints non-test files under `apps/benchmark/src` and the five shared package `src` trees, their package manifests, selected SvelteKit/Vite/TypeScript/Playwright configuration files, the root **package.json** and **bun.lock**, and the build-identity helper. Files ending in `.test.*` or `.spec.*` under `src` are excluded. The result is reported through **GET /__build.json**. Keep the workspace shape intact:

- **apps/benchmark/**
- **packages/contracts/**
- **packages/e4-import/**
- **packages/provenance/**
- **packages/scene-runtime/**
- **packages/viewport/**
- **tooling/research/build-identity.ts**

An app-only copy cannot resolve the workspace imports or compute its build identity.

## Vercel project configuration

If a Vercel project is configured, it should use **apps/benchmark** as its Root Directory and include source files outside that directory for the shared packages and build helper. The hosted Bun workspace installation and standalone hosted build remain unverified; see [Vercel deployment](deployment.md). The Svelte config selects **@sveltejs/adapter-vercel** in the Vercel build environment and **@sveltejs/adapter-node** locally; leave output handling to the adapter.

In a configured Vercel deployment, Vercel serves the app routes and GET functions. The app does not persist browser local storage or include a hosted capture store.

## F1L active and historical boundary

`/compare/e2`, `/compare/e3`, and `/compare/e4` select only Exact/Visual and reuse the existing format-specific workers and viewports. Strict active admission checks engine, profile, honest format signature, measured producer source-tree policy, digest and byte count. Decoded profiles must match the sidecar; E2/E3 embedded producer identities must also match before replacing the loaded session. Active rejection uses the existing rollback path. No E1 route or Research selection is admitted here.

`/historical` explicitly links the existing E1/E2/E3 readers plus `/historical/e4`; `/capture` keeps its historical E4 compatibility behavior. Historical saved records and sidecar policies remain available. Active catalog discovery filters to current provenance by default; `scope=historical` explicitly requests the compatible archive (including current rows), and artifact-by-ID reads remain available. The publication catalog stays empty. Current observations carry `diagnostics.comparisonScope=dual-profile-v2`; older records are never automatically relabeled current.
