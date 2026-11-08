import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { deflateSync } from 'node:zlib';
import { describe, expect, test } from 'bun:test';
import { decode as jsquashDecode, init as initDecoder } from '@jsquash/png/decode.js';
import jsquashEncode, { init as initEncoder } from '@jsquash/png/encode.js';
import { decodeMaterials, hydrateSemanticMaterials } from './bomc-loader';
import type { ImagePixelCodec } from './image-pixel-codec';

type Material = Parameters<typeof hydrateSemanticMaterials>[0][number];
type Texture = Parameters<typeof hydrateSemanticMaterials>[1][number];

/**
 * E4 Material v2 through the REAL image codec (the pinned @jsquash WASM PNG decoder/encoder), not a mock.
 * The source pixel, HLS deltas and expected output come from the colorize regression vector used by the parity branch's
 * contract test. This proves the v2 reader chain on this branch; it is not a native producer capture.
 *
 * The app loads the same WASM through Vite `?url` imports, which a Bun test cannot do, so this codec initialises the same pinned
 * @jsquash/png decoder and encoder from the WASM bytes. The decoder, encoder and the colorize/hash logic under test are real.
 */
const wasmPath = createRequire(import.meta.url).resolve('@jsquash/png/codec/pkg/squoosh_png_bg.wasm');
let ready: Promise<void> | undefined;
const realPngCodec: ImagePixelCodec = {
	async decode(source) {
		ready ??= (async () => { const module = await WebAssembly.compile(readFileSync(wasmPath)); await initDecoder(module); await initEncoder(module); })();
		await ready;
		const frame = await jsquashDecode(source.bytes.buffer.slice(source.bytes.byteOffset, source.bytes.byteOffset + source.bytes.byteLength) as ArrayBuffer, { bitDepth: 8 });
		return { width: frame.width, height: frame.height, data: new Uint8ClampedArray(frame.data) };
	},
	async encodePng(frame) {
		await ready;
		return new Uint8Array(await jsquashEncode({ data: new Uint8ClampedArray(frame.data), width: frame.width, height: frame.height } as ImageData, { bitDepth: 8 } as never));
	}
};
const SOURCE_RGBA = [115, 137, 98, 255];
const OUTPUT_RGBA = Uint8Array.from([147, 156, 158, 255]);
const OUTPUT_HASH = createHash('sha256').update(OUTPUT_RGBA).digest('hex');
const DELTAS: [number, number, number] = [92.58741048890613, 0.13725490868091583, -0.11229892646129502];

function crc32(bytes: Uint8Array) {
	let crc = 0xffffffff;
	for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
	return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array) {
	const out = new Uint8Array(12 + data.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length); out.set(new TextEncoder().encode(type), 4); out.set(data, 8); view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
	return out;
}
function onePixelPng(rgba: number[]) {
	const header = new Uint8Array(13); new DataView(header.buffer).setUint32(0, 1); new DataView(header.buffer).setUint32(4, 1); header.set([8, 6, 0, 0, 0], 8);
	const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', header), chunk('IDAT', new Uint8Array(deflateSync(Uint8Array.of(0, ...rgba)))), chunk('IEND', new Uint8Array())];
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0; for (const part of parts) { out.set(part, at); at += part.length; }
	return out;
}

const png = onePixelPng(SOURCE_RGBA);
const texture = (patch: Partial<Texture> = {}): Texture => ({
	media: 1, sourceMedia: 1, encodedHashVerified: true, width: 1, height: 1, hash: createHash('sha256').update(png).digest('hex'),
	bytes: png, assetPath: 'bomc/textures/source.png', payloadByteLength: png.length, ...patch
});
const material = (outputHash = OUTPUT_HASH, mode: 1 | 2 = 1): Material => ({
	name: 'semantic', displayName: 'semantic', rgba: [180, 160, 140, 255], opacity: 1, texture: 0, textureWidthM: 1, textureHeightM: 1,
	semantic: { materialType: 2, colorizeMode: mode, deltas: DELTAS, outputRgbaSha256: outputHash }
});

describe('E4 material section v2 with the real PNG codec', () => {
	test('decodes a real PNG, colorizes, verifies the output RGBA SHA-256 and emits a PNG asset', async () => {
		const result = await hydrateSemanticMaterials([material()], [texture()], { codec: realPngCodec });
		expect(result.diagnostics).toMatchObject({ sectionVersion: 2, activeCount: 1, verifiedCount: 1, generatedAssetCount: 1, baseDecodeCount: 1 });
		expect(result.diagnostics.materialProofs[0]).toMatchObject({ materialIndex: 0, textureIndex: 0, expectedRgbaSha256: OUTPUT_HASH, actualRgbaSha256: OUTPUT_HASH });
		expect(result.assets).toHaveLength(1);
		expect(Array.from(result.assets[0].bytes.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
		expect(result.assets[0].path).toContain(OUTPUT_HASH);
	});

	test('fails closed when the declared output hash does not match the decoded pixels', async () => {
		await expect(hydrateSemanticMaterials([material('e'.repeat(64))], [texture()], { codec: realPngCodec })).rejects.toThrow('RGBA hash mismatch');
	});

	test('fails closed on a corrupt source PNG', async () => {
		const corrupt = png.slice(0, 40); // truncated inside IDAT: the decoder must fail and the loader must not guess pixels
		await expect(hydrateSemanticMaterials([material()], [texture({ bytes: corrupt })], { codec: realPngCodec })).rejects.toThrow(/image decode failed|RGBA|PNG/i);
	});

	test('the v1-only reader on main would reject the same section: version 3 is still refused here', () => {
		const strings = ['a'];
		const bytes = Uint8Array.of(3, 1, 1, 0, 0, 0, 0, 0);
		expect(() => decodeMaterials(bytes, strings, 0)).toThrow('material section version');
	});
});
