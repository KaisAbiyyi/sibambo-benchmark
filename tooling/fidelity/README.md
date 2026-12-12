# Geometric fidelity (SIB-R1-ITCON-001 WP6)

Compares the geometry of each format with the `glb-standard` export of the same model, in world space (metres).

- **Surface distance** (all conditions): 1,000,000 area-weighted samples per side, seed `20261115`, exact point-to-triangle distance. Hausdorff is the larger of the two directional maxima over the samples. Chamfer is the mean of the two directional means. Both are also given relative to the reference diagonal.
- **AABB** (GLB conditions only): primitive instances matched by triangle count, material name and position. XKT and BOMC do not keep a comparable partition.

```
bun src/cli.ts run --list artifacts.json --root <artifact root> --out <dir> [--families M01,M02]
bun src/cli.ts csv --list artifacts.json --out <dir>
```

`artifacts.json` is a list of `{ familyId, condition, path, sha256 }`. Each pair runs in its own process. A pair that fails is recorded as `NOT_RUN` with the reason; run the command again to retry it.

Limits: the sampled Hausdorff distance is a lower bound of the true one. Surface distance does not see normals, UVs, materials or which side of a face is visible. The BOMC reader returns the render groups the viewer receives, so faces with separate front and back groups are counted twice in area.
