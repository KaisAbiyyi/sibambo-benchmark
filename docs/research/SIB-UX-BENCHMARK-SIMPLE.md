# Benchmark — one simple form (UX redesign)

Branch `claude/ux-simple-benchmark-20261109`, stacked on PR #24. Presentation only: no loader, hash check, provenance rule, timing definition, schema or export format changed.

## The journey

`Format → Files → Load 3D → automatic performance → optional comment → Save Benchmark`

* **One selector** lists every existing representation: BOMC 1.2 (Exact, Visual, Research), GLB (Standard, Meshopt, Draco), CleanPKG ZIP (E3) and Canonical JSON v3 (E2) in their profiles. BOMC/E3/E2 use the existing `loadBenchmark` path; GLB uses the existing five-way viewer (`openViewer`).
* **Two file pickers**: original SketchUp file (recommended) and the exported file. Provenance records and exporter receipts are optional, under *Add verification evidence*.
* **A prominent 3D viewport** and a **"Measured automatically"** strip: file size, first picture, fully ready, triangles, draw calls. *All measurements and evidence status* lists every recorded value and, in plain words, what could not be verified.
* **Optional comment**, optional reviewer details, one **Save Benchmark** button; afterwards *View saved benchmark* / *Start another*.
* **Saved benchmarks**, export (JSON/CSV; GLB JSON/CSV), import and filters moved to a collapsed section. Research tools (Five-way, E4 capture, Historical) are under **More**; saved results are at `/dataset`; `/` opens the form.

## Evidence integrity (unchanged rules, stated honestly in the UI)

* No provenance is fabricated. A file without a matching record is **file-only**. For GLB, exporter name/version/options and (for Meshopt/Draco) the Standard parent are recorded as *unverified* because the single form does not collect them; the original SketchUp file is recorded by hash only and its link to the export is operator-attested.
* Size comparison with the original is calculated only when the source binding verifies (provenance or exporter receipt); otherwise it is withheld with a warning, exactly as before.
* Choosing a different model clears the previous model's attachments and review fields.
* A GLB whose header does not match the selected codec is refused.
* GLB benchmarks are saved in the same local store the Five-way page reads (`sibambo-five-way-v1`), with two additive optional fields (`source`, `screenshot`).

## Verification (synthetic fixtures)

`bun run check` 0 errors / 0 warnings · unit 90/91 (the 1 failure is the Windows-path `capture-root` assertion, identical on the base) · Chromium 70 passed, 2 skipped (local-only E4), 2 failed (`viewer-recovery`, which need the owner's private S2 files and fail identically on the base). New `guided-benchmark.spec.ts` covers the selector, the BOMC journey, GLB Standard/Meshopt/Draco end to end, codec mismatch and 390 px; the existing one-form, history, evidence-binding and navigation specs were ported, not weakened.

## NOT_RUN / owner handoff

Real exporter output (Exact and Visual BOMC from SketchUp), GLB from the owner's SKP, native Windows/GPU performance and fidelity to the SketchUp source are `NOT_RUN` and owner-only. Owner steps: pick **BOMC 1.2 · Exact**, add the original `.skp` and the exported `.bomc`, optionally the provenance JSON and `performance.json`; press **Load 3D**; confirm the numbers shown are plausible, the evidence badge matches what you attached, then **Save Benchmark** and export JSON/CSV. Repeat for **BOMC · Visual** and the three GLB options. Report anything that needed engineering knowledge to understand.
