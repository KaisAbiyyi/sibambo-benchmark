# Geometric fidelity (SIB-R1-ITCON-001 WP6)

Compares the geometry of each format with the `glb-standard` export of the same model, in world space (metres).

- **Surface distance** (all conditions): 1,000,000 area-weighted samples per side, seed `20261115`, exact point-to-triangle distance. Hausdorff is the larger of the two directional maxima over the samples. Chamfer is the mean of the two directional means. Both are also given relative to the reference diagonal.
- **AABB** (GLB conditions only): primitive instances matched by triangle count, material name and position. XKT and BOMC do not keep a comparable partition. The number of distinct embedded images and how many are byte-identical is reported too.

```
bun src/cli.ts run --list artifacts.json --root <artifact root> --out <dir> [--families M01,M02]
bun src/cli.ts csv --list artifacts.json --out <dir>
```

`artifacts.json` is a list of `{ familyId, condition, path, sha256 }`. Each pair runs in its own process. A pair that fails is recorded as `NOT_RUN` with the reason; run the command again to retry it.

Limits: the sampled Hausdorff distance is a lower bound of the true one. Surface distance does not see normals, UVs, materials or which side of a face is visible.

GLB specifics: SketchUp's exporter writes sheared node matrices. glTF requires matrices that split into translation, rotation and scale, and both glTF-Transform and three.js split them and drop the shear. This tool uses the matrices in the file, so a format converted through glTF-Transform (Draco, XKT) shows the loss as distance. The receipt notes the number of sheared nodes. A three.js viewer draws the standard and Meshopt files without the shear; that is not measured here.

BOMC specifics:

- The reader returns what `PreparedSceneViewport` draws in the scene marked active at export. Hidden objects and objects of other scenes are stored in the file but not compared; the receipt notes how many triangles that is. The GLB files have no scenes and may still contain objects that are hidden in that scene, which then shows up as reference-to-candidate distance.
- Section planes are not applied; the receipt notes how many are active.
- Textures are not decoded (`src/geometry-loader.ts`), because that needs browser image APIs. Encoded texture hashes are still checked.
- Faces with separate front and back groups are counted twice in area.
