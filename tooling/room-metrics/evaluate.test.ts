import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { F3A_SYNTHETIC_DATASET } from './upstream/sib-f3a-synthetic-fixtures';
import { evaluateF3D, F3D_PROVENANCE, rates } from './evaluate';

const fresh = () => structuredClone(F3A_SYNTHETIC_DATASET);
const reject = (mutate: (fixture: ReturnType<typeof fresh>) => void, message: RegExp) => {
  const f = fresh(); mutate(f);
  expect(() => evaluateF3D(f)).toThrow(message);
};
const raw = (tp: number, fp: number, fn: number) => ({ tp, fp, fn });
const triplet = (m: {tp: number; fp: number; fn: number}) => ({tp:m.tp, fp:m.fp, fn:m.fn});

describe('SIB-F3D frozen-source integrity', () => {
  test('vendored source files are byte-identical to the accepted F3A Git blobs', () => {
    for (const [file, expected] of [
      ['room-truth-contract.ts', F3D_PROVENANCE.truthContractBlobSha],
      ['sib-f3a-synthetic-fixtures.ts', F3D_PROVENANCE.fixtureBlobSha]
    ] as const) {
      const bytes = readFileSync(new URL('./upstream/' + file, import.meta.url));
      const gitBlob = createHash('sha1')
        .update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
      expect(gitBlob).toBe(expected);
    }
  });
  test('the pinned F3A dataset validates with the pinned schema', () => {
    expect(evaluateF3D(fresh()).provenance.detectorSourceSha)
      .toBe('33185ca80ede186f8a7a0298dde07bd5e3cf5d7a');
  });
});

describe('SIB-F3D independent synthetic baseline', () => {
  test('reproduces all fixture counts and distinct room/opening denominators', () => {
    const report = evaluateF3D(fresh());
    expect(report.schema).toBe('sibambo-f3d-synthetic-metrics-v1');
    expect(report.cases.map((c) => c.fixtureId)).toEqual([
      'courtyard-inner-ring', 'level-overlap', 'no-room-negative', 'wall-near-closed'
    ]);
    expect(report.cases.map((c) => [c.fixtureId, triplet(c.rooms), triplet(c.openings)])).toEqual([
      ['courtyard-inner-ring', raw(0,1,1), raw(0,0,0)],
      ['level-overlap', raw(1,1,1), raw(1,0,1)],
      ['no-room-negative', raw(0,1,0), raw(0,1,0)],
      ['wall-near-closed', raw(1,1,1), raw(1,0,0)]
    ]);
    expect(triplet(report.overall.rooms)).toEqual(raw(2,4,3));
    expect(triplet(report.overall.openings)).toEqual(raw(2,1,1));
    expect(report.overall.rooms.precision).toBeCloseTo(1/3, 12);
    expect(report.overall.rooms.recall).toBeCloseTo(2/5, 12);
    expect(report.overall.rooms.f1).toBeCloseTo(4/11, 12);
    expect(report.overall.openings.f1).toBeCloseTo(2/3, 12);
  });
  test('fixed split prevents holdout/development leakage; totals are micro not unweighted macro', () => {
    const report = evaluateF3D(fresh());
    expect(report.cases.filter((c) => c.split === 'holdout').map((c) => c.fixtureId))
      .toEqual(['courtyard-inner-ring']);
    expect(triplet(report.splits.development.rooms)).toEqual(raw(2,3,2));
    expect(triplet(report.splits.development.openings)).toEqual(raw(2,1,1));
    expect(triplet(report.splits.holdout.rooms)).toEqual(raw(0,1,1));
    expect(triplet(report.splits.holdout.openings)).toEqual(raw(0,0,0));
    expect(report.splits.holdout.openings.precision).toBeNull();
    expect(report.splits.holdout.openings.recall).toBeNull();
    expect(report.splits.holdout.openings.f1).toBeNull();
  });
  test('ambiguous/ignored prediction and nonconfirmed truth do not create FN', () => {
    const source = fresh();
    const courtyard = source.fixtures.find((f) => f.id === 'courtyard-inner-ring')!;
    courtyard.observations.rooms.push({
      candidateId: 'ignored-candidate', levelId: 'level-0', label: 'ignored',
      truthId: null, rationale: 'not selected for evaluation'
    });
    const output = evaluateF3D(source).cases[0];
    expect(output.rooms).toMatchObject({
      tp:0, fp:1, fn:1, ambiguousPredictions:1, ignoredPredictions:1,
      ambiguousTruth:1, excludedTruth:0
    });
    expect(output.openings).toMatchObject({ ambiguousPredictions:1, ambiguousTruth:1, fn:0 });
  });
  test('undefined denominators are null, not apparent perfect recall or accuracy', () => {
    expect(rates({
      tp: 0, fp: 0, fn: 0, ambiguousPredictions: 0,
      ignoredPredictions: 0, ambiguousTruth: 0, excludedTruth: 0
    })).toMatchObject({ precision:null, recall:null, f1:null });
  });
  test('is deterministic across fixture ordering and repeated invocations', () => {
    const input = fresh();
    const first = evaluateF3D(input);
    input.fixtures.reverse();
    expect(evaluateF3D(input)).toEqual(first);
    expect(evaluateF3D(input)).toEqual(evaluateF3D(input));
  });
  test('failure tags remain non-additive and explicitly associate affected cases', () => {
    const report = evaluateF3D(fresh());
    const f04 = report.failureTaxonomy.find((x) => x.failureId === 'F3A-04')!;
    expect(f04.fixtureIds).toEqual(['courtyard-inner-ring']);
    expect(triplet(f04.scores.rooms)).toEqual(raw(0,1,1));
    const f06 = report.failureTaxonomy.find((x) => x.failureId === 'F3A-06')!;
    expect(f06.fixtureIds).toEqual(['courtyard-inner-ring','no-room-negative']);
    expect(f06.scores.openings.ambiguousPredictions).toBe(1);
    expect(report.provenance.detectorExecution).toBe('NOT_RUN');
    expect(report.provenance.nativeAcceptance).toBe('NOT_RUN');
  });
});

describe('SIB-F3D fail-closed evaluation admission', () => {
  test('rejects fixture and split drift', () => {
    reject((f) => { f.splits.holdout.push('level-overlap'); }, /duplicate/);
    reject((f) => { f.splits.development.pop(); }, /cover/);
    reject((f) => { f.splits.holdout = []; }, /nonempty/);
  });
  test('rejects cross-level true positives and many-to-one truth assignments', () => {
    reject((f) => { f.fixtures[0].observations.rooms[0].levelId = 'level-1'; }, /same-level/);
    reject((f) => {
      f.fixtures[0].observations.rooms[1].label = 'TP';
      f.fixtures[0].observations.rooms[1].truthId = 'lower-room';
    }, /duplicate/);
  });
  test('rejects silently modified FN inventory and unknown/non-confirmed truth links', () => {
    reject((f) => { f.fixtures[0].expectedMisses.roomIds = []; }, /unmatched confirmed/);
    reject((f) => {
      f.fixtures[1].observations.rooms[1].label = 'TP';
      f.fixtures[1].observations.rooms[1].truthId = 'disputed-alcove';
    }, /confirmed/);
  });
  test('rejects private, non-synthetic, invalid opening and unbounded datasets', () => {
    reject((f) => { f.fixtures[0].artifactSha256 = 'f'.repeat(64) as never; }, /synthetic/);
    reject((f) => { f.detectorSourceSha = 'f'.repeat(40); }, /source SHA/);
    reject((f) => { (f.fixtures[0] as any).ownerSkpPath = 'D:/private/model.skp'; }, /unexpected property/);
    reject((f) => { f.fixtures[0].openings[0].relation = 'interior'; }, /confirmed opening/);
    reject((f) => { f.fixtures[0].rooms[0].boundary[0].x = Infinity; }, /coordinate/);
  });
});
