import { expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MeshoptEncoder } from 'meshoptimizer';
import { convertStandard, derivativeCondition, type ConvertOptions } from '../src/convert';
import { MESHOPT_EXTENSION, readGlb } from '../src/glb';
import { sha256Hex } from '../src/hash';
import { validateManifest } from '../src/manifest';
import { GLTFPACK_PIN, RESEARCH_MESHOPT_ID, RESEARCH_MESHOPT_RECIPE } from '../src/meshopt-recipe';
import { verifyFiles } from '../src/verify';
import { fiveWayManifest, realConversion } from './builders';
import { buildFixtureGlb } from './fixtures';

setDefaultTimeout(180_000);

const cli = join(import.meta.dir, '../src/cli.ts');
const run = (args: string[], env: Record<string, string | undefined> = {}) => {
	const result = Bun.spawnSync([process.execPath, cli, ...args], {
		env: { ...process.env, SIB_GLTFPACK: undefined, ...env }, stdout: 'pipe', stderr: 'pipe'
	});
	return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() };
};
const ok = { status: 0, stdout: '', stderr: '' };
const fileBytes = (path: string) => new Uint8Array(readFileSync(path));

async function setup() {
	const root = mkdtempSync(join(tmpdir(), 'research-meshopt-'));
	const standard = await buildFixtureGlb();
	const options: ConvertOptions = {
		researchMeshopt: true, steps: ['meshopt'], standardPath: join(root, 'standard.glb'), outDir: join(root, 'derived')
	};
	writeFileSync(options.standardPath, standard);
	return { root, standard, options, outputPath: join(options.outDir, 'standard.meshopt.glb') };
}

function glb(json: unknown, bin: Uint8Array) {
	const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
	const jsonLength = Math.ceil(jsonBytes.length / 4) * 4;
	const binLength = Math.ceil(bin.byteLength / 4) * 4;
	const bytes = new Uint8Array(28 + jsonLength + binLength);
	const header = new DataView(bytes.buffer);
	header.setUint32(0, 0x46546c67, true);
	header.setUint32(4, 2, true);
	header.setUint32(8, bytes.length, true);
	header.setUint32(12, jsonLength, true);
	header.setUint32(16, 0x4e4f534a, true);
	bytes.fill(0x20, 20, 20 + jsonLength);
	bytes.set(jsonBytes, 20);
	header.setUint32(20 + jsonLength, binLength, true);
	header.setUint32(24 + jsonLength, 0x004e4942, true);
	bytes.set(bin, 28 + jsonLength);
	return bytes;
}

// Build actual encoded streams without an installed gltfpack, using the public fixture and pinned JS codec.
// This exercises the output validator. The separate CLI smoke test below exercises real gltfpack provenance.
async function encodedFixture(standard: Uint8Array, corrupt?: 'stream' | 'indices' | 'float' | 'range') {
	const { json, bin } = readGlb(standard);
	const views = json.bufferViews as Array<{ buffer: number; byteOffset: number; byteLength: number; byteStride?: number; extensions?: unknown }>;
	const [image, ...geometry] = views;
	const imageBytes = Uint8Array.from(bin!.subarray(image.byteOffset, image.byteOffset + image.byteLength));
	const chunks = [imageBytes];
	image.byteOffset = 0;
	let offset = imageBytes.length;
	let decoded = 0;
	await MeshoptEncoder.ready;
	for (const view of geometry) {
		const input = Uint8Array.from(bin!.subarray(view.byteOffset, view.byteOffset + view.byteLength));
		const stride = view.byteStride ?? 2;
		const mode = view.byteStride ? 'ATTRIBUTES' : 'TRIANGLES';
		const count = view.byteLength / stride;
		if (mode === 'TRIANGLES' && corrupt === 'indices') new DataView(input.buffer).setUint16(0, 65535, true);
		const stream = MeshoptEncoder.encodeGltfBuffer(input, count, stride, mode);
		if (mode === 'ATTRIBUTES' && corrupt === 'stream') stream.fill(0);
		view.buffer = 1;
		view.byteOffset = decoded;
		view.extensions = { [MESHOPT_EXTENSION]: {
			buffer: 0, byteOffset: offset, byteLength: corrupt === 'range' ? Number.MAX_SAFE_INTEGER : stream.length, byteStride: stride, count, mode
		} };
		decoded += view.byteLength;
		const aligned = new Uint8Array(Math.ceil(stream.length / 4) * 4);
		aligned.set(stream);
		chunks.push(aligned);
		offset += aligned.length;
	}
	if (corrupt === 'float') (json.accessors as Array<{ componentType: number }>)[0].componentType = 5122;
	json.asset = { generator: 'gltfpack 1.2', version: '2.0' };
	json.extensionsUsed = [MESHOPT_EXTENSION];
	json.extensionsRequired = [MESHOPT_EXTENSION];
	json.buffers = [{ byteLength: offset }, { byteLength: decoded, extensions: { [MESHOPT_EXTENSION]: { fallback: true } } }];
	const payload = new Uint8Array(offset);
	let start = 0;
	for (const chunk of chunks) {
		payload.set(chunk, start);
		start += chunk.length;
	}
	return glb(json, payload);
}

test('default CLI fails closed with no encoder, leaving the legacy recipe opt-in', async () => {
	const { options, outputPath } = await setup();
	const args = ['convert', '--standard', options.standardPath, '--out-dir', options.outDir, '--steps', 'meshopt'];
	expect(run(args)).toMatchObject({ code: 1, out: expect.stringContaining('gltfpack binary not provided') });
	expect(existsSync(outputPath)).toBe(false);
	expect(JSON.parse(readFileSync(join(options.outDir, 'standard.manifest-fragments.json'), 'utf8'))).toEqual({});
	expect(run([...args, '--legacy-meshopt'])).toMatchObject({ code: 0, out: expect.stringContaining('overall PASS') });
	const old = readGlb(fileBytes(outputPath));
	expect(old.summary.generator).toBe('glTF-Transform v4.5.1');
	expect(old.summary.extensionsRequired).toContain(MESHOPT_EXTENSION);
	expect((old.json.bufferViews as Array<{ extensions?: object }>).filter((view) => view.extensions)).toHaveLength(4);
	expect(run([...args, '--gltfpack', options.standardPath])).toMatchObject({ code: 1, out: expect.stringContaining('Toolchain drift') });
	expect(sha256Hex(fileBytes(outputPath))).toBe(old.summary.sha256);
	expect(JSON.parse(readFileSync(join(options.outDir, 'standard.manifest-fragments.json'), 'utf8'))).toEqual({});
});

test('meshopt-gt remains supplementary and cannot emit a primary Meshopt fragment', async () => {
	const { options, outputPath } = await setup();
	expect(run(['convert', '--standard', options.standardPath, '--out-dir', options.outDir, '--steps', 'meshopt-gt']).code).toBe(0);
	expect(existsSync(outputPath)).toBe(false);
	expect(readGlb(fileBytes(join(options.outDir, 'standard.meshopt-gt.glb'))).summary.extensionsRequired).toContain(MESHOPT_EXTENSION);
	expect(JSON.parse(readFileSync(join(options.outDir, 'standard.manifest-fragments.json'), 'utf8'))).toEqual({});
});

test('missing, unreadable, or wrong binary never dispatches an encoder', async () => {
	const { options } = await setup();
	for (const [binary, hashFile, reason] of [
		['', () => { throw new Error('unexpected hash'); }, /not provided/],
		['absent.exe', () => { throw new Error('file absent'); }, /file absent/],
		['other.exe', () => '0'.repeat(64), /Toolchain drift/]
	] as const) {
		const receipt = await convertStandard({ ...options, gltfpack: binary }, { hashFile, spawn: () => { throw new Error('unexpected spawn'); } });
		expect(receipt.steps[0]).toMatchObject({ status: 'FAIL', reason: expect.stringMatching(reason), output: null });
	}
});

test('nonzero exit, timeout and exit zero without output cannot reuse a stale derivative', async () => {
	const { options, standard, outputPath } = await setup();
	const old = await convertStandard({ ...options, researchMeshopt: false });
	const stale = old.steps[0].output!.sha256;
	const deps = { hashFile: () => GLTFPACK_PIN.sha256 };
	for (const [result, reason] of [
		[{ ...ok, status: 7 }, /exited with 7/],
		[{ ...ok, status: null, timedOut: true }, /DNF: exceeded 0.25 s/],
		[ok, /without writing an output/]
	] as const) {
		const receipt = await convertStandard({ ...options, gltfpack: 'stub.exe', timeoutMs: 250 }, {
			...deps, spawn: (_file, argv, timeout) => {
				expect(argv.slice(4)).toEqual(RESEARCH_MESHOPT_RECIPE.args);
				expect(timeout).toBe(250);
				expect(argv[3]).not.toBe(outputPath);
				return result;
			}
		});
		expect(receipt.steps[0]).toMatchObject({ status: 'FAIL', reason: expect.stringMatching(reason), output: null });
		expect(() => derivativeCondition(receipt, 'meshopt')).toThrow('No PASS');
		expect(sha256Hex(fileBytes(outputPath))).toBe(stale);
		expect(sha256Hex(fileBytes(options.standardPath))).toBe(sha256Hex(standard));
		expect(readdirSync(options.outDir).some((name) => name.startsWith('.meshopt-'))).toBe(false);
	}
});

test('rejects raw, metadata-only, unrelated encoder, bad ranges and corrupted or invalid decoded data', async () => {
	const { options, standard, outputPath } = await setup();
	const legacy = await realConversion();
	const fake = readGlb(standard);
	fake.json.asset = { generator: 'gltfpack 1.2', version: '2.0' };
	fake.json.extensionsUsed = fake.json.extensionsRequired = [MESHOPT_EXTENSION];
	const cases: Array<[Uint8Array, RegExp]> = [
		[new Uint8Array(32), /bad-magic/],
		[standard, /does not declare/],
		[glb(fake.json, fake.bin!), /no compressed/],
		[fileBytes(join(legacy.outDir, 'standard.meshopt.glb')), /generator/],
		[await encodedFixture(standard, 'float'), /must store FLOAT/],
		[await encodedFixture(standard, 'range'), /Invalid encoded range/],
		[await encodedFixture(standard, 'stream'), /Output rejected/],
		[await encodedFixture(standard, 'indices'), /indices are out of range/]
	];
	for (const [bytes, reason] of cases) {
		const converted = await convertStandard({ ...options, gltfpack: 'stub.exe' }, {
			hashFile: () => GLTFPACK_PIN.sha256, spawn: (_file, args) => { writeFileSync(args[3], bytes); return ok; }
		});
		expect(converted.steps[0]).toMatchObject({ status: 'FAIL', output: null, reason: expect.stringMatching(reason) });
		expect(existsSync(outputPath)).toBe(false);
	}
});

test('research binding requires recipe provenance and decodes even without --measure', async () => {
	const { root, options, standard, outputPath } = await setup();
	const payload = await encodedFixture(standard);
	const receipt = await convertStandard({ ...options, gltfpack: 'stub.exe' }, {
		hashFile: () => GLTFPACK_PIN.sha256, spawn: (_file, args) => { writeFileSync(args[3], payload); return ok; }
	});
	expect(receipt.steps[0]).toMatchObject({
		status: 'PASS', recipeId: RESEARCH_MESHOPT_ID, encoderSha256: GLTFPACK_PIN.sha256,
		meshoptPayload: { compressedViews: 2, encodedBytes: expect.any(Number), decodedBytes: 7136 },
		comparisonToStandard: { triangleCountEqual: true, exactGeometry: 'PASS', texturesByteIdentical: true }
	});
	const { manifest } = await fiveWayManifest();
	expect(validateManifest(manifest).ok).toBe(true);
	expect(validateManifest(manifest, true).ok).toBe(false);
	const family = manifest.families[0];
	const fragment = derivativeCondition(receipt, 'meshopt', null, 'derived/');
	fragment.sourceSha256 = family.source.skp!.sha256;
	family.conditions['glb-meshopt'] = fragment;
	manifest.conversionRecipes[RESEARCH_MESHOPT_ID] = RESEARCH_MESHOPT_RECIPE;
	expect(validateManifest(manifest, true).ok).toBe(true);
	fragment.producer!.options!.encoderSha256 = 'c'.repeat(64);
	expect(validateManifest(manifest).ok).toBe(false);
	fragment.producer!.options!.encoderSha256 = GLTFPACK_PIN.sha256;
	const check = async () => (await verifyFiles(manifest, root)).find((row) => row.condition === 'glb-meshopt');
	expect(await check()).toMatchObject({ status: 'PASS', reason: expect.stringContaining('Decoded 2 Meshopt views') });
	const corrupted = await encodedFixture(standard, 'stream');
	writeFileSync(outputPath, corrupted);
	fragment.artifact!.sha256 = sha256Hex(corrupted);
	fragment.artifact!.bytes = corrupted.byteLength;
	expect(await check()).toMatchObject({ status: 'FAIL', reason: expect.stringContaining('GLB rejected') });
});

const realBinary = process.env.SIB_TEST_GLTFPACK;
test.skipIf(!realBinary)('real pinned gltfpack CLI produces encoded, decodable float geometry', async () => {
	const { options, standard, outputPath } = await setup();
	const result = run(['convert', '--standard', options.standardPath, '--out-dir', options.outDir, '--steps', 'meshopt', '--gltfpack', realBinary!], { SIB_GLTFPACK: 'wrong-env.exe' });
	expect(result).toMatchObject({ code: 0, out: expect.stringContaining('overall PASS') });
	const receipt = JSON.parse(readFileSync(join(options.outDir, 'standard.conversion-receipt.json'), 'utf8'));
	expect(receipt.steps[0]).toMatchObject({
		status: 'PASS', recipeId: RESEARCH_MESHOPT_ID, encoderSha256: GLTFPACK_PIN.sha256,
		meshoptPayload: { compressedViews: 4, encodedBytes: 2008, decodedBytes: 6460 },
		comparisonToStandard: { triangleCountEqual: true, texturesByteIdentical: true },
		output: { sha256: sha256Hex(fileBytes(outputPath)) }
	});
	expect(readGlb(fileBytes(outputPath)).summary.extensionsRequired).toContain(MESHOPT_EXTENSION);
	expect(sha256Hex(fileBytes(options.standardPath))).toBe(sha256Hex(standard));
});
