# Verification and release status

**Snapshot date:** 2026-09-28 (Asia/Jakarta)

**Application:** Sibambo Benchmark

**Status:** Local installation, check, unit tests, browser tests, and production build passed for this standalone snapshot. One corpus-dependent browser test was skipped. Vercel production identity is a separate post-publish check and is recorded per release.

## Checks run

| Check | Result | Notes |
| --- | --- | --- |
| `bun install --frozen-lockfile` | **PASS** | Reran from the repository root on 2026-09-28 with Bun 1.3.10; no lockfile changes. |
| `bun run check` | **PASS** | Reran from the repository root on 2026-09-28; `svelte-check` reported 0 errors and 0 warnings. |
| `bun x tsc --project packages/tsconfig.json` | **PASS** | Shared packages typechecked without diagnostics. |
| `bun run test` | **PASS** | 33 unit tests and 24 Playwright tests passed; 1 capture-dependent Playwright case was skipped because no local E4 capture corpus is configured. |
| `bun test tooling/research` | **PASS** | 6 build-identity and data-root tests passed, including a regression that changing either shared TypeScript config changes its compilation fingerprint. |
| `bun run build` | **PASS** | Reran from the repository root on 2026-09-28; Vite completed client and server builds with the Node adapter. Vite reported client chunks larger than 500 kB; this is an advisory. |
| Vercel adapter build/deployment | **Separate gate** | These local checks do not prove Vercel packaging or that production serves this source commit. Verify the published alias and `/__build.json` after the Git deployment completes. A Windows-hosted attempt to force the Vercel adapter passed Vite compilation but failed at adapter packaging while creating a dependency symlink (`EPERM`); Vercel's builder must complete that packaging step. |

The build identity is available from **GET `/__build.json`**. It describes the commit used by the running build; a successful local Node-adapter build does not verify Vercel packaging or deployment behavior.

The combined standalone app suites across Benchmark, Rooms, and Editor reported **144 unit tests and 46 browser tests passing**; one capture-dependent E4 browser case was skipped. Synthetic regressions cover the tested rejected-candidate, viewport rollback, and mobile state-preservation paths; they do not establish real exporter behavior, cross-model parity, or deployment status.

## Release boundaries

- The registered capture catalog is intentionally empty, and no SKP model or BOMC capture files are included. A deployment therefore has no registered artifacts to serve until files and matching catalog entries are provisioned.
- Run records and evaluations live in the current browser's local storage. A new site origin has separate browser storage; no hosted database, synchronization, or backup is provided.
- Treat model artifacts as untrusted. Parser and import budgets are defensive controls, not authentication or a guarantee that arbitrary input is safe to parse; their behavior has not been exhaustively tested against the full corpus.
- E4 remains **`candidate_pending_cross_model_validation`**. Local build success does not establish exporter parity, cross-viewer fidelity, representative-corpus performance, or certification.
- Earlier monorepo test results are not promoted to tests of this standalone checkout.

See [Architecture](architecture.md) for Vercel project settings and [Data and evidence](data-and-evidence.md) for import, storage, and measurement limits.
