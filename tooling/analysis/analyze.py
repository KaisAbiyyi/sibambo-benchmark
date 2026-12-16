"""SIB-R1-ITCON-001 WP9 analysis (plan v1.0, D16 and C7).

Reads the frozen WP5 and WP6 evidence and writes per-model tables, paired
tests and figures. It measures nothing and never imputes a missing value.

    python analyze.py --wp5 <wp5 dir> --fidelity <fidelity.csv> \
        --models <dir with Mxx/standard.glb> --out <output dir>

Unit of analysis is the model. Per model and condition the value is the median
of its trials. Across models: paired Wilcoxon signed-rank (zero_method
'wilcox', two-sided), Holm correction inside each research-question family,
Hodges-Lehmann estimate with a 95 % percentile bootstrap CI (10,000 resamples
of models, seed 20261115) and the matched-pairs rank-biserial correlation.
Sizes are compared on the log scale and reported as ratios.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import struct
import sys
from pathlib import Path

import numpy as np
from scipy import stats

SEED = 20261115
RESAMPLES = 10_000
MIN_READY = 5  # D15: a loading cell needs 5 positive trials per mode

LOCAL_CONDITIONS = ["glb-standard", "glb-meshopt", "glb-meshopt-gt", "glb-draco", "xkt", "bomc-exact", "bomc-visual"]
SIZE_CONDITIONS = ["glb-standard", "glb-meshopt", "glb-draco", "xkt", "bomc-exact", "bomc-visual"]
FIDELITY_CONDITIONS = ["glb-meshopt", "glb-meshopt-gt", "glb-draco", "xkt", "bomc-exact", "bomc-visual"]
MODES = ["cold", "warm"]

# D16 comparison set, candidate first. "skp" is the source file for size and
# SketchUp Web for loading.
VISUAL_REFS = ["glb-standard", "glb-meshopt", "glb-draco", "xkt"]
EXACT_REFS = ["skp", "glb-standard"]

# WP6 summary v1.0 (2026-12-13), section 3: the models where BOMC and the
# standard GLB show the same content. In the other 13 the BOMC distance is
# caused by hidden objects or image entities, not by accuracy, so the RQ3
# tests use these 11 models; all 24 are reported descriptively.
SAME_CONTENT = ["M01", "M05", "M06", "M07", "M10", "M12", "M13", "M14", "M15", "M21", "M22"]


# ----------------------------------------------------------------- statistics

def walsh_median(d: np.ndarray) -> float:
    """Hodges-Lehmann one-sample estimate: median of all Walsh averages."""
    i, j = np.triu_indices(len(d))
    return float(np.median((d[i] + d[j]) / 2.0))


def bootstrap_hl(d: np.ndarray) -> tuple[float, float]:
    """95 % percentile bootstrap CI of the HL estimate, resampling models."""
    n = len(d)
    rng = np.random.default_rng(SEED)
    idx = rng.integers(0, n, size=(RESAMPLES, n))
    samples = d[idx]
    i, j = np.triu_indices(n)
    walsh = (samples[:, i] + samples[:, j]) / 2.0
    est = np.median(walsh, axis=1)
    lo, hi = np.percentile(est, [2.5, 97.5])
    return float(lo), float(hi)


def rank_biserial(d: np.ndarray) -> float | None:
    """Matched-pairs rank-biserial correlation, zeros dropped (as 'wilcox')."""
    nz = d[d != 0]
    if len(nz) == 0:
        return None
    ranks = stats.rankdata(np.abs(nz))
    plus = ranks[nz > 0].sum()
    minus = ranks[nz < 0].sum()
    return float((plus - minus) / (plus + minus))


def holm(pvalues: list[float | None]) -> list[float | None]:
    """Holm step-down adjusted p-values; None stays None."""
    present = [(p, k) for k, p in enumerate(pvalues) if p is not None]
    present.sort()
    m = len(present)
    out: list[float | None] = [None] * len(pvalues)
    running = 0.0
    for rank, (p, k) in enumerate(present):
        running = max(running, min(1.0, (m - rank) * p))
        out[k] = running
    return out


def wilson(successes: int, n: int, z: float = 1.959963984540054) -> tuple[float, float]:
    """Wilson score 95 % interval for a proportion."""
    if n == 0:
        raise ValueError("n must be positive")
    p = successes / n
    denom = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / denom
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
    return centre - half, centre + half


def kendall_w(matrix: np.ndarray) -> float:
    """Kendall's W for a raters x items matrix (average ranks, tie-corrected)."""
    m, n = matrix.shape
    ranks = np.vstack([stats.rankdata(row) for row in matrix])
    r = ranks.sum(axis=0)
    s = float(((r - r.mean()) ** 2).sum())
    ties = 0.0
    for row in matrix:
        _, counts = np.unique(row, return_counts=True)
        ties += float((counts**3 - counts).sum())
    return 12 * s / (m * m * (n**3 - n) - m * ties)


def paired_test(a: dict[str, float], b: dict[str, float], log_scale: bool) -> dict:
    """Paired comparison of candidate a against reference b over shared models."""
    shared = sorted(set(a) & set(b))
    only = sorted(set(a) ^ set(b))
    base = {"nPairs": len(shared), "models": shared, "unpairedModels": only, "scale": "log-ratio" if log_scale else "difference"}
    if len(shared) < 2:
        return {**base, "status": "NOT_RUN", "reason": f"only {len(shared)} paired model(s)"}
    x = np.array([a[k] for k in shared], dtype=float)
    y = np.array([b[k] for k in shared], dtype=float)
    d = np.log(x) - np.log(y) if log_scale else x - y
    nz = int((d != 0).sum())
    if nz == 0:
        return {**base, "status": "NOT_RUN", "reason": "all paired differences are zero"}
    res = stats.wilcoxon(d, zero_method="wilcox", alternative="two-sided")
    hl = walsh_median(d)
    lo, hi = bootstrap_hl(d)
    out = {
        **base,
        "status": "PASS",
        "reason": None,
        "nNonZero": nz,
        "wilcoxonStatistic": float(res.statistic),
        "p": float(res.pvalue),
        "hodgesLehmann": hl,
        "ci95": [lo, hi],
        "rankBiserial": rank_biserial(d),
        "candidateWins": int((d < 0).sum()),
        "referenceWins": int((d > 0).sum()),
        "ties": int((d == 0).sum()),
    }
    if log_scale:
        out["ratio"] = math.exp(hl)
        out["ratioCi95"] = [math.exp(lo), math.exp(hi)]
    return out


# --------------------------------------------------------------------- inputs

def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(newline="", encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def glb_instances(path: Path) -> int:
    """Number of nodes that reference a mesh in a GLB (mesh instances)."""
    with path.open("rb") as fh:
        header = fh.read(20)
        magic, _version, _length, chunk_len, chunk_type = struct.unpack("<4sIIII", header)
        if magic != b"glTF" or chunk_type != 0x4E4F534A:
            raise ValueError(f"{path}: not a GLB with a JSON chunk")
        doc = json.loads(fh.read(chunk_len))
    return sum(1 for node in doc.get("nodes", []) if "mesh" in node)


def load_inputs(args) -> dict:
    wp5 = Path(args.wp5)
    paths = {
        "evidence": wp5 / "evidence" / "evidence.csv",
        "manifest": wp5 / "manifest.wp5.json",
        "cells": wp5 / "cells-merged.csv",
        "sketchupWeb": wp5 / "sketchup-web-trials.csv",
        "fidelity": Path(args.fidelity),
    }
    manifest = json.loads(paths["manifest"].read_text(encoding="utf-8"))
    families = sorted(f["familyId"] for f in manifest["families"])
    skp_bytes = {f["familyId"]: f["source"]["skp"]["bytes"] for f in manifest["families"]}

    size: dict[str, dict[str, float]] = {c: {} for c in SIZE_CONDITIONS}
    size_missing = []
    for row in read_csv(paths["evidence"]):
        c = row["condition"]
        if c not in size:
            continue
        if row["status"] == "PASS" and row["bytes"] not in ("", "NOT_RUN"):
            size[c][row["familyId"]] = float(row["bytes"])
        else:
            size_missing.append((row["familyId"], c, row["status"], row["reason"]))
    size["skp"] = {k: float(v) for k, v in skp_bytes.items()}

    load: dict[tuple[str, str], dict[str, dict]] = {}
    for row in read_csv(paths["cells"]):
        planned, ready = int(row["planned"]), int(row["ready"])
        cell = {
            "planned": planned,
            "ready": ready,
            "ramPressureHigh": int(row["ramPressureHigh"] or 0),
            "medianFmfMs": float(row["medianFmfMs"]) if row["medianFmfMs"] else None,
            "medianReadyMs": float(row["medianReadyMs"]) if row["medianReadyMs"] else None,
            "dnfReasons": row["dnfReasons"],
        }
        load.setdefault((row["condition"], row["mode"]), {})[row["familyId"]] = cell
    web: dict[tuple[str, str], list[dict]] = {}
    for row in read_csv(paths["sketchupWeb"]):
        web.setdefault((row["familyId"], row["mode"]), []).append(row)
    for (fam, mode), rows in sorted(web.items()):
        ok = [r for r in rows if r["status"] == "ready"]
        load.setdefault(("sketchup-web", mode), {})[fam] = {
            "planned": len(rows),
            "ready": len(ok),
            "ramPressureHigh": 0,
            "medianFmfMs": float(np.median([float(r["firstMeaningfulFrameMs"]) for r in ok])) if ok else None,
            "medianReadyMs": float(np.median([float(r["fullyReadyMs"]) for r in ok])) if ok else None,
            "dnfReasons": ";".join(sorted({r["failureReason"] for r in rows if r["status"] != "ready"})),
        }

    fidelity: dict[str, dict[str, dict]] = {c: {} for c in FIDELITY_CONDITIONS}
    fidelity_missing = []
    for row in read_csv(paths["fidelity"]):
        if row["condition"] not in fidelity:
            continue
        if row["status"] == "PASS":
            fidelity[row["condition"]][row["family"]] = {k: float(row[k]) for k in ("hausdorff_m", "chamfer_m", "hausdorff_rel", "chamfer_rel")}
        else:
            fidelity_missing.append((row["family"], row["condition"], row["status"], row["reason"]))

    instances = {}
    if args.models:
        for fam in families:
            glb = Path(args.models) / fam / "standard.glb"
            if glb.exists():
                instances[fam] = glb_instances(glb)

    return {
        "paths": paths,
        "families": families,
        "size": size,
        "sizeMissing": size_missing,
        "load": load,
        "fidelity": fidelity,
        "fidelityMissing": fidelity_missing,
        "instances": instances,
    }


# ------------------------------------------------------------------- analysis

def load_values(load, condition: str, mode: str, field: str, drop_ram_high: bool = False) -> tuple[dict[str, float], list[tuple]]:
    """Per-model medians of cells that pass the D15 gate, plus excluded cells.

    drop_ram_high is the memory sensitivity analysis: it also drops every cell
    with at least one completed trial marked as high memory pressure."""
    values, excluded = {}, []
    for fam, cell in sorted(load.get((condition, mode), {}).items()):
        if drop_ram_high and cell["ramPressureHigh"] > 0:
            excluded.append((fam, condition, mode, "high memory pressure", ""))
        elif cell["ready"] >= MIN_READY and cell[field] is not None:
            values[fam] = cell[field]
        else:
            excluded.append((fam, condition, mode, f"{cell['ready']}/{cell['planned']} ready", cell["dnfReasons"]))
    return values, excluded


def comparisons() -> list[tuple[str, str]]:
    return [("bomc-visual", r) for r in VISUAL_REFS] + [("bomc-exact", r) for r in EXACT_REFS]


def run_family(name: str, tests: list[dict]) -> dict:
    adjusted = holm([t.get("p") for t in tests])
    for t, p in zip(tests, adjusted):
        t["pHolm"] = p
    return {"family": name, "correction": "holm", "tests": tests}


def analyse(data: dict) -> dict:
    families = []

    rq1 = []
    for cand, ref in comparisons():
        t = paired_test(data["size"][cand], data["size"][ref], log_scale=True)
        rq1.append({"metric": "bytes", "candidate": cand, "reference": "skp-source" if ref == "skp" else ref, **t})
    families.append(run_family("RQ1-size", rq1))

    def rq2_tests(drop_ram_high: bool) -> list[dict]:
        tests = []
        for mode in MODES:
            for cand, ref in comparisons():
                ref_cond = "sketchup-web" if ref == "skp" else ref
                a, _ = load_values(data["load"], cand, mode, "medianReadyMs", drop_ram_high)
                b, _ = load_values(data["load"], ref_cond, mode, "medianReadyMs", drop_ram_high)
                t = paired_test(a, b, log_scale=False)
                ratios = [a[k] / b[k] for k in t["models"]]
                t["medianPerModelRatio"] = float(np.median(ratios)) if ratios else None
                tests.append({"metric": "fullyReadyMs", "mode": mode, "candidate": cand, "reference": ref_cond, **t})
        return tests

    families.append(run_family("RQ2-loading", rq2_tests(False)))
    families.append(run_family("RQ2-loading-sensitivity-memory", rq2_tests(True)))

    rq3 = []
    for metric in ("hausdorff_rel", "chamfer_rel"):
        for ref in ["glb-meshopt", "glb-draco", "xkt"]:
            a = {k: v[metric] for k, v in data["fidelity"]["bomc-visual"].items() if k in SAME_CONTENT}
            b = {k: v[metric] for k, v in data["fidelity"][ref].items() if k in SAME_CONTENT}
            t = paired_test(a, b, log_scale=False)
            rq3.append({"metric": metric, "subset": "same-content-11", "candidate": "bomc-visual", "reference": ref, **t})
    families.append(run_family("RQ3-fidelity", rq3))

    not_run = [
        {"family": "RQ3-fidelity", "candidate": "bomc-exact", "reference": "glb-standard", "status": "NOT_RUN",
         "reason": "glb-standard is the fidelity reference; the per-model distance of bomc-exact is reported descriptively"},
        {"family": "RQ4-architect", "status": "NOT_RUN",
         "reason": "WP7 architect responses not collected; Friedman, Kendall's W and Wilson CIs run when the joined responses exist"},
    ]
    return {"families": families, "notRun": not_run}


def describe(data: dict) -> dict:
    out = {"size": {}, "load": {}, "fidelity": {}}
    std = data["size"]["glb-standard"]
    for c in SIZE_CONDITIONS + ["skp"]:
        vals = data["size"][c]
        ratios = [vals[k] / std[k] for k in sorted(vals) if k in std]
        out["size"][c] = {"n": len(vals), "medianBytes": float(np.median(list(vals.values()))), "medianRatioToGlbStandard": float(np.median(ratios))}
    for mode in MODES:
        out["load"][mode] = {}
        base, _ = load_values(data["load"], "glb-standard", mode, "medianReadyMs")
        for c in LOCAL_CONDITIONS + ["sketchup-web"]:
            vals, excl = load_values(data["load"], c, mode, "medianReadyMs")
            ratios = [vals[k] / base[k] for k in sorted(vals) if k in base]
            out["load"][mode][c] = {
                "nIncluded": len(vals),
                "nExcluded": len(excl),
                "medianFullyReadyMs": float(np.median(list(vals.values()))) if vals else None,
                "medianRatioToGlbStandard": float(np.median(ratios)) if ratios else None,
            }
    for c in FIDELITY_CONDITIONS:
        vals = data["fidelity"][c]
        out["fidelity"][c] = {
            "n": len(vals),
            "medianHausdorffRel": float(np.median([v["hausdorff_rel"] for v in vals.values()])),
            "medianChamferRel": float(np.median([v["chamfer_rel"] for v in vals.values()])),
        }
    return out


# -------------------------------------------------------------------- outputs

def write_csv(path: Path, header: list[str], rows: list[list]) -> None:
    with path.open("w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh, lineterminator="\n")
        w.writerow(header)
        w.writerows(rows)


def fmt(v) -> str:
    if v is None:
        return ""
    if isinstance(v, float):
        return repr(v)
    return str(v)


def write_tables(data: dict, result: dict, out: Path) -> None:
    res = out / "results"
    res.mkdir(parents=True, exist_ok=True)
    std = data["size"]["glb-standard"]
    skp = data["size"]["skp"]

    rows = []
    for fam in data["families"]:
        for c in SIZE_CONDITIONS:
            v = data["size"][c].get(fam)
            rows.append([fam, c, fmt(v), fmt(skp.get(fam)),
                         fmt(v / std[fam] if v is not None and fam in std else None),
                         fmt(v / skp[fam] if v is not None and fam in skp else None)])
    write_csv(res / "size.csv", ["familyId", "condition", "bytes", "skpBytes", "ratioToGlbStandard", "ratioToSkp"], rows)

    rows, missing = [], []
    for fam in data["families"]:
        for c in LOCAL_CONDITIONS + ["sketchup-web"]:
            for mode in MODES:
                cell = data["load"].get((c, mode), {}).get(fam)
                if cell is None:
                    if c == "sketchup-web":
                        continue
                    missing.append([fam, "RQ2", c, mode, "NOT_RUN", "no loading cell"])
                    continue
                included = cell["ready"] >= MIN_READY
                rows.append([fam, c, mode, cell["planned"], cell["ready"], fmt(cell["medianFmfMs"]), fmt(cell["medianReadyMs"]),
                             "true" if included else "false", cell["dnfReasons"]])
                if not included:
                    missing.append([fam, "RQ2", c, mode, "EXCLUDED", f"{cell['ready']}/{cell['planned']} ready; {cell['dnfReasons']}"])
    write_csv(res / "load.csv", ["familyId", "condition", "mode", "planned", "ready", "medianFmfMs", "medianFullyReadyMs", "includedInTests", "dnfReasons"], rows)

    rows = []
    for fam in data["families"]:
        for c in FIDELITY_CONDITIONS:
            v = data["fidelity"][c].get(fam)
            if v is None:
                missing.append([fam, "RQ3", c, "", "NOT_RUN", "no fidelity row"])
                continue
            rows.append([fam, c, fmt(v["hausdorff_m"]), fmt(v["chamfer_m"]), fmt(v["hausdorff_rel"]), fmt(v["chamfer_rel"])])
    write_csv(res / "fidelity.csv", ["familyId", "condition", "hausdorffM", "chamferM", "hausdorffRel", "chamferRel"], rows)

    for fam, c, status, reason in data["sizeMissing"]:
        missing.append([fam, "RQ1", c, "", status, reason])
    for fam, c, status, reason in data["fidelityMissing"]:
        missing.append([fam, "RQ3", c, "", status, reason])
    for fam in data["families"]:
        missing.append([fam, "RQ4", "all", "", "NOT_RUN", "architect responses not collected"])
    write_csv(res / "missingness.csv", ["familyId", "rq", "condition", "mode", "status", "reason"], sorted(missing))

    write_csv(res / "architect.csv", ["status", "reason"], [["NOT_RUN", "WP7 architect responses not collected"]])

    rows = []
    for fam in result["families"]:
        for t in fam["tests"]:
            rows.append([fam["family"], t["metric"], t.get("mode", ""), t["candidate"], t["reference"], t["status"], t["nPairs"],
                         fmt(t.get("wilcoxonStatistic")), fmt(t.get("p")), fmt(t.get("pHolm")), t["scale"],
                         fmt(t.get("hodgesLehmann")), fmt(t.get("ci95", [None, None])[0]), fmt(t.get("ci95", [None, None])[1]),
                         fmt(t.get("ratio")), fmt(t.get("ratioCi95", [None, None])[0]), fmt(t.get("ratioCi95", [None, None])[1]),
                         fmt(t.get("rankBiserial")), fmt(t.get("medianPerModelRatio")), t.get("reason") or ""])
    write_csv(res / "tests.csv", ["family", "metric", "mode", "candidate", "reference", "status", "nPairs", "wilcoxonStatistic", "p", "pHolm",
                                  "scale", "hodgesLehmann", "ci95Low", "ci95High", "ratio", "ratioCi95Low", "ratioCi95High",
                                  "rankBiserial", "medianPerModelRatio", "reason"], rows)


def write_figures(data: dict, out: Path) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    matplotlib.rcParams.update({"svg.hashsalt": str(SEED), "pdf.fonttype": 42})
    fig_dir = out / "figures"
    fig_dir.mkdir(parents=True, exist_ok=True)
    meta = {"CreationDate": None, "Producer": "SIB-R1 WP9 analyze.py"}
    markers = dict(zip(LOCAL_CONDITIONS + ["sketchup-web"], "osD^vXP*"))

    fig, ax = plt.subplots(figsize=(6, 4.5))
    skp = data["size"]["skp"]
    for c in SIZE_CONDITIONS:
        fams = sorted(f for f in data["size"][c] if f in skp)
        ax.scatter([skp[f] for f in fams], [data["size"][c][f] for f in fams], label=c, marker=markers[c], s=18)
    ax.set_xscale("log"); ax.set_yscale("log")
    ax.set_xlabel("SKP size (bytes)"); ax.set_ylabel("File size (bytes)")
    ax.legend(fontsize=7); fig.tight_layout()
    fig.savefig(fig_dir / "size_vs_skp.pdf", metadata=meta); plt.close(fig)

    fig, ax = plt.subplots(figsize=(6, 4.5))
    inst = data["instances"]
    for c in LOCAL_CONDITIONS:
        vals, _ = load_values(data["load"], c, "cold", "medianReadyMs")
        fams = sorted(f for f in vals if f in inst)
        ax.scatter([inst[f] for f in fams], [vals[f] for f in fams], label=c, marker=markers[c], s=18)
    ax.set_xscale("log"); ax.set_yscale("log")
    ax.set_xlabel("Mesh instances in glb-standard"); ax.set_ylabel("Cold fully-ready median (ms)")
    ax.legend(fontsize=7); fig.tight_layout()
    fig.savefig(fig_dir / "load_vs_instances.pdf", metadata=meta); plt.close(fig)

    points = pareto_points(data)
    fig, ax = plt.subplots(figsize=(6, 4.5))
    for p in points:
        ax.scatter(p["sizeRatio"], p["readyRatio"], marker=markers[p["condition"]], s=40 if p["front"] else 18,
                   edgecolors="black" if p["front"] else "none", label=p["condition"])
        ax.annotate(f"{p['condition']}\nH={p['hausdorffRel']:.2g}", (p["sizeRatio"], p["readyRatio"]), fontsize=6,
                    xytext=(4, 4), textcoords="offset points")
    ax.set_xscale("log"); ax.set_yscale("log")
    ax.set_xlabel("Median size ratio to glb-standard"); ax.set_ylabel("Median cold fully-ready ratio to glb-standard")
    ax.set_title("Outlined: not dominated on size, time and Hausdorff", fontsize=8)
    fig.tight_layout(); fig.savefig(fig_dir / "pareto.pdf", metadata=meta); plt.close(fig)


def pareto_points(data: dict) -> list[dict]:
    """Per condition: median per-model ratios on models with all three values."""
    std_size = data["size"]["glb-standard"]
    std_ready, _ = load_values(data["load"], "glb-standard", "cold", "medianReadyMs")
    points = []
    for c in ["glb-standard", "glb-meshopt", "glb-draco", "xkt", "bomc-exact", "bomc-visual"]:
        ready, _ = load_values(data["load"], c, "cold", "medianReadyMs")
        fid = data["fidelity"].get(c, {})
        fams = [f for f in sorted(ready) if f in std_ready and f in data["size"][c] and (c == "glb-standard" or f in fid)]
        if not fams:
            continue
        points.append({
            "condition": c,
            "n": len(fams),
            "sizeRatio": float(np.median([data["size"][c][f] / std_size[f] for f in fams])),
            "readyRatio": float(np.median([ready[f] / std_ready[f] for f in fams])),
            "hausdorffRel": 0.0 if c == "glb-standard" else float(np.median([fid[f]["hausdorff_rel"] for f in fams])),
        })
    for p in points:
        p["front"] = not any(
            q is not p and q["sizeRatio"] <= p["sizeRatio"] and q["readyRatio"] <= p["readyRatio"] and q["hausdorffRel"] <= p["hausdorffRel"]
            and (q["sizeRatio"], q["readyRatio"], q["hausdorffRel"]) != (p["sizeRatio"], p["readyRatio"], p["hausdorffRel"])
            for q in points)
    return points


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--wp5", required=True)
    ap.add_argument("--fidelity", required=True)
    ap.add_argument("--models", help="directory holding Mxx/standard.glb, for instance counts")
    ap.add_argument("--out", required=True)
    ap.add_argument("--no-figures", action="store_true")
    args = ap.parse_args(argv)

    data = load_inputs(args)
    result = analyse(data)
    out = Path(args.out)
    write_tables(data, result, out)
    doc = {
        "schema": "sib-r1-itcon/wp9-stats/v1",
        "plan": "MASTER_IMPLEMENTATION_PLAN SIB-R1-ITCON-001 v1.0 D16/C7",
        "settings": {"seed": SEED, "bootstrapResamples": RESAMPLES, "ciMethod": "percentile", "minReadyTrials": MIN_READY,
                     "wilcoxon": "scipy.stats.wilcoxon zero_method=wilcox two-sided", "correction": "holm within RQ family",
                     "loadMetric": "fullyReadyMs median per model and mode", "scipy": __import__("scipy").__version__,
                     "numpy": np.__version__},
        "inputs": {k: {"path": p.name, "sha256": sha256(p)} for k, p in sorted(data["paths"].items())},
        "models": data["families"],
        "instances": data["instances"],
        "descriptive": describe(data),
        "pareto": pareto_points(data),
        **result,
    }
    (out / "stats.json").write_text(json.dumps(doc, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    if not args.no_figures:
        write_figures(data, out)
    print(f"wrote {out / 'stats.json'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
