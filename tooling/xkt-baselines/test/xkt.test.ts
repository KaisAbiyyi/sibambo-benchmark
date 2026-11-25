import { expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ImageUtils, NodeIO } from '@gltf-transform/core';
import { sha256Hex } from '../../glb-baselines/src/hash';
import { convertXkt } from '../src/convert';
import { materializeHarness } from '../src/harness-assets';
import { inspectXkt } from '../src/inspect';
import { prepareGlb, readBytes } from '../src/prepare';
import { XKT_RECIPE, XKT_TIMEOUT_MS } from '../src/toolchain';
import { ktx2Header, writeSyntheticStandard, xktElementOffset, xktWithTextures } from './fixture';

setDefaultTimeout(120_000);

async function setup() {
	const root = mkdtempSync(join(tmpdir(), 'xkt-c3-'));
	const standard = join(root, 'standard.glb');
	await writeSyntheticStandard(standard);
	const prepDir = join(root, 'prep');
	const preparation = await prepareGlb(standard, prepDir);
	return { root, standard, preparation, prepDir, report: join(prepDir, 'standard.tex4.report.json'), out: join(root, 'runs') };
}

test('tex4 retains historical dimensions, PNG settings and the exact area boundary', async () => {
	const { standard, preparation, prepDir } = await setup();
	const io = new NodeIO();
	const snapshot = async (file: string) => Object.fromEntries((await io.read(file)).getRoot().listTextures().map((texture) => {
		const bytes = texture.getImage()!;
		return [texture.getName(), { dimensions: ImageUtils.getSize(bytes, texture.getMimeType()), mime: texture.getMimeType(), hash: sha256Hex(bytes) }];
	}));
	const before = await snapshot(standard);
	const after = await snapshot(preparation.prepared.path);
	expect(preparation.textures).toMatchObject({ changed: 3, kept: 1, total: 4 });
	expect(preparation.textures.report.map(({ name }) => name)).toEqual(['443x443', '1x3', '4x24']);
	expect(after['443x443']).toMatchObject({ dimensions: [444, 444], mime: 'image/png' });
	expect(after['1x3']).toMatchObject({ dimensions: [16, 16], mime: 'image/png' });
	expect(after['4x24']).toMatchObject({ dimensions: [16, 24], mime: 'image/png' });
	expect(after['4x64']).toEqual(before['4x64']);
	expect(sha256Hex(readBytes(standard))).toBe(preparation.standard.sha256);
	expect(sha256Hex(readBytes(preparation.prepared.path))).toBe(preparation.prepared.sha256);
	await expect(prepareGlb(standard, prepDir)).rejects.toThrow('fresh preparation destination');
});

test('inspection reports zeroed texture, zero dimensions and out-of-bounds level bytes', () => {
	const badDimensions = ktx2Header();
	new DataView(badDimensions.buffer).setUint32(24, 0, true);
	const badLength = ktx2Header();
	new DataView(badLength.buffer).setBigUint64(88, 999n, true);
	expect(inspectXkt(xktWithTextures([ktx2Header(), new Uint8Array(80), badDimensions, badLength]))).toMatchObject({
		textures: 4, validTextures: 1, invalidTextures: 3, invalid: [
			{ index: 1, reason: expect.stringContaining('identifier') },
			{ index: 2, reason: expect.stringContaining('non-zero') },
			{ index: 3, reason: expect.stringContaining('payload range') }
		]
	});
	const broken = xktWithTextures([ktx2Header()]);
	new DataView(broken.buffer).setUint32(8, 999_999, true);
	expect(() => inspectXkt(broken)).toThrow('exceeds file size');
	const badDeflate = xktWithTextures([ktx2Header()]);
	badDeflate.set([0, 0], xktElementOffset(badDeflate, 1));
	expect(() => inspectXkt(badDeflate)).toThrow('Could not inflate XKT texture bytes');
	expect(inspectXkt(xktWithTextures([])).textures).toBe(0);
});

test('conversion refuses incomplete v12 tables and corrupt non-texture streams even after exit zero', async () => {
	const { report, out } = await setup();
	const complete = () => xktWithTextures([ktx2Header()]);
	const missingPositions = complete();
	new DataView(missingPositions.buffer).setUint32((2 + 4) * 4, 0, true);
	const badPositions = complete();
	badPositions.set([0, 0], xktElementOffset(badPositions, 4));
	const cases = [
		[xktWithTextures([ktx2Header()], 'four-elements'), 'Expected 29 XKT v12 elements, received 4'],
		[complete().subarray(0, 40), 'Truncated XKT element table'],
		[missingPositions, 'Missing compressed XKT stream: positions'],
		[badPositions, 'Could not inflate XKT positions'],
		[xktWithTextures([ktx2Header()], 'truncated-positions'), 'Incomplete compressed stream']
	] as const;
	expect(inspectXkt(complete())).toMatchObject({ elements: 29, validTextures: 1, invalidTextures: 0 });
	for (const [bytes, reason] of cases) {
		expect(() => inspectXkt(bytes)).toThrow(reason);
		const receipt = await convertXkt(report, out, { run: (_node, args) => {
			writeFileSync(args[args.indexOf('-o') + 1], bytes);
			return { exitCode: 0, timedOut: false, stdout: '', stderr: '' };
		} });
		expect(receipt).toMatchObject({ status: 'FAIL', exitCode: 0, inspection: null, invalidTextures: null, output: null });
		expect(receipt.reason).toContain(reason);
		expect(JSON.parse(readFileSync(join(receipt.runDirectory, 'conversion-receipt.json'), 'utf8'))).toEqual(receipt);
	}
});

test('failed exit and invalid or missing output produce new FAIL receipts with no usable artifact', async () => {
	const { report, out } = await setup();
	const directories = new Set<string>();
	for (const failure of ['exit', 'invalid', 'omitted', 'zero'] as const) {
		const receipt = await convertXkt(report, out, { run: (_node, args, directory, timeout) => {
			expect(directories.has(directory)).toBe(false);
			directories.add(directory);
			expect(timeout).toBe(XKT_TIMEOUT_MS);
			expect(args.slice(-2)).toEqual(['-b', '-l']);
			expect(existsSync(join(directory, 'modules/textures/dist/libs/basis_encoder.js'))).toBe(true);
			expect(existsSync(join(directory, 'modules/textures/dist/libs/basis_encoder.wasm'))).toBe(true);
			if (failure !== 'omitted') {
				const textures = failure === 'invalid' ? [new Uint8Array(96)] : failure === 'exit' ? [ktx2Header()] : [];
				writeFileSync(args[args.indexOf('-o') + 1], xktWithTextures(textures));
			}
			return { exitCode: failure === 'exit' ? 17 : 0, timedOut: false, stdout: '', stderr: '' };
		} });
		expect(receipt).toMatchObject({ status: 'FAIL', output: null });
		if (failure === 'exit') expect(receipt.reason).toContain('exited with 17');
		if (failure === 'invalid') expect(receipt.invalidTextures).toBe(1);
		if (failure === 'omitted') expect(receipt.reason).toContain('ENOENT');
		if (failure === 'zero') expect(receipt.reason).toContain('zero textures');
		expect(JSON.parse(readFileSync(join(receipt.runDirectory, 'conversion-receipt.json'), 'utf8')).status).toBe('FAIL');
	}
});

test('preparation SHA drift refuses execution and post-dispatch drift cannot publish PASS', async () => {
	const { report, preparation, out, standard } = await setup();
	const originalReport = readBytes(report);
	const changedReport = JSON.parse(new TextDecoder().decode(originalReport));
	changedReport.tools.sharp = '0.0.0';
	writeFileSync(report, JSON.stringify(changedReport));
	const drift = await convertXkt(report, out, { run: () => { throw new Error('should not dispatch'); } });
	expect(drift).toMatchObject({ status: 'FAIL', reason: 'Preparation toolchain does not match the tex4 recipe.', command: [], output: null });
	writeFileSync(report, originalReport);
	const bytes = readBytes(standard);
	writeFileSync(standard, new Uint8Array([1, 2]));
	const before = await convertXkt(report, out, { run: () => { throw new Error('should not dispatch'); } });
	expect(before).toMatchObject({ status: 'FAIL', reason: 'Standard GLB does not match its preparation identity.', command: [], output: null });
	writeFileSync(standard, bytes);
	const after = await convertXkt(report, out, { run: (_node, args) => {
		writeFileSync(args[args.indexOf('-o') + 1], xktWithTextures([ktx2Header()]));
		writeFileSync(preparation.prepared.path, new Uint8Array([3]));
		return { exitCode: 0, timedOut: false, stdout: '', stderr: '' };
	} });
	expect(after).toMatchObject({ status: 'FAIL', reason: 'Prepared GLB does not match its preparation identity.', exitCode: 0, output: null });
});

test('actual process timeout is DNF and the fresh pinned retry emits only valid KTX2 payloads', async () => {
	const { report, out, preparation } = await setup();
	const timed = await convertXkt(report, out, { timeoutMs: 1 });
	expect(timed).toMatchObject({ status: 'FAIL', timedOut: true, reason: 'DNF: exceeded 0.001 s', output: null });
	const result = await convertXkt(report, out);
	if (!result.output || !result.inspection) throw new Error(`Expected real converter PASS: ${result.reason}`);
	expect(result).toMatchObject({
		status: 'PASS', recipeId: XKT_RECIPE, timedOut: false, exitCode: 0, timeoutMs: XKT_TIMEOUT_MS,
		standard: preparation.standard, prepared: preparation.prepared, invalidTextures: 0,
		inspection: { version: 12, elements: 29, textures: 4, validTextures: 4, invalidTextures: 0 },
		tools: { converter: '1.3.2', loadersTextures: '4.3.4', cli: { sha256: expect.stringMatching(/^[a-f0-9]{64}$/) } }
	});
	expect(result.runDirectory).not.toBe(timed.runDirectory);
	expect(sha256Hex(readBytes(result.output.path))).toBe(result.output.sha256);
	expect(inspectXkt(readBytes(result.output.path))).toEqual(result.inspection);
	expect(sha256Hex(readBytes(result.tools!.defaultConfig.path))).toBe(result.tools!.defaultConfig.sha256);
	expect(result.tools!.basisEncoder.every((asset) => sha256Hex(readBytes(asset.path)) === asset.sha256)).toBe(true);
});

test('harness assets are materialized locally and covered by their build identity', () => {
	const out = mkdtempSync(join(tmpdir(), 'xkt-harness-'));
	const build = materializeHarness(out);
	expect(build.sdkVersion).toBe('2.6.114');
	expect(Object.keys(build.assets)).toHaveLength(4);
	expect(build.buildId).toBe(sha256Hex(JSON.stringify(build.assets)));
	for (const [name, hash] of Object.entries(build.assets)) expect(sha256Hex(readBytes(join(out, name)))).toBe(hash);
});
