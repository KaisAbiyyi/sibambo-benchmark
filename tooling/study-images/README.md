# Study images (SIB-R1-ITCON-001, WP7)

Takes the images that architects rate: one fixed viewpoint per model, six formats, the same camera, size and light.

| What | Choice |
| --- | --- |
| Image | 1920 × 1080, drawn at twice the size and averaged down |
| Light | 0.5 ambient + 0.38 key + 0.12 fill, linear, directions set by the viewpoint only; no shadows, no tone mapping |
| Edge lines | off for every format (BOMC stores them, xeokit makes its own, GLB has none) |
| Kept from each format | geometry, normals, colours, textures, transparency, hidden objects, and any reader defect |
| GLB | three.js `GLTFLoader`. XKT: xeokit, with the colour and flat-light fixes in `src/sdk-patch.ts`. BOMC: this repository's reader and viewport, in the scene active at export |

```
bun src/cli.ts capture --root <corpus> --artifacts <artifacts.json> --shots <shots.json> --out <restricted folder> --temp <folder> --chrome <chrome.exe>
bun src/cli.ts code --images <restricted folder> --key <blinding-key.csv> --out <new empty folder>
bun test ./test
```

`capture` refuses a model file whose SHA-256 is not the frozen one, and its file names show the format: never share that folder.
`code` checks each image against its receipt, writes `B1/B1-A.png` and so on, and prints counts only.

`sketchup/reference.rb` takes the labelled SketchUp reference. A person runs it in SketchUp on copies of the models; it saves nothing.
No model, viewpoint file, image or key belongs in this public repository.
