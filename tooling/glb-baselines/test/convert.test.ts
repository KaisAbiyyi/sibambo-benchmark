import { describe, expect, test, setDefaultTimeout } from 'bun:test';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertPinnedToolchain, convertStandard, DEFAULT_RECIPES, derivativeCondition, PINNED, toolchainVersions, type Runner } from '../src/convert';
import { parseGlb } from '../src/glb';
import { realConversion } from './builders';
import { buildFixtureGlb } from './fixtures';

// Tests that spawn the real pinned CLI several times need more than Bun's 5 s default (slower on Windows runners).
// This must run in every file: Bun evaluates a shared module only once, so a call inside builders.ts reaches one file.
setDefaultTimeout(180_000);

const step = (receipt: Awaited<ReturnType<typeof realConversion>>['receipt'], name: string) => receipt.steps.find((item) => item.step === name)!;

describe('pinned glTF-Transform conversion (real CLI on a public synthetic fixture)', () => {
	test('the installed toolchain matches the pins exactly', () => {
		expect(toolchainVersions()).toEqual({ ...PINNED });
		expect(() => assertPinnedToolchain({ ...toolchainVersions(), '@gltf-transform/cli': '4.4.2' })).toThrow(/Toolchain drift.*cli: expected 4.5.1, found 4.4.2/s);
		expect(() => assertPinnedToolchain({ ...toolchainVersions(), draco3dgltf: undefined as unknown as string })).toThrow(/draco3dgltf: expected 1.5.7, found missing/);
	});

	test('derives Meshopt and Draco from the exact Standard GLB and records the effective commands', async () => {
		const { receipt, standardBytes } = await realConversion();
		expect(receipt.overall).toBe('PASS');
		expect(receipt.input.sha256).toBe(parseGlb(standardBytes).sha256);
		expect(receipt.input.extensionsUsed).toEqual([]);
		const meshopt = step(receipt, 'meshopt');
		const draco = step(receipt, 'draco');
		expect(meshopt.command.slice(2, 5)).toEqual(['meshopt', 'standard.glb', 'standard.meshopt.glb']);
		expect(meshopt.command.slice(5)).toEqual(DEFAULT_RECIPES['gltf-transform-meshopt-default'].args);
		expect(draco.command.slice(5)).toEqual(DEFAULT_RECIPES['gltf-transform-draco-default'].args);
		expect(meshopt.extensionsObserved).toContain('EXT_meshopt_compression');
		expect(meshopt.extensionsObserved).not.toContain('KHR_draco_mesh_compression');
		expect(draco.extensionsObserved).toEqual(['KHR_draco_mesh_compression']);
		expect(meshopt.quantizationObserved).toBe(true);
		expect(draco.quantizationObserved).toBe(false);
		expect(meshopt.output!.bytes).toBeLessThan(receipt.input.bytes);
		expect(draco.output!.bytes).toBeLessThan(receipt.input.bytes);
		expect(receipt.toolchain).toEqual({ ...PINNED });
	});

	test('conversion, compression and texture effects are separated and never assumed lossless', async () => {
		const { receipt } = await realConversion();
		const control = step(receipt, 'copy');
		expect(control.effects.geometryExactVsStandard).toBe('PASS');
		expect(control.output!.sha256).not.toBe(receipt.input.sha256); // re-serialization alone changes the bytes
		for (const name of ['meshopt', 'draco']) {
			const item = step(receipt, name);
			expect(item.effects.compressionOnly).toBe(false);
			expect(item.effects.geometryExactVsStandard).toBe('FAIL'); // measured, not assumed
			expect(item.comparisonToStandard!.positionDeviationMax!).toBeGreaterThan(0);
			expect(item.comparisonToStandard!.positionDeviationRelative!).toBeLessThan(1e-3);
			expect(item.comparisonToStandard!.triangleCountEqual).toBe(true);
			expect(item.comparisonToControl).not.toBeNull();
			expect(item.effects.texturesByteIdentical).toBe(true);
			expect(item.comparisonToStandard!.materialNamesEqual && item.comparisonToStandard!.nodeNamesEqual && item.comparisonToStandard!.nodeExtrasEqual).toBe(true);
		}
		expect(step(receipt, 'meshopt').effects.nodeLocalTransformsUnchanged).toBe(false); // quantization rewrites node transforms
		expect(step(receipt, 'draco').effects.nodeLocalTransformsUnchanged).toBe(true);
	});

	test('is deterministic across independent runs and resumable without re-running', async () => {
		const first = await realConversion();
		const outDir = mkdtempSync(join(tmpdir(), 'glb-baselines-rerun-'));
		const again = await convertStandard({ standardPath: first.standardPath, outDir });
		for (const name of ['copy', 'meshopt', 'draco']) expect(step(again, name).output!.sha256).toBe(step(first.receipt, name).output!.sha256);
		const resumed = await convertStandard({ standardPath: first.standardPath, outDir });
		expect(resumed.steps.map((item) => item.status)).toEqual(['SKIPPED_RESUMED', 'SKIPPED_RESUMED', 'SKIPPED_RESUMED']);
		const forced = await convertStandard({ standardPath: first.standardPath, outDir, force: true });
		expect(forced.steps.map((item) => item.status)).toEqual(['PASS', 'PASS', 'PASS']);
	});

	test('a tampered output invalidates resume and is rebuilt', async () => {
		const first = await realConversion();
		const outDir = mkdtempSync(join(tmpdir(), 'glb-baselines-tamper-'));
		await convertStandard({ standardPath: first.standardPath, outDir });
		const target = join(outDir, 'standard.meshopt.glb');
		const bytes = new Uint8Array(readFileSync(target)); bytes[bytes.length - 9] ^= 0xff; writeFileSync(target, bytes);
		const result = await convertStandard({ standardPath: first.standardPath, outDir });
		expect(step(result, 'meshopt').status).toBe('PASS');
		expect(step(result, 'copy').status).toBe('SKIPPED_RESUMED');
	});

	test('fails closed on a corrupted, compressed or in-place Standard GLB', async () => {
		const { dir, standardPath, receipt, outDir } = await realConversion();
		const truncated = join(dir, 'truncated.glb');
		writeFileSync(truncated, new Uint8Array(readFileSync(standardPath)).subarray(0, 300));
		await expect(convertStandard({ standardPath: truncated, outDir: join(dir, 'x1') })).rejects.toThrow(/Standard GLB rejected \(length-mismatch\)/);
		await expect(convertStandard({ standardPath: join(outDir, 'standard.meshopt.glb'), outDir: join(dir, 'x2') })).rejects.toThrow(/already uses EXT_meshopt_compression/);
		await expect(convertStandard({ standardPath: join(outDir, 'standard.draco.glb'), outDir: join(dir, 'x3') })).rejects.toThrow(/KHR_draco_mesh_compression/);
		await expect(convertStandard({ standardPath, outDir: dir })).rejects.toThrow(/different directory/);
		expect(receipt.overall).toBe('PASS');
	});

	test('refuses the generic optimize command', async () => {
		const { dir, standardPath } = await realConversion();
		await expect(convertStandard({ standardPath, outDir: join(dir, 'x4'), steps: ['optimize' as never] })).rejects.toThrow(/generic optimize is refused/);
	});

	test('a failing tool, a no-op output or a missing extension is a step FAIL, never a manifest row', async () => {
		const { dir, standardPath } = await realConversion();
		const failing: Runner = () => ({ status: 1, stdout: '', stderr: 'boom', command: ['node', 'cli', 'meshopt'] });
		const failed = await convertStandard({ standardPath, outDir: join(dir, 'x5'), steps: ['meshopt'], runner: failing });
		expect(failed.overall).toBe('FAIL');
		expect(failed.steps[0].reason).toContain('exited with 1');
		expect(() => derivativeCondition(failed, 'meshopt')).toThrow(/No PASS meshopt step/);

		const noop: Runner = (command, input, output) => { copyFileSync(input, output); return { status: 0, stdout: '', stderr: '', command: ['node', 'cli', command] }; };
		const noopResult = await convertStandard({ standardPath, outDir: join(dir, 'x6'), steps: ['draco'], runner: noop });
		expect(noopResult.steps[0].status).toBe('FAIL');
		expect(noopResult.steps[0].reason).toMatch(/does not declare KHR_draco_mesh_compression/);
		expect(existsSync(join(dir, 'x6', 'standard.draco.log'))).toBe(true);
	});

	test('derivativeCondition carries the parent hash, flags, operations and observed extensions', async () => {
		const { receipt } = await realConversion();
		const condition = derivativeCondition(receipt, 'meshopt');
		expect(condition.lineage).toEqual({ parentCondition: 'glb-standard', parentSha256: receipt.input.sha256 });
		expect(condition.compression!.args).toEqual(DEFAULT_RECIPES['gltf-transform-meshopt-default'].args);
		expect(condition.compression!.effectiveOperations.join(' ')).toContain('quantize');
		expect(condition.texture!.processing).toBe('none');
		expect(Object.values(condition.gates).every((gate) => gate.status === 'NOT_RUN')).toBe(true);
	});

	test('the synthetic fixture itself is bit-stable', async () => {
		expect(parseGlb(await buildFixtureGlb()).sha256).toBe('56b6086732ade084f13dbf338b080e78ab89300ad6e8f57087bf6f97d71058de');
	});
});
