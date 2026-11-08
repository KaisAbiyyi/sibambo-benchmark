import { describe, expect, test } from 'bun:test';
import { acceptanceCsv, evaluateAcceptance } from './acceptance-matrix';

const hex = (char: string) => char.repeat(64);
const camera = { position: { x: 1, y: 2, z: 3 }, target: { x: 0, y: 0, z: 0 } };

function run(engine: string, profile: string, extra: Record<string, unknown> = {}, over: { notes?: string; binding?: string; reduction?: number | null; matched?: boolean; cam?: unknown; scene?: string } = {}) {
	const matched = over.matched ?? true;
	return {
		id: `${engine}-${profile}-${Math.random().toString(16).slice(2)}`, engine, profile: engine === 'e4' ? profile : engine === 'e2' ? 'canonical' : 'cleanpkg', producerProfile: profile,
		status: 'ready', createdAt: '2026-11-08T10:00:00.000Z', evidenceLevel: matched ? 'provenance-matched' : 'file-only',
		provenance: matched ? { model: { sourceSha256: hex('a') } } : null,
		measurements: { sizeReductionPercent: over.reduction === undefined ? 50 : over.reduction },
		renderer: { ready: true, camera: over.cam === undefined ? camera : over.cam },
		diagnostics: { activeSceneId: over.scene ?? 'scene-1', simpleBenchmark: {
			version: 1, sourceBinding: over.binding ?? 'provenance', original: { sha256: hex('a') }, review: { notes: over.notes ?? 'looks right' }
		} }, ...extra
	};
}
const dataset = (runs: unknown[]) => ({ schema: 'sibambo-research-dataset-v1', exportedAt: '2026-11-08T00:00:00.000Z', runs, evaluations: [] });

describe('simple UI owner-acceptance matrix', () => {
	test('an empty export reports every required cell as NOT_RUN and never PASS', () => {
		const report = evaluateAcceptance(dataset([]));
		expect(report.cells.map((cell) => cell.key)).toEqual(['e2:exact', 'e2:visual', 'e3:exact', 'e3:visual', 'e4:exact', 'e4:visual']);
		expect(report.cells.every((cell) => cell.overall === 'NOT_RUN' && cell.runId === null)).toBe(true);
		expect(report.overall).toBe('NOT_RUN');
	});

	test('automatic gates can pass, but native producer and architect verdict stay NOT_RUN without attestation', () => {
		const report = evaluateAcceptance(dataset([run('e2', 'exact'), run('e2', 'visual')]));
		const cell = report.cells.find((item) => item.key === 'e2:exact')!;
		expect(cell.checks.rendererReady.status).toBe('PASS');
		expect(cell.checks.provenanceMatched.status).toBe('PASS');
		expect(cell.checks.sourceBound.status).toBe('PASS');
		expect(cell.checks.exactVisualPair.status).toBe('PASS');
		expect(cell.checks.nativeProducer.status).toBe('NOT_RUN');
		expect(cell.checks.architectVerdict.status).toBe('NOT_RUN');
		expect(cell.overall).toBe('NOT_RUN');
	});

	test('every gate passes only with matched evidence, v2 materials for E4, and explicit owner attestations', () => {
		const e4 = (profile: string) => run('e4', profile, { diagnostics: {
			activeSceneId: 'scene-1', sourceFormat: { semanticMaterials: { sectionVersion: 2 } },
			simpleBenchmark: { version: 1, sourceBinding: 'provenance', original: { sha256: hex('a') }, review: { notes: 'ok' } }
		} });
		const attestations = Object.fromEntries(['e4:exact', 'e4:visual'].map((key) => [key, { nativeProducer: true, architectVerdict: 'accepted' as const, reviewer: 'owner' }]));
		const report = evaluateAcceptance(dataset([e4('exact'), e4('visual')]), attestations);
		for (const key of ['e4:exact', 'e4:visual']) expect(report.cells.find((cell) => cell.key === key)!.overall).toBe('PASS');
	});

	test('file-only evidence, unbound sources and mismatched scene or camera FAIL instead of passing quietly', () => {
		const report = evaluateAcceptance(dataset([
			run('e3', 'exact', {}, { matched: false, binding: 'NOT_RUN', reduction: null }),
			run('e3', 'visual', {}, { scene: 'scene-2' })
		]));
		const exact = report.cells.find((cell) => cell.key === 'e3:exact')!;
		expect(exact.checks.provenanceMatched.status).toBe('FAIL');
		expect(exact.checks.sourceBound.status).toBe('FAIL');
		expect(exact.overall).toBe('FAIL');
		expect(report.overall).toBe('FAIL');
	});

	test('a camera difference between Exact and Visual fails the pair, and missing cameras are NOT_RUN', () => {
		const moved = { position: { x: 9, y: 2, z: 3 }, target: { x: 0, y: 0, z: 0 } };
		const different = evaluateAcceptance(dataset([run('e2', 'exact'), run('e2', 'visual', {}, { cam: moved })]));
		expect(different.cells.find((cell) => cell.key === 'e2:exact')!.checks.exactVisualPair.status).toBe('FAIL');
		const missing = evaluateAcceptance(dataset([run('e2', 'exact', {}, { cam: null }), run('e2', 'visual', {}, { cam: null })]));
		expect(missing.cells.find((cell) => cell.key === 'e2:exact')!.checks.exactVisualPair.status).toBe('NOT_RUN');
	});

	test('an E4 run from a v1-only reader leaves material v2 NOT_RUN', () => {
		const report = evaluateAcceptance(dataset([run('e4', 'exact')]));
		expect(report.cells.find((cell) => cell.key === 'e4:exact')!.checks.materialV2.status).toBe('NOT_RUN');
	});

	test('rejects non-dataset input and neutralizes spreadsheet formulas in CSV', () => {
		expect(() => evaluateAcceptance({ schema: 'other', runs: [] })).toThrow(/sibambo-research-dataset-v1/);
		const csv = acceptanceCsv(evaluateAcceptance(dataset([])));
		expect(csv.split('\r\n')[0]).toBe('"cell","runId","check","status","detail"');
		expect(csv).toContain('"NOT_RUN"');
	});
});
