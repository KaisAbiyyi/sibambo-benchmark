# SIB-R1-SIMPLE-UI-01 — reproducible Windows acceptance handoff

Claim generation 2 · branch `work/sib-r1-simple-ui-01-local` · PR #18 stays Draft. Everything in this file is an **owner/native gate**. Nothing below has been run; no evidence is implied.

## Scope of acceptance

| Cell | Needs | Today |
|---|---|---|
| E2 Exact, E2 Visual | native SketchUp-produced canonical JSON v3.1 / gzip + producer receipt + original SKP | `NOT_RUN` (synthetic pinned Ruby-writer fixtures pass in CI) |
| E3 Exact, E3 Visual | native CleanPKG 1.1 + receipt + original SKP | `NOT_RUN` |
| E4 Exact, E4 Visual | native BOMC 1.2 with **material section v2** + receipt + original SKP | `NOT_RUN` — blocked at the v2 reader (see `SIB-R1-SIMPLE-UI-01-e4-material-v2-dependency.md`) |

## Commands (PowerShell, Windows)

```powershell
git fetch origin work/sib-r1-simple-ui-01-local
git checkout work/sib-r1-simple-ui-01-local
git rev-parse HEAD                      # record this SHA in the evidence below
bun --version                           # CI pins 1.3.14
bun install --frozen-lockfile
bun run check
cd apps/benchmark ; bun test ./unit ; cd ../..
bun test packages/provenance/src/index.test.ts
bun test tooling/research/acceptance-matrix.test.ts
cd apps/benchmark ; bunx playwright install chromium ; bunx playwright test tests/simple-benchmark.spec.ts ; cd ../..
bun run build
bun run dev                             # then open http://127.0.0.1:5173/benchmark
```

Record each command's exit status as `PASS`/`FAIL`. A real artifact test, `opens a local exporter-produced E4 Exact artifact`, is skipped unless the owner's local artifact is present; its status must be reported as measured, not assumed.

## Capture protocol (repeat per cell)

For one source SKP and one scene, produce the Exact and Visual artifacts **with the same producer build**, then:

1. Compute and note the SKP's SHA-256 and byte count; keep the SKP and artifacts private and local.
2. In `/benchmark`: pick the Evolution and the explicit profile, upload the artifact, the provenance sidecar, the original SKP and `performance.json`, click **Load model**, wait for **Renderer ready**.
3. Use the **same scene and camera** for Exact and Visual. After the first save, the Exact/Visual counterpart offers *Apply saved camera position and target* for runs sharing the verified source hash and scene.
4. Write the architect observation in the single note field (role, experience and consent are optional). Save once. Reload the page and confirm the run persists in **Benchmark History**.
5. Expected: one record; correct source and artifact SHA-256; byte reduction only when the original is bound to the source identity (otherwise `NOT_RUN`); raw receipt JSON unchanged in the export; E2/E3 `producerProfile` from the embedded declaration.
6. Export **JSON** (the full evidence) and **CSV** from History.

Do not commit the exports, SKP files, receipts or notes.

## Evaluate the export automatically (no invented verdicts)

```powershell
bun tooling/research/acceptance-matrix.ts .\sibambo-benchmarks.json --attestations .\attestations.json --out .\acceptance
```

`acceptance-matrix.json/.csv` list, for all six cells, `rendererReady`, `provenanceMatched`, `sourceBound`, `visualNotes`, `exactVisualPair` (same verified source, scene and camera), `materialV2` (E4 only) and the two owner-supplied checks. Anything that cannot be derived from the export is `NOT_RUN`. The tool exits non-zero if any check is `FAIL`.

`attestations.json` is the owner's own statement and is the only source for native-producer and architect verdicts:

```json
{
  "e2:exact":  { "nativeProducer": true, "architectVerdict": "accepted", "reviewer": "owner" },
  "e2:visual": { "nativeProducer": true, "architectVerdict": "accepted", "reviewer": "owner" },
  "e3:exact":  { "nativeProducer": true, "architectVerdict": "accepted", "reviewer": "owner" },
  "e3:visual": { "nativeProducer": true, "architectVerdict": "accepted", "reviewer": "owner" },
  "e4:exact":  { "nativeProducer": true, "architectVerdict": "accepted", "reviewer": "owner" },
  "e4:visual": { "nativeProducer": true, "architectVerdict": "accepted", "reviewer": "owner" }
}
```

Write only what is true; omit a cell (or set `architectVerdict` to `"rejected"`) when it is not. Missing entries stay `NOT_RUN`.

## Evidence the owner should bring back

| Item | Provenance | Materials | Scene / camera | Architect review |
|---|---|---|---|---|
| HEAD SHA, Bun version, command statuses | receipt matched (`provenance-matched`), source bound | v1/v2 section recorded (`semanticMaterials.sectionVersion`) | active scene id and camera in the CSV | notes verbatim, reviewer role/experience/consent |
| `acceptance/acceptance-matrix.json` and `.csv` | per cell | `materialV2` | `exactVisualPair` | `architectVerdict` |

## Known qualifications

* Windows CI covers synthetic fixtures; it is not native evidence.
* The broad browser suite has **10 failing tests that fail identically on `main`** (see the PR comment for the per-test table); they are not caused by this PR and were not changed.
* The Vercel preview for PR #18 reports a contributor/team permission error for the PR creator; that is an infrastructure authorisation issue, not an application failure.
