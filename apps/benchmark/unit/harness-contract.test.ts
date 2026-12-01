import { describe, expect, test } from 'bun:test';
import {
	classifyViewerError,
	createInitialTrialState,
	DEFAULT_HARNESS_TIMEOUT_MS,
	HARNESS_TRIAL_SCHEMA,
	parseHarnessParams,
	validateLoopbackSrc
} from '../src/lib/harness/contract';

describe('harness contract', () => {
	test('accepts all seven study conditions including glb-meshopt-gt and xkt', () => {
		for (const condition of [
			'bomc-exact',
			'bomc-visual',
			'glb-standard',
			'glb-meshopt',
			'glb-meshopt-gt',
			'glb-draco',
			'xkt'
		]) {
			const parsed = parseHarnessParams(
				`?condition=${condition}&src=${encodeURIComponent('/api/harness/artifacts/f1')}`,
				'http://127.0.0.1:4173/'
			);
			expect(parsed.ok).toBe(true);
			if (parsed.ok) {
				expect(parsed.params.condition).toBe(condition);
				expect(parsed.params.timeoutMs).toBe(DEFAULT_HARNESS_TIMEOUT_MS);
			}
		}
	});

	test('parses explicit timeoutMs, dimensions, warm flag, and pose', () => {
		const pose = encodeURIComponent(JSON.stringify({ position: [1, 2, 3], target: [0, 0, 0] }));
		const parsed = parseHarnessParams(
			`?condition=glb-meshopt-gt&src=/five-way-demo/meshopt.glb&timeoutMs=5000&w=1920&h=1080&warm=1&pose=${pose}`,
			'http://127.0.0.1:4173/'
		);
		expect(parsed.ok).toBe(true);
		if (parsed.ok) {
			expect(parsed.params.timeoutMs).toBe(5000);
			expect(parsed.params.width).toBe(1920);
			expect(parsed.params.height).toBe(1080);
			expect(parsed.params.warm).toBe(true);
			expect(parsed.params.pose).toEqual({ position: [1, 2, 3], target: [0, 0, 0] });
		}
	});

	test('rejects invalid conditions, external origins, traversal, and bad timeouts with INVALID_ARGS', () => {
		expect(parseHarnessParams('?condition=unknown&src=/five-way-demo/standard.glb')).toMatchObject({
			ok: false,
			failureReason: 'INVALID_ARGS'
		});
		expect(
			parseHarnessParams('?condition=glb-standard&src=https://example.com/a.glb', 'http://127.0.0.1:4173/')
		).toMatchObject({ ok: false, failureReason: 'INVALID_ARGS' });
		expect(validateLoopbackSrc('/api/harness/artifacts/../secret.glb', 'http://127.0.0.1:4173/')).toBeNull();
		expect(validateLoopbackSrc('data:application/octet-stream;base64,AA==')).toBeNull();
		expect(parseHarnessParams('?condition=glb-standard&src=/five-way-demo/a.glb&timeoutMs=0')).toMatchObject({
			ok: false,
			failureReason: 'INVALID_ARGS'
		});
		expect(parseHarnessParams('?condition=glb-standard&src=/five-way-demo/a.glb&pose=bad')).toMatchObject({
			ok: false,
			failureReason: 'INVALID_ARGS'
		});
	});

	test('creates sibambo-load-trial-v2 initial state and classifies common errors', () => {
		const initial = createInitialTrialState({
			condition: 'glb-meshopt-gt',
			src: '/five-way-demo/meshopt.glb',
			t0Ms: 12.5,
			buildId: 'a'.repeat(64),
			buildIdentity: null,
			visibilityAtStart: 'visible'
		});
		expect(initial.schema).toBe(HARNESS_TRIAL_SCHEMA);
		expect(initial.status).toBe('loading');
		expect(initial.fmfMs).toBeNull();
		expect(initial.readyMs).toBeNull();

		expect(classifyViewerError(new Error('GLB decoder ready timeout'))).toBe('TIMEOUT');
		expect(classifyViewerError(new Error('HTTP 404 Not Found'))).toBe('FETCH_ERROR');
		expect(classifyViewerError(new Error('Viewport settled with failed, missing or unsupported textures'))).toBe(
			'TEXTURE_ERROR'
		);
		expect(classifyViewerError(new Error('No renderable geometry'))).toBe('EMPTY_GEOMETRY');
		expect(classifyViewerError(new Error('Invalid GLB magic header'))).toBe('DECODE_ERROR');
	});
});
