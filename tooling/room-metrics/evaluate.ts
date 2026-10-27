import { F3A_BASE_SHA, validateF3AResearchDataset } from './upstream/room-truth-contract';
import type { F3AResearchDataset, ResearchFixture, Observation } from './upstream/room-truth-contract';

/**
 * SIB-F3D: independent scoring of F3A *designed* observations.
 * These labels are NOT outputs of a running room detector; never present scores
 * as measured field accuracy. F3B/F3C and owner data remain separate gates.
 */
export const F3D_PROVENANCE = {
  roomsAcceptedCommit: '6bc1e1f0d9533be5215b83fe47ce2d71ff4d3e15',
  truthContractBlobSha: 'd4dfedf8db36ad20b0548eb218fe333e95c57650',
  fixtureBlobSha: '19dcd32e84bb4a647c437afa2fc19165ae6f3919',
  detectorSourceSha: F3A_BASE_SHA,
  observationOrigin: 'synthetic-simulation',
  accuracyClaim: 'synthetic-label-regression-only',
  nativeAcceptance: 'NOT_RUN',
  detectorExecution: 'NOT_RUN'
} as const;

export type RawCounts = {
  tp: number; fp: number; fn: number;
  ambiguousPredictions: number; ignoredPredictions: number;
  ambiguousTruth: number; excludedTruth: number;
};
export type Metrics = RawCounts & { precision: number | null; recall: number | null; f1: number | null };
export type Pair = { rooms: Metrics; openings: Metrics };
export type CaseMetrics = {
  fixtureId: string; split: 'development' | 'holdout'; relatedFailureIds: string[];
  rooms: Metrics; openings: Metrics;
};
export type TaxonomyMetrics = { failureId: string; fixtureIds: string[]; scores: Pair };
export type F3DReport = {
  schema: 'sibambo-f3d-synthetic-metrics-v1';
  provenance: typeof F3D_PROVENANCE;
  datasetSchema: F3AResearchDataset['schema'];
  splits: { development: Pair; holdout: Pair };
  cases: CaseMetrics[];
  overall: Pair;
  failureTaxonomy: TaxonomyMetrics[];
  caveats: string[];
};

const empty = (): RawCounts => ({
  tp: 0, fp: 0, fn: 0, ambiguousPredictions: 0, ignoredPredictions: 0,
  ambiguousTruth: 0, excludedTruth: 0
});
const countsFields: (keyof RawCounts)[] = [
  'tp', 'fp', 'fn', 'ambiguousPredictions', 'ignoredPredictions', 'ambiguousTruth', 'excludedTruth'
];
function add(...rows: RawCounts[]): RawCounts {
  const out = empty();
  for (const row of rows) for (const field of countsFields) out[field] += row[field];
  return out;
}
/** Undefined denominators remain null, never 0 or perfect 1. */
export function rates(c: RawCounts): Metrics {
  for (const key of countsFields) if (!Number.isSafeInteger(c[key]) || c[key] < 0)
    throw new Error('F3D invalid nonnegative integer count: ' + key);
  const precision = c.tp + c.fp ? c.tp / (c.tp + c.fp) : null;
  const recall = c.tp + c.fn ? c.tp / (c.tp + c.fn) : null;
  const f1 = 2 * c.tp + c.fp + c.fn ? 2 * c.tp / (2 * c.tp + c.fp + c.fn) : null;
  return { ...c, precision, recall, f1 };
}
function scoreCategory(
  truth: ResearchFixture['rooms'] | ResearchFixture['openings'],
  observations: Observation[],
  expectedMisses: string[]
): Metrics {
  const base = empty();
  for (const entry of truth) {
    if (entry.status === 'ambiguous') base.ambiguousTruth++;
    if (entry.status === 'excluded') base.excludedTruth++;
  }
  for (const obs of observations) {
    switch (obs.label) {
      case 'TP': base.tp++; break;
      case 'FP': base.fp++; break;
      case 'ambiguous': base.ambiguousPredictions++; break;
      case 'ignored': base.ignoredPredictions++; break;
      default: throw new Error('F3D unexpected observation label');
    }
  }
  base.fn = expectedMisses.length;
  // Counts are additive within their own category, never mixed with alternate
  // opening-type/adjacency quality (not available in the F3A observation format).
  return rates(base);
}
function combine(rows: Pair[]): Pair {
  return {
    rooms: rates(add(...rows.map((row) => row.rooms))),
    openings: rates(add(...rows.map((row) => row.openings)))
  };
}
function scoreFixture(f: ResearchFixture, split: 'development' | 'holdout'): CaseMetrics {
  return {
    fixtureId: f.id, split, relatedFailureIds: [...f.relatedFailureIds].sort(),
    rooms: scoreCategory(f.rooms, f.observations.rooms, f.expectedMisses.roomIds),
    openings: scoreCategory(f.openings, f.observations.openings, f.expectedMisses.openingIds)
  };
}
export function evaluateF3D(input: unknown): F3DReport {
  // Reuse the exact pinned F3A producer contract ONLY for input admission; the
  // evaluator, aggregation, baselines and tests are owned by Benchmark.
  const dataset = validateF3AResearchDataset(input);
  if (dataset.detectorSourceSha !== F3D_PROVENANCE.detectorSourceSha)
    throw new Error('F3D mismatched detector source identity');
  const development = new Set(dataset.splits.development);
  const cases = dataset.fixtures.map((f) =>
    scoreFixture(f, development.has(f.id) ? 'development' : 'holdout')
  ).sort((a, b) => a.fixtureId.localeCompare(b.fixtureId, 'en'));
  const all = (items: CaseMetrics[]) => combine(items.map((c) => ({ rooms: c.rooms, openings: c.openings })));
  const taxonomyIds = [...new Set(cases.flatMap((c) => c.relatedFailureIds))].sort();
  return {
    schema: 'sibambo-f3d-synthetic-metrics-v1',
    provenance: F3D_PROVENANCE,
    datasetSchema: dataset.schema,
    splits: {
      development: all(cases.filter((c) => c.split === 'development')),
      holdout: all(cases.filter((c) => c.split === 'holdout'))
    },
    cases,
    overall: all(cases),
    failureTaxonomy: taxonomyIds.map((failureId) => {
      const selected = cases.filter((c) => c.relatedFailureIds.includes(failureId));
      return { failureId, fixtureIds: selected.map((c) => c.fixtureId), scores: all(selected) };
    }),
    caveats: [
      'Synthetic observations are hand-designed labels, not outputs of the detector or performance measurements.',
      'Precision/recall/F1 are count-based and only include confirmed truth and decided TP/FP predictions.',
      'Ambiguous/ignored predictions and ambiguous/excluded truth are accounted separately, not forced TP/FP/FN.',
      'A zero denominator is reported as null (not 0 or 100%).',
      'Failure taxonomy overlaps: a fixture can belong to multiple IDs; category totals must not be summed.',
      'Opening type, adjacency semantics and geometry IoU are not assessed by F3A TP/FP/FN labels.',
      'Holdout is a fixed synthetic regression split and must not be tuned to improve the reported score.',
      'F3B/F3C real detector predictions, native SKP, F3F and owner acceptance are NOT_RUN.'
    ]
  };
}
