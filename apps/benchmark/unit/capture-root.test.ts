import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { resolveCaptureRoot } from '../src/lib/server/capture-root';

describe('standalone Benchmark capture roots', () => {
	const repo = 'D:/projects/sibambo/model-eval';
	const data = 'D:/projects/sibambo/model-eval/skps';

	test('anchors default and repository-relative overrides at the repository root', () => {
		expect(resolveCaptureRoot(repo, data)).toBe(resolve(data, 'model-eval-exports'));
		expect(resolveCaptureRoot(repo, data, 'skps/alternate-captures')).toBe(resolve(repo, 'skps/alternate-captures'));
	});

	test('preserves absolute capture-root overrides across host platforms', () => {
		expect(resolveCaptureRoot(repo, data, 'E:/research/captures')).toBe(resolve('E:/research/captures'));
		expect(resolveCaptureRoot(repo, data, 'E:\\research\\captures')).toBe(resolve('E:\\research\\captures'));
	});
});
