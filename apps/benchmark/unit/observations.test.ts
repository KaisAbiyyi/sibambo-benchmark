import { describe, expect, test } from 'bun:test';
import { createRunObservation, sameLoadAttempt } from '../src/lib/research/observations';
import type { BenchmarkRun } from '../src/lib/research/types';

describe('camera capture observation lineage', () => {
	test('creates a fresh immutable observation linked to its load attempt', () => {
		const source = { id: 'load-1', loadAttemptId: 'load-1', renderer: { ready: true, camera: { position: [0, 0, 1] } } } as unknown as BenchmarkRun;
		const capture = { screenshot: 'data:image/png;base64,current', observation: {
			backend: 'webgl2', camera: { position: [1, 2, 3] }, viewport: { width: 800, height: 600, pixelRatio: 1 },
			scene: { meshCount: 4 }, renderer: { initializationMs: 5 }, resources: {}, appearance: {}
		} } as Parameters<typeof createRunObservation>[1];
		const first = createRunObservation(source, capture, 'capture-1', '2026-09-27T00:00:00.000Z');
		const second = createRunObservation(source, capture, 'capture-2', '2026-09-27T00:00:01.000Z');
		expect(first.id).not.toBe(second.id);
		expect(first.loadAttemptId).toBe('load-1');
		expect(first.screenshot).toBe(capture.screenshot);
		expect(first.renderer?.camera?.position).toEqual([1, 2, 3]);
		expect(source.id).toBe('load-1');
	});

	test('compares migrated top-level lineage and legacy environment lineage', () => {
		const makeRun = (id: string, loadAttemptId?: string, environment: Record<string, unknown> = {}) => ({
			id, loadAttemptId, environment
		} as unknown as BenchmarkRun);
		expect(sameLoadAttempt(makeRun('capture-a', 'attempt-a'), makeRun('capture-b', 'attempt-a'))).toBe(true);
		expect(sameLoadAttempt(makeRun('legacy-a', undefined, { loadAttemptId: 'attempt-old' }), makeRun('legacy-b', undefined, { loadAttemptId: 'attempt-old' }))).toBe(true);
		expect(sameLoadAttempt(makeRun('capture-a', 'attempt-a'), makeRun('capture-b', 'attempt-b'))).toBe(false);
	});
});
