# Statistical analysis (SIB-R1-ITCON-001 WP9)

Implements plan D16 and contract C7 on the frozen WP5 (loading) and WP6 (fidelity) evidence. It measures nothing.

```
python -m venv .venv && .venv/Scripts/pip install -r requirements.txt   # wheels only
python analyze.py --wp5 <wp5 dir> --fidelity <fidelity.csv> --models <dir with Mxx/standard.glb> --out <dir>
python -m unittest test_analyze.py
```

`<wp5 dir>` must hold `evidence/evidence.csv`, `manifest.wp5.json`, `cells-merged.csv` and `sketchup-web-trials.csv`. The input files stay private; only their SHA-256 values are written to `stats.json`.

## Method

- Unit of analysis is the model. Per model, condition and mode the value is the median of its trials (`cells-merged.csv`). A loading cell enters a test only with 5 ready trials (D15); other cells are listed in `results/missingness.csv`. Nothing is imputed.
- Paired Wilcoxon signed-rank, `zero_method='wilcox'`, two-sided, over the models both conditions have. Holm correction inside each family: `RQ1-size`, `RQ2-loading`, `RQ3-fidelity`.
- Comparisons: BOMC Visual against GLB Standard, GLB Meshopt, GLB Draco and XKT; BOMC Exact against the SKP (source bytes for size, SketchUp for Web for loading) and GLB Standard.
- Effect: Hodges–Lehmann estimate of the paired difference with a 95 % percentile bootstrap CI (10,000 resamples of models, seed 20261115), and the matched-pairs rank-biserial correlation. Sizes are compared as log ratios and reported as ratios. Loading uses the fully-ready time in ms; the median of per-model ratios is added for reading.
- Fidelity tests use the 11 models in which BOMC and the standard GLB show the same content (WP6 summary v1.0, section 3); in the other 13 the BOMC distance comes from hidden objects or image entities. GLB Standard is the fidelity reference, so BOMC Exact against GLB Standard is not tested.
- `RQ2-loading-sensitivity-memory` repeats the loading tests without every cell that has a trial marked as high memory pressure.
- RQ4 (architects) is `NOT_RUN` until the WP7 responses exist. `wilson` and `kendall_w` are implemented and tested for that step.

## Outputs

`stats.json`, `results/{size,load,fidelity,architect,missingness,tests}.csv`, `figures/{size_vs_skp,load_vs_instances,pareto}.pdf`. Two runs on the same inputs give byte-identical files. Instance counts are the mesh-referencing nodes of each `standard.glb`.
