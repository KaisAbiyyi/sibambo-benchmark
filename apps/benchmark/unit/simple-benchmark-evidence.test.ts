import { describe, expect, test } from 'bun:test';
import { sha256 } from '@sibambo/provenance';
import { finishBenchmark, readPerformanceReceipt, relatedSource, type ReviewNotes } from '../src/lib/research/simple-benchmark';
import type { BenchmarkRun } from '../src/lib/research/types';

const review: ReviewNotes = { notes: 'note', role: null, experience: null, consentRecorded: null };
const hex = (char: string) => char.repeat(64);

function e4Run(artifactBytes: number, overrides: Partial<BenchmarkRun> = {}): BenchmarkRun {
	return {
		schemaVersion: 1, id: 'run-1', engine: 'e4', modelId: 'm', profile: 'exact', producerProfile: 'exact', fileName: 'm.bomc',
		artifactSha256: hex('a'), createdAt: '2026-11-08T00:00:00.000Z', status: 'ready', provenance: null,
		consumer: { commitSha: 'x', sourceTreeSha256: hex('b'), dirty: false, version: '0' }, environment: {},
		measurements: { fileBytes: artifactBytes }, diagnostics: {}, renderer: null, warnings: [], error: null, screenshot: null, ...overrides
	} as BenchmarkRun;
}

function receipt(extra: Record<string, unknown> = {}, artifactBytes = 1000) {
	return JSON.stringify({
		schema_version: 't8-runtime-capture-v1', export_status: 'success', real_runtime_evidence: true, profile: 'exact',
		actual_bomc_profile: 'exact', bomc_bytes: artifactBytes, bomc_sha256: hex('a'),
		source_model_bytes: 4000, source_model_sha256: hex('c'),
		timings: { total_wall_clock_ms: 1234, stage_timings: { export: { duration_ms: 10 }, bad: { duration_ms: -1 } } }, ...extra
	});
}

const json = (text: string) => new File([text], 'performance.json', { type: 'application/json' });
const skp = (bytes: number) => new File([new Uint8Array(bytes).fill(7)], 'source.skp');

describe('performance receipt parsing', () => {
	test('extracts producer timings only for a matching, successful run and keeps the raw JSON byte-exact', async () => {
		const text = receipt();
		const parsed = await readPerformanceReceipt(json(text), e4Run(1000));
		expect(parsed.status).toBe('MATCHED');
		expect(parsed.raw).toBe(text);
		expect(parsed.sha256).toBe(await sha256(new TextEncoder().encode(text).buffer as ArrayBuffer));
		expect(parsed.producerWallClockMs).toBe(1234);
		expect(parsed.producerStageMs).toEqual({ export: 10 });
		expect(parsed.source).toEqual({ bytes: 4000, sha256: hex('c') });
	});

	test('a receipt for another artifact, profile or failed export contributes nothing', async () => {
		for (const [text, run] of [
			[receipt({ bomc_sha256: hex('d') }), e4Run(1000)],
			[receipt({}, 999), e4Run(1000)],
			[receipt({ actual_bomc_profile: 'visual' }), e4Run(1000)],
			[receipt({ export_status: 'failed' }), e4Run(1000)],
			[receipt({ real_runtime_evidence: false }), e4Run(1000)],
			[receipt(), e4Run(1000, { engine: 'e2' })]
		] as const) {
			const parsed = await readPerformanceReceipt(json(text), run);
			expect(parsed.status).toBe('NOT_RUN');
			expect(parsed.reason).toBeTruthy();
			expect(parsed.producerWallClockMs).toBeNull();
			expect(parsed.producerStageMs).toBeNull();
			expect(parsed.source).toBeNull();
			expect(parsed.raw).toBe(text);
		}
	});

	test('an unknown schema keeps raw evidence but extracts no measurements', async () => {
		const parsed = await readPerformanceReceipt(json(receipt({ schema_version: 'other-v9' })), e4Run(1000));
		expect(parsed.status).toBe('NOT_RUN');
		expect(parsed.reason).toContain('Unrecognized');
		expect(parsed.producerWallClockMs).toBeNull();
	});

	test('rejects empty, oversized, non-UTF-8 and non-object evidence', async () => {
		await expect(readPerformanceReceipt(json(''), e4Run(1))).rejects.toThrow(/empty or exceeds/);
		await expect(readPerformanceReceipt(new File([new Uint8Array(1024 * 1024 + 1)], 'p.json'), e4Run(1))).rejects.toThrow(/empty or exceeds/);
		await expect(readPerformanceReceipt(new File([new Uint8Array([0xff, 0xfe, 0xfd])], 'p.json'), e4Run(1))).rejects.toThrow(/valid UTF-8 JSON/);
		await expect(readPerformanceReceipt(json('{not json'), e4Run(1))).rejects.toThrow(/valid JSON/);
		await expect(readPerformanceReceipt(json('[1]'), e4Run(1))).rejects.toThrow(/JSON object/);
	});
});

describe('original source binding and size reduction', () => {
	test('reduction is computed only when the original matches the receipt source identity', async () => {
		const original = skp(4000);
		const source = { bytes: 4000, sha256: await sha256(await original.arrayBuffer()) };
		const matching = receipt({ source_model_bytes: source.bytes, source_model_sha256: source.sha256 });
		const done = await finishBenchmark(e4Run(1000), original, json(matching), review);
		expect(done.measurements).toMatchObject({ sourceBytes: 4000, sizeRatio: 0.25, sizeReductionPercent: 75, sizeReductionBytes: 3000 });
		expect((done.diagnostics.simpleBenchmark as { sourceBinding: string }).sourceBinding).toBe('performance-receipt');
		expect(relatedSource(done)).toBe(source.sha256);
	});

	test('an unbound or mismatching original leaves reduction NOT_RUN and never fabricates zeros', async () => {
		const original = skp(4000);
		for (const performance of [null, json(receipt())]) {
			const done = await finishBenchmark(e4Run(1000), original, performance, review);
			expect(done.measurements.sizeRatio).toBeNull();
			expect(done.measurements.sizeReductionPercent).toBeNull();
			expect(done.measurements.sizeReductionBytes).toBeNull();
			expect(done.measurements.sourceBytes).toBe(4000);
			expect(done.warnings.join(' ')).toContain('source binding could not be verified');
		}
		const noEvidence = await finishBenchmark(e4Run(1000), null, null, review);
		expect(noEvidence.measurements.sizeReductionPercent).toBeNull();
		expect(noEvidence.measurements.sourceBytes).toBeNull();
	});

	test('conflicting sidecar and receipt sources fail closed', async () => {
		const original = skp(4000);
		const digest = await sha256(await original.arrayBuffer());
		const provenance = { model: { sourceBytes: 4000, sourceSha256: digest } } as unknown as BenchmarkRun['provenance'];
		const conflicting = receipt({ source_model_bytes: 4000, source_model_sha256: hex('e') });
		const done = await finishBenchmark(e4Run(1000, { provenance }), original, json(conflicting), review);
		expect((done.diagnostics.simpleBenchmark as { sourceBinding: string }).sourceBinding).toBe('NOT_RUN');
		expect(done.measurements.sizeReductionPercent).toBeNull();
	});

	test('an artifact larger than its source keeps an honest negative reduction', async () => {
		const original = skp(500);
		const digest = await sha256(await original.arrayBuffer());
		const provenance = { model: { sourceBytes: 500, sourceSha256: digest } } as unknown as BenchmarkRun['provenance'];
		const done = await finishBenchmark(e4Run(1000, { provenance }), original, null, review);
		expect(done.measurements).toMatchObject({ sizeRatio: 2, sizeReductionPercent: -100, sizeReductionBytes: -500 });
	});

	test('rejects a non-SKP or oversized original', async () => {
		await expect(finishBenchmark(e4Run(1), new File([new Uint8Array(4)], 'model.txt'), null, review)).rejects.toThrow(/\.skp/);
		await expect(finishBenchmark(e4Run(1), new File([], 'empty.skp'), null, review)).rejects.toThrow(/\.skp/);
	});
});
