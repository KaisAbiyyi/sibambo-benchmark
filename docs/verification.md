# Verification and release status

**Snapshot date:** 2026-09-28 (Asia/Jakarta)

**Application:** Sibambo Benchmark

**Status:** Local installation and production build passed. Unit, browser, and Vercel-hosted build gates remain unverified for this standalone snapshot.

## Checks run

| Check | Result | Notes |
| --- | --- | --- |
| `bun install --frozen-lockfile` | **PASS** | Bun 1.3.10; passed from repository root and `apps/benchmark`, resolving the committed root workspace and lockfile. |
| `bun run build` | **PASS** | Built locally with the Node adapter. Vite reported client chunks larger than 500 kB; this is an advisory and the build completed. |
| `bun run check` | **Not run** | Available at the repository root; no standalone check result is claimed. |
| `bun run test` | **Not run** | Unit and Playwright suites are present but were not rerun in this standalone repository. |
| Vercel adapter build/deployment | **Not verified** | No Vercel project or hosted deployment is established by this snapshot. A Windows-hosted attempt to force the Vercel adapter passed Vite compilation but failed at adapter packaging while creating a dependency symlink (`EPERM`); complete the build in Vercel's builder. |

The build identity is available from **GET `/__build.json`**. It describes the commit used by the running build; a successful local Node-adapter build does not verify Vercel packaging or deployment behavior.

## Release boundaries

- The registered capture catalog is intentionally empty, and no SKP model or BOMC capture files are included. A deployment therefore has no registered artifacts to serve until files and matching catalog entries are provisioned.
- Run records and evaluations live in the current browser's local storage. A new site origin has separate browser storage; no hosted database, synchronization, or backup is provided.
- Treat model artifacts as untrusted. The admission policy does not make arbitrary input safe to parse; import budgets and resource behavior have not been exhaustively tested here.
- E4 remains **`candidate_pending_cross_model_validation`**. Local build success does not establish exporter parity, cross-viewer fidelity, representative-corpus performance, or certification.
- Earlier monorepo test results are not promoted to tests of this standalone checkout.

See [Architecture](architecture.md) for Vercel project settings and [Data and evidence](data-and-evidence.md) for import, storage, and measurement limits.
