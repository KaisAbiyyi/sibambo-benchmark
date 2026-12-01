import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertWindowsDPath, receiptsToCsv, resolvePlanEntries, runLoadTrials, type TrialReceipt } from '../run';

function makeTempDir(prefix: string): string {
	const base =
		process.platform === 'win32'
			? 'D:\\projects\\sibambo\\scratch\\wp4-test'
			: '/tmp/sibambo-wp4-test';
	mkdirSync(base, { recursive: true });
	return mkdtempSync(join(base, prefix));
}

describe('load-harness run unit validation', () => {
	test('enforces D: output/temp paths on Windows unless allowNonD is set', () => {
		if (process.platform === 'win32') {
			expect(() => assertWindowsDPath('C:\\Temp\\bad', '--out', false)).toThrow(/must reside on D:/);
			expect(assertWindowsDPath('D:\\projects\\sibambo\\scratch\\ok', '--out', false)).toMatch(/^D:\\/i);
			expect(assertWindowsDPath('C:\\Temp\\ok-test', '--out', true)).toMatch(/^C:\\/i);
		}
	});

	test('fails closed before launching a browser when planned artifacts do not exist', async () => {
		const dir = makeTempDir('run-missing-');
		try {
			await expect(
				runLoadTrials({
					outDir: join(dir, 'out'),
					tempDir: join(dir, 'tmp'),
					entries: [
						{
							order: 1,
							familyId: 'M01',
							condition: 'glb-meshopt-gt',
							mode: 'cold',
							repeat: 1,
							artifactPath: join(dir, 'does-not-exist.glb')
						}
					]
				})
			).rejects.toThrow(/Missing planned artifact/);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test('resolves trial-plan.json + manifest.json including glb-meshopt-gt and xkt', () => {
		const dir = makeTempDir('plan-resolve-');
		try {
			const planPath = join(dir, 'trial-plan.json');
			const manifestPath = join(dir, 'manifest.json');
			writeFileSync(
				planPath,
				JSON.stringify({
					schema: 'sibambo-glb-baselines-trial-plan-v1',
					seed: 20261115,
					trialsPerCondition: 1,
					belowRecommended: true,
					conditions: ['glb-standard', 'glb-meshopt'],
					entries: [
						{ order: 1, familyId: 'M01', mode: 'cold', condition: 'glb-standard', repeat: 1 },
						{ order: 2, familyId: 'M01', mode: 'warm', condition: 'glb-meshopt', repeat: 1 }
					]
				})
			);
			writeFileSync(
				manifestPath,
				JSON.stringify({
					families: [
						{
							familyId: 'M01',
							conditions: {
								'glb-standard': { artifact: { fileName: 'models/M01/standard.glb' } },
								'glb-meshopt': { artifact: { fileName: 'models/M01/glb/standard.meshopt.glb' } }
							},
							externalComparators: {
								xkt: { artifact: { fileName: 'models/M01/xkt/standard.xkt' } }
							}
						}
					]
				})
			);
			const resolved = resolvePlanEntries({ planPath, manifestPath, timeoutMs: 120_000 });
			expect(resolved.seed).toBe(20261115);
			expect(resolved.entries.map((e) => e.artifactPath)).toEqual([
				'models/M01/standard.glb',
				'models/M01/glb/standard.meshopt.glb'
			]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test('neutralizes spreadsheet formula injection in trials.csv while keeping numbers unquoted as formulas', () => {
		const sample: TrialReceipt = {
			schema: 'sibambo-load-receipt-v1',
			order: 1,
			familyId: 'M01',
			condition: 'glb-standard',
			mode: 'cold',
			repeat: 1,
			status: 'failed',
			failureReason: 'DECODE_ERROR',
			error: '=cmd|"/C calc"!A0',
			bytes: 42,
			fetchMs: null,
			decodeToFmfMs: null,
			fmfMs: null,
			fmfToReadyMs: null,
			readyMs: null,
			totalMs: 12.5,
			renderer: null,
			pipeline: null,
			buildId: null,
			browserVersion: '130',
			channel: 'chromium',
			headless: true,
			visibilityAtStart: 'visible',
			visibilityAtReady: null,
			startedAt: '2026-12-01T00:00:00Z',
			finishedAt: '2026-12-01T00:00:01Z'
		};
		const csv = receiptsToCsv([sample]);
		expect(csv).toContain("\"'=cmd");
		expect(csv).toContain('"42"');
		expect(csv).toContain('"NOT_RUN"');
	});
});
