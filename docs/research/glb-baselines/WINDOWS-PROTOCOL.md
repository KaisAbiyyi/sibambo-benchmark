# Windows owner-run protocol — five-way GLB / BOMC baseline

Everything here is an **owner gate**. The cloud tooling cannot export from SketchUp, run Windows browsers, time a GPU or judge appearance, and nothing below has been run. Each step names the file it produces and the `NOT_RUN` it replaces.

Never upload or commit a private SKP, GLB or BOMC. The manifest holds hashes, byte counts and relative file names only. Record `permission.status` before any artifact leaves the owner machine.

## 0. One family = one source, one scene

A *family* is exactly one source SKP identity and one controlled scene shared by all five conditions. Do not mix exporters, exporter options, SketchUp versions, scenes, cameras, viewports or lighting inside a family.

1. Copy the SKP into the artifact root and record `fileName`, SHA-256, byte count and the SketchUp version (`source`):
   ```powershell
   Get-FileHash .\model-a.skp -Algorithm SHA256
   (Get-Item .\model-a.skp).Length
   ```
2. Fix the scene (`scene`): scene id, camera position and target, optional FOV, viewport size, device pixel ratio and a lighting description. These values are reused verbatim for every condition and every trial. If a condition cannot honour them, that is a `FAIL` with a reason, not a silent change.

## 1. Produce the five artifacts

| Condition | Produce | Record |
|---|---|---|
| `glb-standard` | Export the SKP to GLB from SketchUp with **one** recorded recipe | exporter name, SketchUp/exporter/extension version, every option → an `exportRecipes` entry; the row's `producer.options` must equal it |
| `glb-meshopt`, `glb-draco` | `bun src/cli.ts convert --standard <standard.glb> --out-dir <derived> --manifest-prefix derived/` | paste the generated fragments; the parent hash is the Standard file you converted |
| `bomc-exact`, `bomc-visual` | Native producer on the same SKP | profile, producer version/options; `sourceSha256` = the SKP hash |

Confirm the Standard GLB is uncompressed and unquantized (`validate --root` checks this) and that the same source, not a re-saved copy, produced both BOMC files. Then:

```bash
bun src/cli.ts validate manifest.json --root <artifact-root> --measure
```

`--measure` decodes both derivatives and compares them with the Standard GLB; copy the numbers into each derivative's `decodedGeometry` gate. Expect `FAIL` for default Meshopt/Draco (they quantize). That is the finding, not an error.

Also record size metrics for every artifact:

```bash
bun src/cli.ts sizes <artifact...>
```

This reports raw bytes (artifact identity) plus gzip level 9 and brotli quality 11 transfer sizes at those fixed levels. Meshopt is designed to be combined with a general-purpose codec, so report raw and compressed sizes side by side and never mix them.

## 2. Analytical preservation (`analyticalPreservation` gate)

Compare against the **SKP**, not against another format's label. For each condition record what was actually checked and what survived: object/face/occurrence identities, scenes, material mappings, metadata and extras, topology, UVs and textures. Do not assume a GLB cannot store extension metadata: inspect the exported file (`extras`, `extensionsUsed`) and record what is really there. Do not assume a BOMC Exact label proves preservation: it needs its own check. Use `PASS`/`FAIL` with a reason; use `NOT_RUN` for anything not checked.

## 3. Loading experiment (`loading` gate)

### Fairness: pick and state the comparison

* **Common-viewer (normalized):** all five conditions rendered by one renderer so only the artifact differs. This is the cleanest codec comparison.
* **Product-native:** each format through its own production pipeline. Report it separately; do not attribute differences to the codec alone.

The common-viewer harness is **not part of this change** (it would require a GLB loader beside the Benchmark app, which belongs to another lock). It must emit, per trial, the fields below and nothing invented. BOMC conditions may use the existing Benchmark E4 path when the comparison is product-native.

### Definitions (record any deviation)

* **Cold:** a new browser process with a fresh, empty user-data directory (no extensions), artifact served from a local loopback static server. Record whether the OS file cache was cleared (for example with Sysinternals RAMMap *Empty → Standby List*) in the trial notes. If it was not, say so; do not call it a disk-cold result.
* **Warm:** the same browser process and profile after at least one complete prior load of the same artifact, then a fresh page load.
* **t0:** immediately before the artifact request begins.
* **First meaningful frame:** the first presented frame that draws the model (not an empty or loading canvas).
* **Fully ready:** geometry decoded, all requested textures decoded and uploaded, and one further frame presented. This is modelled on the Benchmark app's "textures settled" metric (first frame after the requested textures settle) but adds one presented frame, so do not compare it with a metric that has a different start/stop without stating the difference.
* Both are measured with `performance.now()` in the page, in milliseconds, as positive numbers.

### Controls

Same machine on mains power, High performance power plan, no other heavy applications, same display and scaling, window visible and unoccluded, same browser build with GPU acceleration on, and the same viewport/DPR/camera/scene/lighting for every trial. Record: Windows build, CPU, RAM, GPU and driver, browser name and full version, ANGLE backend, GPU memory if the browser reports it, and the decoder builds used for Meshopt and Draco. Capture `chrome://gpu` (or the equivalent) once per session. CPU, memory and renderer statistics are recorded only where actually measurable; unavailable values stay `NOT_RUN`. Do not report GPU frame time unless a real GPU timer was used. Do not claim any advantage over SketchUp Web.

### Randomized order, at least five trials

```bash
bun src/cli.ts plan --families model-a,model-b --seed 20261108 --out plan
```

writes:

* `trial-plan.json` / `trial-sheet.csv` — every condition gets the same number of cold and warm trials (default and recommended minimum **5**). Each family × mode is its own randomized block, so condition order is never fixed. The seed is recorded; the same seed reproduces the same order. `--trials` below 5 needs `--allow-fewer` and is stamped `belowRecommended`.
* `review-sheet.csv`, `blinding-key.json`, `blinding-key.csv` — see section 4.

Run the trials in `order`, filling `firstMeaningfulFrameMs`, `fullyReadyMs`, `failed` and `notes` in the sheet. A failed trial is recorded as failed, never dropped and never given a zero. Then copy the trials into the row's `loading.trials`. The validator accepts `loading: PASS` only with five or more positive cold **and** five or more positive warm trials; with fewer, the gate must be `FAIL` or `NOT_RUN` and say why.

Historical SketchUp/producer export times are descriptive only because host state was uncontrolled.

## 4. Architect fidelity review (`architectReview` gate)

1. For each family, capture one screenshot per condition from the **identical** camera, viewport and lighting (same fixed scene, same shot size). Name the files with the shot codes from `review-sheet.csv`, not the condition names.
2. Give the reviewer only `review-sheet.csv` and the coded images. Keep `blinding-key.*` away from the reviewer until every sheet is returned. Blinding is feasible only if file sizes, window chrome and filenames do not reveal the format; if it cannot be blind, record that.
3. For every shot the reviewer records: `acceptable` (yes/no), `defectCategories`, free-text `notes`, and optional pseudonym, role, experience and a consent flag. Preserve the raw notes verbatim; do not summarize them in the manifest.
4. Join the key only after submission. The gate is `PASS` only when the reviewer accepted the condition, `FAIL` when not, `NOT_RUN` when not reviewed. Never let the Exact label stand in for review.

Appearance acceptance and analytical preservation are different judgements; keep them in different gates.

## 5. Produce the evidence

```bash
bun src/cli.ts evidence manifest.json --out evidence --root <artifact-root> --measure
```

`evidence.json` and `evidence.csv` contain one row per family × condition: status and reason, bytes and SHA-256, ratios to the Standard GLB and to the source SKP, observed extensions and effective operations, all six gate statuses, cold/warm trial counts with median/min/max, the file-check result, and the family's five-way status. Only families with source, scene and **all five** conditions `PASS` count toward `qualifiedFiveWay`.

## Owner checklist

| # | Gate | Evidence to bring back | Status today |
|---|---|---|---|
| 1 | Permission to use each model | `permission` per family | NOT_RUN |
| 2 | Source SKP identity per family | `source` | NOT_RUN |
| 3 | SketchUp GLB export recipe and Standard GLB | `exportRecipes`, `glb-standard` | NOT_RUN |
| 4 | Meshopt/Draco derivatives from that exact file | `convert` receipt + fragments | Tooling READY; run NOT_RUN |
| 5 | BOMC 1.2 Exact and Visual from the same SKP | `bomc-*` rows | NOT_RUN |
| 6 | Controlled scene/camera/viewport/lighting | `scene` | NOT_RUN |
| 7 | Common-viewer harness decision and decoder versions | harness + versions | NOT_RUN |
| 8 | Cold/warm trials (≥ 5 each, randomized) | `loading.trials` | NOT_RUN |
| 9 | Analytical preservation vs the SKP | `analyticalPreservation` | NOT_RUN |
| 10 | Blinded architect review with raw notes | `review-sheet.csv`, key, notes | NOT_RUN |
| 11 | Paired statistics, CIs, effect sizes, Pareto, missingness matrix | analysis scripts on the evidence | NOT_RUN (after data exists) |
