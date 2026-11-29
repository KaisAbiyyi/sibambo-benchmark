# Pinned GLB toolchain and what each step really does

## Pins

| Package | Version | Role |
|---|---|---|
| `@gltf-transform/cli` | 4.5.1 | IO control, supplementary or legacy Meshopt, and Draco |
| `gltfpack` | 1.2 | WP3 research Meshopt, Windows executable SHA-256 `ff64f45e84aac9a1f58880e40934b3f29277413e2d0b3ed257322261ec021d2b` |
| `@gltf-transform/core` / `functions` / `extensions` | 4.5.1 | Same release line; used to decode and measure |
| `meshoptimizer` | 1.2.0 | Meshopt encoder (CLI) and decoder (measurement) |
| `draco3dgltf` | 1.5.7 | Draco encoder (CLI) and decoder (measurement) |

`convert` re-reads each package's installed `package.json` and **refuses to run on any drift** from these pins. The pins live in `tooling/glb-baselines/package.json` with its own `bun.lock`; the package is outside the root Bun workspace, so the root lockfile and the Benchmark application are untouched.

## Effective operations (read from the pinned 4.5.1 source, not from the CLI help text)

The dedicated commands are **not compression-only**. The generic `optimize` command is refused outright because it additionally welds, simplifies and processes textures.

| Step | CLI command | What the pinned code applies |
|---|---|---|
| IO control | `copy` | Parse to glTF-Transform's document and serialize again. No intentional change. Recorded so the IO effect can be separated from the compression effect. |
| Research Meshopt | gltfpack `-cc -kn -km -ke -vpf -vtf -vn 10 -vc 8` | Requires `EXT_meshopt_compression` and compressed mesh streams. POSITION and TEXCOORD accessors remain FLOAT. The EXPONENTIAL filter can still alter their values. |
| Supplementary or legacy Meshopt | glTF-Transform `meshopt` (`--level high`, all quantize flags explicit) | `meshopt()` is a wrapper over `reorder(target: size)` → `quantize()` → `EXT_meshopt_compression`. Vertex and index order change. Positions, texcoords, colors, and weights are quantized and node transforms can change to compensate. At level `high` the extension uses the lossy `FILTER` method for normals. |
| Draco | `draco` (`--method edgebreaker`, all quantize flags explicit) | `KHR_draco_mesh_compression` with encoder quantization (`DRACO_DEFAULTS`: position 14, normal 10, color 8, texcoord 12, generic 12 bits). Edgebreaker may change triangle and vertex order. |

Neither command touches texture images. That is **verified per file** (SHA-256 of every embedded image before and after), not assumed.

Flags are passed explicitly (`DEFAULT_RECIPES` in `src/convert.ts`) instead of relying on the CLI's defaults, so a future default change can never silently alter a row. Quantization differences between the two codecs (and between meshopt's 14/8-bit and Draco's 14/10-bit normals) are therefore a documented property of each recipe, not an uncontrolled difference. A matched-precision ablation is a separate, optional experiment (issue #19, "Expansion") and is not part of the core baseline.

## Receipts and lineage

For every step the receipt records: the argv (`node @gltf-transform/cli/bin/cli.js <command> <in> <out> <flags>`), duration, exit code, the last stderr lines, a full log file, the output's size / SHA-256 / extensions read **from the file**, the ratio to the Standard bytes, and a geometry comparison against both the Standard GLB and the `copy` control. The input is the exact Standard file; `derivativeCondition` writes its SHA-256 as `lineage.parentSha256`. The validator then requires that this equals the family's Standard artifact hash.

Fail-closed rules before and after conversion:

* the Standard must be a valid self-contained GLB 2.0 (`src/glb.ts`);
* a Standard that already uses `EXT_meshopt_compression`, `KHR_draco_mesh_compression` or `KHR_mesh_quantization` is rejected;
* the output directory must differ from the Standard's directory;
* a non-zero exit, a missing output, an unreadable output, a missing expected extension, an unrelated compression extension, or an output byte-identical to the Standard (a no-op) marks the step `FAIL` and no manifest condition can be produced from it;
* resume (`SKIPPED_RESUMED`) is allowed only when the input hash, the flags and the output hash all still match the previous receipt; `--force` rebuilds everything.

### WP3 research CLI

`convert --steps meshopt --gltfpack <pinned-executable>` checks the executable digest before spawning. Use `SIB_GLTFPACK` when the flag is absent. Missing or drifting binaries, failures, timeouts, invalid output and uncompressed substitutes fail the step and produce no research manifest fragment. A fresh staged output is promoted after validation. Research Meshopt is always rebuilt. Receipts bind the pinned encoder, command, Standard hash, derivative hash and decoded stream totals.

For research runs, the current `<stem>.conversion-receipt.json` contains the invocation's `attemptId` and `manifestFragments`. Read fragments from that receipt. Research commits this evidence in one file replacement. Reusing a destination archives the previous sidecars and artifact bytes under `.meshopt-history/` before conversion checks start. Exceptions after admission leave a FAIL receipt with an empty fragments map when the destination allows publication. Use historical metadata for audit only.

Use `--steps meshopt-gt` for a separate supplementary file or `--legacy-meshopt` when explicitly reproducing the historical CLI and its original manifest fragment. GlTF-Transform historically produced genuinely compressed Meshopt with quantized geometry. The `sample` command continues to reproduce that historical synthetic evidence.

Use `validate <manifest> --research --root <artifact-dir> --measure` for the WP3 manifest. Its PASS Meshopt rows require the exact gltfpack recipe and encoder digest. A research artifact is always checked against its verified Standard parent, the byte ranges backing its required compressed views, and the decoded geometry. The `--measure` flag additionally reports the existing fidelity metrics.

## Measured fidelity (never inferred)

`src/geometry.ts` decodes both files (Meshopt and Draco decoders registered), flattens every mesh instance to **world space**, and compares **vertex sets without assuming order**, because Meshopt's reorder and Draco's edgebreaker both permute vertices and triangles. It reports triangle and vertex counts, bounding-box delta, two-sided maximum position deviation (absolute and relative to the bounding-box diagonal), maximum UV deviation, maximum normal deviation in degrees, equality of material names, node names, node extras and local transforms, and byte-equality of embedded textures. `exactGeometry` is `PASS` only when the decoded vertex set and triangle count are identical.

Result on the public synthetic surface (`samples/synthetic-fixture.*`, regenerate with `bun src/cli.ts sample --out samples --synthetic`):

| Output | Bytes vs Standard | Max position deviation | Max normal deviation | Node transforms | Textures | `exactGeometry` |
|---|---|---|---|---|---|---|
| `copy` control | 8760 vs 8764 | 0 | rounding only (< 2e-6°) | unchanged | identical | `PASS` |
| Meshopt | 57.7 % | ≈ 1.9e-4 (2.5e-5 of the diagonal) | ≈ 0.75° | **rewritten** | identical | `FAIL` (quantized) |
| Draco | 33.0 % | ≈ 1.6e-4 (2.0e-5 of the diagonal) | ≈ 0.18° | unchanged | identical | `FAIL` (quantized) |

This is a **toolchain demonstration on a 12×12 synthetic mesh**, not a research result about SketchUp models. It shows exactly why the manifest carries the effective operations and why `copy` re-serialization alone changes the file hash and size. The synthetic family is `public-synthetic`, has no SKP, and cannot be a five-way row.

## Decoder and loader compatibility

Verified here: files produced by these commands decode with `@gltf-transform/core` using the `meshoptimizer` and `draco3dgltf` decoders (that is how every measurement above is made). **Not verified here:** any browser viewer. A consumer needs a Meshopt decoder for `EXT_meshopt_compression`, a Draco decoder for `KHR_draco_mesh_compression`, and support for `KHR_mesh_quantization` on the Meshopt path. Before the loading experiment, the owner must record which viewer, which decoder builds and which versions were used, and confirm each of the three GLB files renders in it (the `rendering` gate). Do not attribute a viewer-specific difference solely to the codec.

## Determinism

The synthetic fixture uses only IEEE-754 correctly rounded operations and an uncompressed zlib stream, so it is **bit-identical on Bun (JavaScriptCore) and Node (V8)**; a test pins its Standard hash. The `copy`/`meshopt`/`draco` outputs are byte-identical across two independent runs on one machine (tested). Cross-OS equality is *reported* by CI (the last workflow step prints the hashes for Ubuntu and Windows) but is not asserted by a test. Observed once, in [run 42494182540](https://github.com/KaisAbiyyi/sibambo-benchmark/actions/runs/42494182540) and in the cloud development sandbox: all three environments produced identical derivative bytes (`copy` `9fe27229…a048` 8760 B, Meshopt `8ea306bc…a89b` 5060 B, Draco `252e2bf5…0cfa` 2896 B). That is one observation with one pinned toolchain on one fixture, not a guarantee for other models or toolchain versions.

## Texture handling

Texture processing is recorded per row (`none | recompressed | resized | other`). Compression-only derivatives must be `none`, and the receipt verifies identical image bytes. Texture compression (KTX2/Basis, WebP) and resizing are out of scope for the core five-way study; if a later ablation adds them, they must be separate rows with their own recipe so their effect is never mixed into the codec comparison.
