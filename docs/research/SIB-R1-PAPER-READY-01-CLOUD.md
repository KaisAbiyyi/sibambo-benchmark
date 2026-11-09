# SIB-R1-PAPER-READY-01 — cloud implementation

**Scope:** Benchmark Research 01 paper-readiness tooling  
**Execution:** cloud code and hosted CI only  
**Canonical task:** Notion SIB-R1-PAPER-READY-01  
**Tracking issue:** https://github.com/KaisAbiyyi/sibambo-benchmark/issues/15  
**Implementation PR:** https://github.com/KaisAbiyyi/sibambo-benchmark/pull/16

## 1. Browser-local Exact size evidence package

The Research workspace accepts one owner-selected original SketchUp .skp, one E4 BOMC 1.2 Exact .bomc, an optional sibambo-research-provenance-v1 sidecar, and optional raw JSON/CSV/TXT/Markdown/LOG receipts.

The browser reads the exact selected bytes and computes source and artifact SHA-256 plus whole-file byte counts. It rejects non-BOMC or non-1.2 output, non-SKP source filenames, and sidecar artifact hash/byte mismatches. If the sidecar includes source SHA/bytes, those must match the selected SKP. A sidecar without both source bindings is classified PARTIAL_SOURCE_BINDING, not matched.

The downloaded ZIP contains:
- manifest.json with model/source identity, output identity, exact byte comparison, producer/runtime metadata and provenance status.
- measurements.csv with one model-specific measurement row.
- fidelity-status.json with geometry, UV, materials, textures, hierarchy and consumer-readback checks explicitly set to NOT_RUN.
- artifacts/source/ with the selected original SKP bytes.
- artifacts/bomc-exact/ with the selected BOMC bytes.
- benchmark/exact-run.json with the matching saved E4 Exact consumer observation and its screenshot when the selected source/output hashes and byte counts match exactly.
- receipts/ with the provenance sidecar and additional supplied receipts, each inventoried with browser-computed byte count and SHA-256.
- README.md describing scope and limitations.

### Browser resource and privacy limits

- Each binary artifact is limited to 128 MiB.
- Source + BOMC + receipts are limited to 256 MiB.
- At most 20 additional receipts are accepted, each up to 4 MiB.
- Binaries are processed in the browser and included in the ZIP downloaded by the owner. No upload endpoint, remote binary storage, Git LFS, or private artifact commit is introduced.
- The package builder's producer source-tree, producer commit, package/RBZ and loaded-runtime fields are operator-attested metadata, not a cryptographic producer signature.
- Raw supplied receipts are inventoried and preserved but are not independently authenticated by the package builder.

A lower byte count is not a fidelity result. The package always sets certified=false and all native fidelity/readback checks to NOT_RUN. Only the separate owner/Windows gate may qualify original native receipts, producer/runtime identity, source UV, consumer material/texture behavior and product fidelity.

## 2. Controlled architect Exact-versus-Visual A/B instrument

The instrument only offers E4 Exact/Visual pairs where both observations:
- are ready and include saved screenshots;
- share model ID, source SKP SHA-256 and source byte count;
- share consumer commit, source-tree fingerprint and version;
- share a persisted active scene ID;
- share camera/viewpoint, viewport dimensions/pixel ratio, renderer backend and renderer display/effect state;
- share recorded browser/device environment fields.

The capture route now writes the active scene ID into saved observation diagnostics. Historical observations without a scene ID are intentionally not eligible; re-capture both profiles with the same scene and conditions.

The evaluator sees only Sample A and Sample B. A browser cryptographic random bit assigns Exact to A or B; the reverse mapping is stored with the response. The response records:
- pseudonymous evaluator ID and session ID (no real name or email field);
- professional role and experience band;
- explicit consent and timestamp under the versioned SIB-R1-CONSENT-v1 wording;
- confirmation that display settings and ambient lighting were held constant;
- 1–5 / N/A ratings for geometry completeness, material/texture appearance, detail preservation, overall visual quality and professional suitability;
- pairwise preference (A/B/tie/N/A) for each criterion;
- open-ended observations.

Responses are stored in browser localStorage under sibambo-architect-evaluations-v1 and can be exported as a JSON study bundle or CSV. The JSON bundle includes the exact saved screenshots shown to evaluators and the matching run/source/profile/consumer metadata; the CSV preserves the randomized mapping for later analysis. Export responses before clearing site data or changing browser profiles. The JSON study bundle includes the exact saved screenshots shown to evaluators and their source/profile/consumer metadata, and export fails closed if any referenced screenshot is missing, so the viewed A/B stimuli remain tied to each response. The CSV preserves the randomized mapping. The instrument does not verify physical monitor calibration or ambient-light measurements; those conditions are evaluator-attested.

## 3. Research interpretation and exclusions

- This is a per-model Exact size evidence package, not a universal BOMC superiority claim.
- The existing SIB-R1-SIZE-REPORT-01 evidence classifications are unchanged: 18 historical observations remain PROVISIONAL; 3 native observations remain OWNER_ATTESTED; cloud_rehashed=no; no native product certification is implied.
- The 013 native performance failures and unresolved material/texture/source-UV checks remain open in their separate owner gate.
- Loading response time is conditional on size and fidelity being established and must be compared with SketchUp for Web under controlled device conditions if pursued.
- Export-time optimization is deferred and is not a Research 01 acceptance criterion.

## 4. Cloud verification

The dedicated Benchmark CI workflow runs:
1. bun install --frozen-lockfile
2. bun run check
3. Chromium installation for Playwright
4. bun run test (unit and browser tests)
5. bun run build

Synthetic test fixtures are test-only and never count as exporter evidence. Passing this workflow proves the cloud code path and test contract only; it does not run SketchUp, the Producer, Windows, or the owner/native fidelity gate.
