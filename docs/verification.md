# Verification and release status

**Snapshot date:** 2026-09-29 (Asia/Jakarta)

**Application:** Sibambo Benchmark

**Status:** The corrective source tree passed local static checks, unit tests, selected browser tests, and a production build. The registered-local-E4-artifact case remains unrun because this repository has no capture corpus. Verify the exact published commit through `/__build.json`.

## Checks run

| Check | Result | Notes |
| --- | --- | --- |
| `bun run check` | **PASS** | Svelte check reported 0 errors and 0 warnings. |
| `bun x tsc --project packages/tsconfig.json --noEmit` | **PASS** | Shared packages typechecked without diagnostics. |
| `bun test packages/e4-import/src` | **PASS** | 12 E4 package tests passed, including clip-plane scene resolution. |
| Benchmark unit tests | **PASS** | 36 tests passed on the restored reference behavior. |
| Selected Playwright tests | **PASS** | 15 data-independent tests passed. The registered-local-E4-artifact case was not run. |
| `bun run build` | **PASS** | Vite completed local client and server builds with the Node adapter. Client chunks above 500 kB remain an advisory. |
| Live build identity and user's BOMC | **Pending** | Compare the published commit through `/__build.json`; the user's reported file requires a browser retry. |

The build identity is available from **GET `/__build.json`**. It describes the commit used by the running build; a successful local Node-adapter build does not verify Vercel packaging or deployment behavior.

These checks cover only the exercised source paths. They do not establish real exporter behavior, cross-model parity, or manual visual agreement.

## Release boundaries

- The registered capture catalog is intentionally empty, and no SKP model or BOMC capture files are included. A deployment therefore has no registered artifacts to serve until files and matching catalog entries are provisioned.
- Run records and evaluations live in the current browser's local storage. A new site origin has separate browser storage; no hosted database, synchronization, or backup is provided.
- Treat model artifacts as untrusted. Parser and import budgets are defensive controls, not authentication or a guarantee that arbitrary input is safe to parse; their behavior has not been exhaustively tested against the full corpus.
- E4 remains **`candidate_pending_cross_model_validation`**. Local build success does not establish exporter parity, cross-viewer fidelity, representative-corpus performance, or certification.
- Earlier monorepo test results are not promoted to tests of this standalone checkout.

See [Architecture](architecture.md) for Vercel project settings and [Data and evidence](data-and-evidence.md) for import, storage, and measurement limits.
