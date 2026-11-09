import { describe, expect, test } from 'bun:test';
import { GlbError, parseGlb } from '../src/glb';
import { buildFixtureGlb } from './fixtures';

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const code = (action: () => unknown) => { try { action(); } catch (error) { return error instanceof GlbError ? error.code : `other:${String(error)}`; } return 'no-error'; };

describe('strict GLB container parser', () => {
	test('summarizes a valid synthetic GLB without claiming compression', async () => {
		const glb = await buildFixtureGlb();
		const summary = parseGlb(glb);
		expect(summary.bytes).toBe(glb.byteLength);
		expect(summary.counts).toMatchObject({ meshes: 1, primitives: 1, materials: 1, textures: 1, images: 1, scenes: 1 });
		expect(summary.nodeNames).toEqual(['Wall', 'Slab', 'Model']);
		expect(summary.imageSha256).toHaveLength(1);
		expect(summary.compression).toEqual({ meshopt: false, draco: false, quantization: false });
		expect(summary.sha256).toMatch(/^[0-9a-f]{64}$/);
	});

	test('builds are deterministic', async () => {
		expect(parseGlb(await buildFixtureGlb()).sha256).toBe(parseGlb(await buildFixtureGlb()).sha256);
	});

	test('rejects truncated, empty and short files', async () => {
		const glb = await buildFixtureGlb();
		expect(code(() => parseGlb(new Uint8Array(0)))).toBe('truncated');
		expect(code(() => parseGlb(glb.subarray(0, 19)))).toBe('truncated');
		expect(code(() => parseGlb(glb.subarray(0, glb.byteLength - 8)))).toBe('length-mismatch');
	});

	test('rejects bad magic, version and header length', async () => {
		const glb = await buildFixtureGlb();
		const magic = glb.slice(); magic[0] = 0;
		const version = glb.slice(); view(version).setUint32(4, 1, true);
		const length = glb.slice(); view(length).setUint32(8, glb.byteLength + 4, true);
		expect(code(() => parseGlb(magic))).toBe('bad-magic');
		expect(code(() => parseGlb(version))).toBe('bad-version');
		expect(code(() => parseGlb(length))).toBe('length-mismatch');
	});

	test('rejects corrupted chunk framing and JSON', async () => {
		const glb = await buildFixtureGlb();
		const jsonType = glb.slice(); view(jsonType).setUint32(16, 0x004e4942, true);
		const alignment = glb.slice(); view(alignment).setUint32(12, view(glb).getUint32(12, true) + 1, true);
		const overrun = glb.slice(); view(overrun).setUint32(12, view(glb).getUint32(12, true) + 0x10000000, true);
		const brokenJson = glb.slice(); brokenJson[22] = 0xff;
		expect(code(() => parseGlb(jsonType))).toBe('chunk-order');
		expect(code(() => parseGlb(alignment))).toBe('chunk-alignment');
		expect(code(() => parseGlb(overrun))).toBe('truncated');
		expect(code(() => parseGlb(brokenJson))).toBe('json-parse');
	});

	test('rejects a GLB whose JSON references data outside the BIN chunk', async () => {
		const glb = await buildFixtureGlb();
		const length = view(glb).getUint32(12, true);
		const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length)));
		json.bufferViews[0].byteLength = 10_000_000;
		const encoded = new TextEncoder().encode(JSON.stringify(json));
		const padded = new Uint8Array(Math.ceil(encoded.byteLength / 4) * 4).fill(0x20); padded.set(encoded);
		const rest = glb.subarray(20 + length);
		const out = new Uint8Array(12 + 8 + padded.byteLength + rest.byteLength);
		out.set(glb.subarray(0, 12)); const v = view(out); v.setUint32(8, out.byteLength, true); v.setUint32(12, padded.byteLength, true); v.setUint32(16, 0x4e4f534a, true);
		out.set(padded, 20); out.set(rest, 20 + padded.byteLength);
		expect(code(() => parseGlb(out))).toBe('buffer-range');
	});

	test('rejects external or data-URI buffers and undeclared required extensions', async () => {
		const glb = await buildFixtureGlb();
		const length = view(glb).getUint32(12, true);
		const rewrite = (mutate: (json: Record<string, unknown>) => void) => {
			const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length)));
			mutate(json);
			const encoded = new TextEncoder().encode(JSON.stringify(json));
			const padded = new Uint8Array(Math.ceil(encoded.byteLength / 4) * 4).fill(0x20); padded.set(encoded);
			const rest = glb.subarray(20 + length);
			const out = new Uint8Array(20 + padded.byteLength + rest.byteLength);
			out.set(glb.subarray(0, 12)); const v = view(out); v.setUint32(8, out.byteLength, true); v.setUint32(12, padded.byteLength, true); v.setUint32(16, 0x4e4f534a, true);
			out.set(padded, 20); out.set(rest, 20 + padded.byteLength);
			return out;
		};
		expect(code(() => parseGlb(rewrite((json) => { (json.buffers as Array<Record<string, unknown>>)[0].uri = 'data:application/octet-stream;base64,AA=='; })))).toBe('external-resource');
		expect(code(() => parseGlb(rewrite((json) => { json.extensionsRequired = ['EXT_meshopt_compression']; })))).toBe('extension-declaration');
	});
});
