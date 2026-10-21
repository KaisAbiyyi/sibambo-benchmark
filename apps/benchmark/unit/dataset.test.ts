import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { exportDatasetJson, exportEvaluationsCsv, exportRunsCsv, importDataset, loadDataset, MAX_RESEARCH_DATASET_JSON_BYTES, saveEvaluation, saveRun } from '../src/lib/research/dataset';
import { createRunObservation } from '../src/lib/research/observations';
import { VISUAL_CRITERIA, type BenchmarkRun, type ResearchDataset, type VisualEvaluation } from '../src/lib/research/types';

const key = 'sibambo-research-dataset-v1';
const memory = new Map<string, string>();
const priorWindow = globalThis.window;
beforeEach(() => {
	Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
		getItem: (name: string) => memory.get(name) ?? null,
		setItem: (name: string, value: string) => { memory.set(name, value); },
		removeItem: (name: string) => { memory.delete(name); }
	} } });
	memory.clear();
});

function run(overrides: Partial<BenchmarkRun> = {}): BenchmarkRun {
	return {
		schemaVersion: 1, id: 'run-1', engine: 'e1', modelId: 'sample', profile: 'default', fileName: 'sample.json', artifactSha256: null,
		createdAt: '2026-09-26T02:00:00.000Z', status: 'ready', provenance: null,
		consumer: { commitSha: 'abc', sourceTreeSha256: 'c'.repeat(64), dirty: false, version: 'test' },
		environment: { browser: 'test', platform: 'test' }, measurements: { geometryBuildMs: 12, parseDecodeMs: null, drawInstances: 3 }, diagnostics: {}, renderer: {
			capturedAt: '2026-09-26T02:00:01.000Z', firstFrameAfterBuildMs: 7, firstFrameAtMs: 123, readyAtMs: 140,
			texturesSettledAfterBuildMs: 14, ready: true, backend: 'webgl2', camera: { position: [0, 0, 1] }, viewport: { width: 800, height: 600, pixelRatio: 1 },
			scene: { meshCount: 2, instanceCount: 3, uniqueTriangles: 4 }, renderer: { initializationMs: 10, render: { calls: 8, triangles: 12 }, memory: { geometries: 2, textures: 1 } }, resources: { jsHeapBytes: 1024 }, appearance: {}, frame: {}
		},
		warnings: [], error: null, screenshot: null, ...overrides
	};
}

function evaluation(overrides: Partial<VisualEvaluation> = {}): VisualEvaluation {
	return {
		schemaVersion: 1, id: 'eval-1', runId: 'run-1', evaluatorId: 'reviewer', sessionId: 'session', referenceId: 'original-1', referenceNote: '',
		createdAt: '2026-09-26T02:01:00.000Z', ratings: Object.fromEntries(VISUAL_CRITERIA.map(({ id }) => [id, null])) as VisualEvaluation['ratings'], notes: '', ...overrides
	};
}

function provenance(overrides: Record<string, unknown> = {}) {
	return {
		schema: 'sibambo-research-provenance-v1' as const, engine: 'e1' as const,
		artifact: { sha256: 'a'.repeat(64), bytes: 128, format: 'tiered-json' as const, profile: 'default' },
		producer: { label: 'test producer' }, model: { id: 'sample' },
		capture: { id: 'capture-1', exportedAt: '2026-09-26T02:00:00.000Z', evidence: 'fixture', method: 'operator-attested' as const },
		...overrides
	};
}

function exportData(runs: BenchmarkRun[], evaluations: VisualEvaluation[] = []): string {
	return JSON.stringify({ schema: 'sibambo-research-dataset-v1', exportedAt: '2026-09-26T02:00:00.000Z', runs, evaluations } satisfies ResearchDataset);
}

describe('research dataset persistence', () => {
	test('stores only run metadata and evaluations and preserves N/A ratings', () => {
		saveRun(run());
		const saved = saveEvaluation(evaluation());
		expect(saved.runs).toHaveLength(1);
		expect(saved.evaluations[0].ratings.geometry).toBeNull();
		expect(JSON.stringify(loadDataset())).not.toContain('entities');
	});

	test('persists distinct camera observations from one load with the portable instrument manifest', () => {
		const manifest = {
			schema: 'sibambo-app-build-identity-v2', app: 'benchmark', fingerprintScheme: 'sibambo-app-closure-sha256-v1',
			sourceSha256: 'a'.repeat(64), buildConfigSha256: 'b'.repeat(64), lockfileSha256: 'c'.repeat(64),
			policySha256: 'd'.repeat(64), dataManifestSha256: 'e'.repeat(64),
			packageClosure: [{ name: '@sibambo/contracts', version: '1.0.0', manifestSha256: 'f'.repeat(64) }]
		};
		const load = run({ id: 'load-1', loadAttemptId: 'load-1', diagnostics: { instrumentManifest: manifest } });
		const capture = (screenshot: string, position: number[]) => ({
			screenshot,
			observation: {
				backend: 'webgl2', camera: { position }, viewport: { width: 800, height: 600, pixelRatio: 1 },
				scene: {}, renderer: {}, resources: {}, appearance: {}
			}
		}) as Parameters<typeof createRunObservation>[1];
		const first = createRunObservation(load, capture('data:image/png;base64,Zmlyc3Q=', [1, 2, 3]), 'observation-1', '2026-09-27T00:00:00.000Z');
		const second = createRunObservation(load, capture('data:image/png;base64,c2Vjb25k', [4, 5, 6]), 'observation-2', '2026-09-27T00:00:01.000Z');

		saveRun(first);
		saveRun(second);
		const portable = JSON.parse(exportDatasetJson(loadDataset())) as ResearchDataset;
		expect(portable.runs.map((item) => item.id)).toEqual(['observation-1', 'observation-2']);
		expect(portable.runs.map((item) => item.loadAttemptId)).toEqual(['load-1', 'load-1']);
		expect(portable.runs.map((item) => item.screenshot)).toEqual([first.screenshot, second.screenshot]);
		expect(portable.runs.map((item) => (item.renderer?.camera as { position: number[] }).position)).toEqual([[1, 2, 3], [4, 5, 6]]);
		expect(portable.runs[0]?.diagnostics.instrumentManifest).toEqual(manifest);
		expect(importDataset(JSON.stringify(portable)).runs).toHaveLength(2);
	});

	test('round-trips screenshot-heavy portable datasets larger than the ancillary JSON default', () => {
		const screenshot = `data:image/png;base64,${'A'.repeat(5 * 1024 * 1024)}`;
		saveRun(run({ id: 'screenshot-heavy', screenshot }));
		const exported = exportDatasetJson(loadDataset());
		expect(exported.length).toBeGreaterThan(4 * 1024 * 1024);
		expect(exported.length).toBeLessThan(MAX_RESEARCH_DATASET_JSON_BYTES);

		memory.clear();
		const imported = importDataset(exported);
		expect(imported.runs[0]?.screenshot).toBe(screenshot);
	});

	test('rejects malformed hashes, status values, out-of-range ratings, and dangling run links', () => {
		expect(() => importDataset(exportData([run({ artifactSha256: 'not-a-hash' })]))).toThrow(/SHA-256/);
		expect(() => importDataset(exportData([run({ status: 'unknown' as BenchmarkRun['status'] })]))).toThrow(/status/);
		expect(() => importDataset(exportData([run()], [evaluation({ ratings: { ...evaluation().ratings, overall: 6 } })]))).toThrow(/overall/);
		expect(() => importDataset(exportData([], [evaluation()]))).toThrow(/missing run/);
		expect(loadDataset().runs).toHaveLength(0);
	});

	test('requires provenance to match the run and only evaluates ready rendered observations', () => {
		const attested = run({ artifactSha256: 'a'.repeat(64), provenance: provenance() });
		expect(() => importDataset(exportData([run({ artifactSha256: 'b'.repeat(64), provenance: provenance() })]))).toThrow(/must match provenance/);
		expect(() => importDataset(exportData([run({ artifactSha256: 'a'.repeat(64), provenance: provenance({ engine: 'e2' }) as BenchmarkRun['provenance'] })]))).toThrow(/engine does not match/);
		expect(() => importDataset(exportData([run({ artifactSha256: 'a'.repeat(64), profile: 'other', provenance: provenance() })]))).toThrow(/profile does not match/);
		expect(() => importDataset(exportData([run({ artifactSha256: 'a'.repeat(64), modelId: 'other', provenance: provenance() })]))).toThrow(/model id does not match/);
		expect(() => importDataset(exportData([run({ artifactSha256: 'a'.repeat(64), provenance: provenance({ artifact: { sha256: 'a'.repeat(64), bytes: 128, format: 'cleanpkg', profile: 'default' } }) as BenchmarkRun['provenance'] })]))).toThrow(/format does not match/);
		expect(() => importDataset(exportData([run({ consumer: { ...run().consumer, sourceTreeSha256: 'short' } })]))).toThrow(/sourceTreeSha256/);
		expect(() => importDataset(exportData([run({ renderer: { ...run().renderer!, ready: false } })]))).toThrow(/ready renderer evidence/);
		expect(() => importDataset(exportData([run({ status: 'loading' })], [evaluation()]))).toThrow(/ready rendered run/);
		expect(() => importDataset(exportData([attested]))).not.toThrow();
	});

	test('merges valid datasets but rejects conflicting IDs without partial writes', () => {
		saveRun(run());
		const before = memory.get(key);
		expect(() => importDataset(exportData([run({ fileName: 'different.json' })]))).toThrow(/conflicts with saved run/);
		expect(memory.get(key)).toBe(before);
		const added = run({ id: 'run-2', engine: 'e2' });
		const merged = importDataset(exportData([added], [evaluation({ id: 'eval-2', runId: 'run-2' })]));
		expect(merged.runs.map((item) => item.id)).toEqual(['run-1', 'run-2']);
		expect(merged.evaluations[0].runId).toBe('run-2');
	});

	test('CSV exports keep null as N/A and neutralize spreadsheet formulas', () => {
		const safeRun = run({ fileName: '=HYPERLINK("x")', measurements: { geometryBuildMs: null } });
		saveRun(safeRun); saveEvaluation(evaluation({ evaluatorId: '@SUM(A1:A2)' }));
		const current = loadDataset();
		const runs = exportRunsCsv(current); const evaluations = exportEvaluationsCsv(current);
		expect(runs).toContain("'=HYPERLINK(");
		expect(runs).toContain('"N/A"');
		expect(runs).toContain('"evidenceLevel"');
		expect(runs).toContain('"file-only"');
		expect(runs).toContain('firstFrameAtMs');
		expect(runs).toContain('drawInstances');
		expect(runs).toContain('rendererInitializationMs');
		expect(runs).toContain('sceneUniqueTriangleSlots');
		expect(evaluations).toContain("'@SUM(A1:A2)");
		expect(evaluations).toContain('"N/A"');
		expect(evaluations).toContain('higher is better');
	});

	test('portable JSON labels file-only evidence and validates explicit labels against provenance', () => {
		saveRun(run({ artifactSha256: 'a'.repeat(64) }));
		const exported = JSON.parse(exportDatasetJson(loadDataset())) as ResearchDataset;
		expect(exported.runs[0]?.provenance).toBeNull();
		expect(exported.runs[0]?.evidenceLevel).toBe('file-only');
		expect(() => importDataset(exportData([run({ evidenceLevel: 'provenance-matched' })]))).toThrow(/evidenceLevel/);
	});

	test('imports pre-label dataset records and merges their evidence-labelled portable copies', () => {
		const legacyRun = run({ id: 'legacy-without-evidence-level', engine: 'e2', artifactSha256: 'a'.repeat(64) });
		const legacyDataset = importDataset(exportData([legacyRun]));
		expect(legacyDataset.runs).toHaveLength(1);
		expect(legacyDataset.runs[0]?.evidenceLevel).toBeUndefined();
		expect(legacyDataset.runs[0]?.provenance).toBeNull();

		memory.clear();
		saveRun(legacyRun);
		const labeledCopy = JSON.parse(exportDatasetJson(loadDataset())) as ResearchDataset;
		expect(labeledCopy.runs[0]?.evidenceLevel).toBe('file-only');
		const merged = importDataset(JSON.stringify(labeledCopy));
		expect(merged.runs).toHaveLength(1);
		expect(merged.runs[0]?.id).toBe(legacyRun.id);
		expect(merged.runs[0]?.evidenceLevel).toBeUndefined();
		expect((JSON.parse(exportDatasetJson(merged)) as ResearchDataset).runs[0]?.evidenceLevel).toBe('file-only');
	});
});

afterEach(() => {
	memory.clear();
	if (priorWindow === undefined) Reflect.deleteProperty(globalThis, 'window');
	else Object.defineProperty(globalThis, 'window', { configurable: true, value: priorWindow });
});

test('run CSV preserves comparison era, producer identity and both artifact units', () => {
  const record = run({ measurements: { fileBytes: 1048576 }, provenance: provenance({ producer: { label: 'Historical producer', sourceTreeSha256: 'd'.repeat(64) } }), artifactSha256: 'a'.repeat(64) });
  const csv = exportRunsCsv(JSON.parse(exportData([record])));
  expect(csv.split('\r\n')[0]).toContain('"comparisonEra","producerSourceTreeSha256","artifactFormat","fileMiB"');
  expect(csv).toContain('Historical / unqualified');
  expect(csv).toContain('d'.repeat(64));
  expect(csv).toContain('"tiered-json","1",');
});
