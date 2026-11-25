# WP3 XKT baseline

This standalone tooling package implements `xkt-1.3.2-tex4`. Its xeokit dependencies are isolated from the Benchmark application and workspace packages. Use the committed Bun lockfile with `bun install --frozen-lockfile`, Bun for the CLI and the owner's Node.js runtime for the converter.

From this directory, set `TEMP`, `TMP` and any package cache to a project-owned scratch directory on D: before running the commands. Put every output on D:.

```text
bun src/cli.ts prepare --standard <original.glb> --out-dir <fresh-prep-dir>
bun src/cli.ts convert --prepared-report <fresh-prep-dir/original.tex4.report.json> --out-dir <runs-dir>
bun src/cli.ts inspect --xkt <path from the PASS receipt>
bun src/cli.ts harness-assets --out-dir <local-harness-dir>
```

`prepare` keeps aligned images with at least 256 pixels byte-identical. Images under that strict area threshold are resized to the next multiples of four with a 16-pixel floor. Other unaligned images round up to the next multiples of four without the floor. Resizing uses Lanczos3 fill and PNG compression level 9. The approved oracle covers `443×443 → 444×444`, `1×3 → 16×16`, `4×24 → 16×24` and `4×64 → 4×64` byte-identical.

Each conversion creates a fresh `xkt-*` directory containing the staged Basis encoder, process log and `conversion-receipt.json`. Use the output path and SHA-256 only when that run's receipt reports PASS. The receipt records Standard and prepared file identities, the preparation report hash, command and tool versions, CLI, default configuration, lockfile and Basis hashes, and XKT output and inspection results. The D15 1,800-second timeout applies to the child process. A timeout is FAIL with a DNF reason. Failed attempts publish no output identity even when the converter leaves diagnostic bytes in its run directory.

Inspection checks the compressed XKT v12 texture table and the KTX2 identifier, nonzero dimensions and levels, and bounded descriptor and level payload spans. It reports invalid texture indices. The CLI exits nonzero for invalid textures or invalid structure. The synthetic browser smoke exercises actual decoding through the pinned SDK. Structural inspection does not measure original image fidelity. [KTX2 format specification](https://registry.khronos.org/KTX/specs/2.0/ktxspec.v2.html)

Serve the materialized harness and a qualified artifact from one loopback origin. Open `index.html?src=<same-origin XKT path>` and read `window.__trial`. The harness exposes the first post-load render and a later rendered frame with zero pending texture transcodes. Formal measurement still requires WP4 E-TIMING.

```text
bun run check
bun run test
node test/harness-smoke.mjs <materialized-harness-dir> <public-synthetic.xkt> <Chrome executable>
```

The browser smoke uses the Benchmark root's locked Playwright installation. It serves only the supplied synthetic fixture and harness assets on loopback.
