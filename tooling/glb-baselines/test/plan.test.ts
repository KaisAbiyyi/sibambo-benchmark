import { describe, expect, test } from 'bun:test';
import { makeTrialPlan, trialSheetCsv } from '../src/plan';

describe('randomized Windows trial plan', () => {
	const plan = makeTrialPlan({ familyIds: ['a', 'b'], seed: 7 });

	test('gives every condition the same number of cold and warm trials, at least five', () => {
		expect(plan.trialsPerCondition).toBe(5);
		expect(plan.belowRecommended).toBe(false);
		expect(plan.entries).toHaveLength(2 * 2 * 5 * 5);
		for (const familyId of ['a', 'b']) for (const mode of ['cold', 'warm']) for (const condition of plan.conditions) {
			expect(plan.entries.filter((entry) => entry.familyId === familyId && entry.mode === mode && entry.condition === condition)).toHaveLength(5);
		}
		expect(plan.entries.map((entry) => entry.order)).toEqual(plan.entries.map((_, index) => index + 1));
	});

	test('is deterministic for a seed, differs across seeds, and is not in a fixed condition order', () => {
		expect(JSON.stringify(makeTrialPlan({ familyIds: ['a', 'b'], seed: 7 }))).toBe(JSON.stringify(plan));
		expect(JSON.stringify(makeTrialPlan({ familyIds: ['a', 'b'], seed: 8 }).entries)).not.toBe(JSON.stringify(plan.entries));
		const firstBlock = plan.entries.slice(0, 25).map((entry) => entry.condition);
		expect(firstBlock).not.toEqual([...firstBlock].sort());
		expect(new Set(plan.entries.slice(0, 25).map((entry) => `${entry.familyId}${entry.mode}`)).size).toBe(1); // blocks are contiguous
	});

	test('refuses fewer than five trials unless explicitly allowed, and records that it is below the recommendation', () => {
		expect(() => makeTrialPlan({ familyIds: ['a'], seed: 1, trialsPerCondition: 3 })).toThrow(/allow-fewer/);
		const fewer = makeTrialPlan({ familyIds: ['a'], seed: 1, trialsPerCondition: 3, allowFewer: true });
		expect(fewer.belowRecommended).toBe(true);
		expect(() => makeTrialPlan({ familyIds: [], seed: 1 })).toThrow(/unique family id/);
		expect(() => makeTrialPlan({ familyIds: ['a', 'a'], seed: 1 })).toThrow(/unique family id/);
		expect(() => makeTrialPlan({ familyIds: ['a'], seed: 1, trialsPerCondition: 0 })).toThrow(/positive integer/);
	});

	test('the trial sheet leaves every result cell as the explicit NOT_RUN marker', () => {
		const rows = trialSheetCsv(plan).trim().split('\r\n');
		expect(rows).toHaveLength(plan.entries.length + 1);
		expect(rows[1]).toMatch(/"NOT_RUN","NOT_RUN","NOT_RUN","NOT_RUN"$/);
	});
});

import { blindingKeyCsv, makeBlindingPlan, reviewSheetCsv } from '../src/plan';
import { measureSizes } from '../src/sizes';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('blinded architect review plan', () => {
	const { key, review } = makeBlindingPlan({ familyIds: ['a', 'b', 'c'], seed: 11 });

	test('maps five unique codes to the five conditions per family and is deterministic', () => {
		expect(review).toHaveLength(15);
		for (const familyId of ['a', 'b', 'c']) {
			const entries = key.keys.filter((entry) => entry.familyId === familyId);
			expect(new Set(entries.map((entry) => entry.shotCode)).size).toBe(5);
			expect(entries.map((entry) => entry.condition).sort()).toEqual(['bomc-exact', 'bomc-visual', 'glb-draco', 'glb-meshopt', 'glb-standard']);
		}
		expect(JSON.stringify(makeBlindingPlan({ familyIds: ['a', 'b', 'c'], seed: 11 }))).toBe(JSON.stringify({ key, review }));
		expect(JSON.stringify(makeBlindingPlan({ familyIds: ['a', 'b', 'c'], seed: 12 }).key)).not.toBe(JSON.stringify(key));
	});

	test('the reviewer sheet never reveals conditions, and the key is a separate file', () => {
		const sheet = reviewSheetCsv(review);
		for (const name of ['glb', 'bomc', 'meshopt', 'draco', 'exact', 'visual', 'standard']) expect(sheet.toLowerCase()).not.toContain(name);
		expect(sheet.trim().split('\r\n')).toHaveLength(16);
		expect(blindingKeyCsv(key)).toContain('bomc-exact');
		expect(new Set(review.map((entry) => entry.shotCode)).size).toBe(15);
	});
});

describe('size metrics', () => {
	test('reports raw, gzip and brotli bytes with the exact levels used', () => {
		const dir = mkdtempSync(join(tmpdir(), 'glb-baselines-sizes-'));
		const path = join(dir, 'blob.bin');
		writeFileSync(path, new Uint8Array(4096).fill(7));
		const metrics = measureSizes(path);
		expect(metrics.rawBytes).toBe(4096);
		expect(metrics.gzipLevel9Bytes).toBeLessThan(100);
		expect(metrics.brotliQuality11Bytes).toBeLessThan(100);
		expect(metrics.gzipRatio).toBeCloseTo(metrics.gzipLevel9Bytes / 4096, 12);
		writeFileSync(join(dir, 'empty.bin'), new Uint8Array(0));
		expect(() => measureSizes(join(dir, 'empty.bin'))).toThrow(/empty/);
	});
});
