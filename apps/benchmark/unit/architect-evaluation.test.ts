import { describe, expect, test } from 'bun:test';
import type { BenchmarkRun } from '../src/lib/research/types';
import {
  ARCHITECT_CONSENT_VERSION, ARCHITECT_CRITERIA, ARCHITECT_EVALUATION_STORAGE_KEY, architectPairEligibility, createBlindAssignment, exportArchitectEvaluationBundleJson,
  createEmptyArchitectRatings, exportArchitectEvaluationsCsv, findArchitectPairs, saveArchitectEvaluation,
  type ArchitectEvaluation, type ArchitectEvaluationStorage
} from '../src/lib/research/architect-evaluation';

function run(id: string, profile: string, overrides: Partial<BenchmarkRun> = {}): BenchmarkRun {
  return {
    schemaVersion: 1, id, engine: 'e4', modelId: 'house', profile, fileName: id + '.bomc', artifactSha256: 'd'.repeat(64),
    createdAt: '2026-11-03T00:00:00.000Z', status: 'ready',
    provenance: {
      schema: 'sibambo-research-provenance-v1', engine: 'e4',
      artifact: { sha256: 'd'.repeat(64), bytes: 100, format: 'bomc-1.2', profile },
      producer: { label: 'test', sourceTreeSha256: 'a'.repeat(64) },
      model: { id: 'house', sourceSha256: 'b'.repeat(64), sourceBytes: 1000 },
      capture: { id: id, exportedAt: '2026-11-03T00:00:00.000Z', evidence: 'synthetic fixture', method: 'operator-attested' }
    },
    consumer: { commitSha: 'c'.repeat(40), sourceTreeSha256: 'e'.repeat(64), dirty: false, version: 'test' },
    environment: { userAgent: 'test-agent', platform: 'test-os', hardwareConcurrency: 8, deviceMemoryGiB: 16, timezone: 'Asia/Jakarta' },
    measurements: {}, diagnostics: { sceneId: 'scene-1' },
    renderer: {
      capturedAt: '2026-11-03T00:00:00.000Z', firstFrameAfterBuildMs: 10, firstFrameAtMs: 20, readyAtMs: 30,
      texturesSettledAfterBuildMs: 10, ready: true, backend: 'webgl2',
      camera: { position: [0, 0, 10], target: [0, 0, 0], up: [0, 1, 0] },
      viewport: { width: 1280, height: 720, pixelRatio: 1 },
      scene: {}, renderer: {}, resources: {},
      appearance: { viewMode: 'solid', faceStyle: 'shaded-textures', effects: { xray: false, ambientOcclusion: false } },
      frame: {}
    },
    warnings: [], error: null, screenshot: 'data:image/png;base64,c2FtcGxl',
    ...overrides
  };
}

function evaluation(overrides: Partial<ArchitectEvaluation> = {}): ArchitectEvaluation {
  const ratings = createEmptyArchitectRatings();
  return {
    schemaVersion: 1, consentVersion: ARCHITECT_CONSENT_VERSION, id: 'evaluation-1', protocolVersion: 'SIB-R1-ARCHITECT-AB-v1',
    exactRunId: 'exact-1', visualRunId: 'visual-1', modelId: 'house', sourceSha256: 'b'.repeat(64), sceneId: 'scene-1',
    evaluatorPseudonym: 'architect-01', sessionId: 'session-01', professionalRole: 'architect', experienceBand: '6-10',
    consentGranted: true, consentAt: '2026-11-03T00:00:00.000Z', createdAt: '2026-11-03T00:01:00.000Z',
    randomization: { assignmentId: 'assignment-1', exactSide: 'A', visualSide: 'B', assignedAt: '2026-11-03T00:00:30.000Z' },
    conditions: { sameDisplayConditions: true, sameAmbientLighting: true },
    ratingsA: ratings, ratingsB: { ...ratings },
    preferences: Object.fromEntries(ARCHITECT_CRITERIA.map(({ id }) => [id, 'TIE'])) as ArchitectEvaluation['preferences'],
    comments: '',
    ...overrides
  };
}

describe('controlled architect Exact-vs-Visual evaluation', () => {
  test('admits only matched E4 Exact/Visual pairs with source, scene, camera, viewport, display and build identity', () => {
    const exact = run('exact-1', 'exact');
    const visual = run('visual-1', 'visual');
    expect(architectPairEligibility(exact, visual).eligible).toBe(true);
    expect(findArchitectPairs([exact, visual])).toHaveLength(1);
    expect(findArchitectPairs([exact])).toHaveLength(0);
  });

  test('rejects source, scene and camera mismatches', () => {
    const visualRun = run('visual-1', 'visual');
    const visual = run('visual-1', 'visual', {
      provenance: {
        ...visualRun.provenance!,
        model: { id: 'house', sourceSha256: 'f'.repeat(64), sourceBytes: 1000 }
      },
      diagnostics: { sceneId: 'scene-2' },
      renderer: { ...visualRun.renderer!, camera: { position: [1, 0, 10] } }
    });
    const result = architectPairEligibility(run('exact-1', 'exact'), visual);
    expect(result.eligible).toBe(false);
    expect(result.reasons.some((reason) => reason.includes('Source SKP SHA'))).toBe(true);
    expect(result.reasons.some((reason) => reason.includes('scene identity'))).toBe(true);
    expect(result.reasons.some((reason) => reason.includes('Camera'))).toBe(true);
  });

  test('randomizes which hidden profile is shown as A without exposing profile labels', () => {
    expect(createBlindAssignment('exact-1', 'visual-1', 0, '2026-11-03T00:00:00.000Z').exactSide).toBe('A');
    expect(createBlindAssignment('exact-1', 'visual-1', 1, '2026-11-03T00:00:00.000Z').exactSide).toBe('B');
  });

  test('stores consented responses locally and exports the blinded mapping for analysis', () => {
    const values = new Map<string, string>();
    const storage: ArchitectEvaluationStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); }
    };
    const saved = saveArchitectEvaluation(evaluation(), storage);
    expect(saved).toHaveLength(1);
    expect(JSON.parse(values.get(ARCHITECT_EVALUATION_STORAGE_KEY) ?? '[]')).toHaveLength(1);
    const csv = exportArchitectEvaluationsCsv(saved);
    expect(csv).toContain('"exactSide"');
    expect(csv).toContain('"A"');
  });

  test('exports the actual blinded screenshots and the profile-to-sample mapping with responses', () => {
    const exact = run('exact-1', 'exact');
    const visual = run('visual-1', 'visual');
    const bundle = JSON.parse(exportArchitectEvaluationBundleJson([evaluation()], [exact, visual])) as Record<string, any>;
    expect(bundle.stimuli).toHaveLength(2);
    expect(bundle.stimuli.find((item: any) => item.id === 'exact-1').screenshot).toBe(exact.screenshot);
    expect(bundle.stimuli.find((item: any) => item.id === 'visual-1').screenshot).toBe(visual.screenshot);
    expect(bundle.sampleMapping[0].sampleA).toBe('exact-1');
    expect(bundle.sampleMapping[0].sampleB).toBe('visual-1');
    expect(bundle.missingRunIds).toHaveLength(0);
  });

  test('refuses to export a study bundle when a viewed screenshot is missing', () => {
    expect(() => exportArchitectEvaluationBundleJson([evaluation()], [run('exact-1', 'exact')])).toThrow(/actual viewed stimulus/);
  });

  test('rejects email-like evaluator identifiers', () => {
    const values = new Map<string, string>();
    const storage: ArchitectEvaluationStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); }
    };
    expect(() => saveArchitectEvaluation(evaluation({ evaluatorPseudonym: 'person@example.com' }), storage)).toThrow(/non-identifying pseudonym/);
  });

  test('requires consent and matched viewing conditions before accepting a response', () => {
    const values = new Map<string, string>();
    const storage: ArchitectEvaluationStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); }
    };
    expect(() => saveArchitectEvaluation(evaluation({ consentGranted: false as true }), storage)).toThrow(/consent/);
    expect(() => saveArchitectEvaluation(evaluation({ conditions: { sameDisplayConditions: false as true, sameAmbientLighting: true } }), storage)).toThrow(/matched display/);
  });
});
