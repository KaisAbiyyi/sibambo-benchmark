import { SHA256_PATTERN, sha256Hex } from './hash';

export class GlbError extends Error {
	constructor(readonly code: string, message: string) {
		super(message);
		this.name = 'GlbError';
	}
}

export const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
export const MESHOPT_EXTENSION = 'EXT_meshopt_compression';
export const DRACO_EXTENSION = 'KHR_draco_mesh_compression';
export const QUANTIZATION_EXTENSION = 'KHR_mesh_quantization';
export const MAX_GLB_BYTES = 2 * 1024 ** 3;

export type GlbSummary = {
	bytes: number;
	sha256: string;
	version: 2;
	generator: string | null;
	extensionsUsed: string[];
	extensionsRequired: string[];
	counts: { scenes: number; nodes: number; meshes: number; primitives: number; accessors: number; bufferViews: number; materials: number; textures: number; images: number };
	imageSha256: string[];
	nodeNames: string[];
	binChunkBytes: number;
	compression: { meshopt: boolean; draco: boolean; quantization: boolean };
};

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => value !== null && typeof value === 'object' && !Array.isArray(value);
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const strings = (value: unknown, label: string): string[] => {
	if (value === undefined) return [];
	if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw new GlbError('json-schema', `${label} must be an array of strings.`);
	return value as string[];
};

/** Strict binary glTF 2.0 container check. Throws GlbError with a stable code; never trusts declared sizes. */
export function parseGlb(bytes: Uint8Array): GlbSummary {
	return readGlb(bytes).summary;
}

export function readGlb(bytes: Uint8Array): { summary: GlbSummary; json: Json; bin: Uint8Array | null } {
	if (bytes.byteLength < 20) throw new GlbError('truncated', 'File is shorter than a GLB header and one chunk header.');
	if (bytes.byteLength > MAX_GLB_BYTES) throw new GlbError('too-large', 'GLB exceeds the 2 GiB container limit.');
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (view.getUint32(0, true) !== GLB_MAGIC) throw new GlbError('bad-magic', 'Missing glTF magic.');
	if (view.getUint32(4, true) !== 2) throw new GlbError('bad-version', 'Only GLB container version 2 is supported.');
	const declared = view.getUint32(8, true);
	if (declared !== bytes.byteLength) throw new GlbError('length-mismatch', `Header length ${declared} does not match file size ${bytes.byteLength}.`);

	let offset = 12;
	let json: unknown;
	let bin: Uint8Array | null = null;
	let index = 0;
	while (offset < bytes.byteLength) {
		if (offset + 8 > bytes.byteLength) throw new GlbError('truncated', 'Chunk header runs past the end of the file.');
		const length = view.getUint32(offset, true);
		const type = view.getUint32(offset + 4, true);
		const start = offset + 8;
		if (length % 4 !== 0) throw new GlbError('chunk-alignment', `Chunk ${index} length ${length} is not 4-byte aligned.`);
		if (start + length > bytes.byteLength) throw new GlbError('truncated', `Chunk ${index} runs past the end of the file.`);
		if (index === 0) {
			if (type !== CHUNK_JSON) throw new GlbError('chunk-order', 'The first chunk must be JSON.');
			try { json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(start, start + length))); }
			catch { throw new GlbError('json-parse', 'JSON chunk is not valid UTF-8 JSON.'); }
		} else if (type === CHUNK_BIN) {
			if (bin) throw new GlbError('chunk-order', 'More than one BIN chunk.');
			bin = bytes.subarray(start, start + length);
		} else if (index === 1) throw new GlbError('chunk-order', 'The second chunk must be BIN when present.');
		offset = start + length;
		index += 1;
	}
	if (index === 0) throw new GlbError('truncated', 'No JSON chunk.');
	if (!isRecord(json)) throw new GlbError('json-schema', 'glTF JSON root must be an object.');
	const asset = isRecord(json.asset) ? json.asset : null;
	if (!asset || asset.version !== '2.0') throw new GlbError('json-schema', 'asset.version must be "2.0".');

	const buffers = list(json.buffers);
	const bufferViews = list(json.bufferViews);
	if (buffers.some((buffer) => !isRecord(buffer) || typeof buffer.byteLength !== 'number')) throw new GlbError('json-schema', 'Every buffer needs a byteLength.');
	for (const [i, buffer] of buffers.entries()) {
		const record = buffer as Json;
		if (record.uri !== undefined) throw new GlbError('external-resource', `Buffer ${i} uses an external or data URI; a self-contained GLB is required.`);
		if (i === 0) {
			if (!bin) throw new GlbError('missing-bin', 'Buffer 0 requires a BIN chunk.');
			if ((record.byteLength as number) > bin.byteLength || (record.byteLength as number) < bin.byteLength - 3) {
				throw new GlbError('buffer-size', `Buffer 0 byteLength ${String(record.byteLength)} is inconsistent with the BIN chunk (${bin.byteLength}).`);
			}
		}
	}
	for (const [i, view_] of bufferViews.entries()) {
		if (!isRecord(view_) || !Number.isInteger(view_.buffer) || !Number.isInteger(view_.byteLength) || (view_.byteOffset !== undefined && !Number.isInteger(view_.byteOffset))) {
			throw new GlbError('json-schema', `bufferView ${i} is malformed.`);
		}
		const buffer = buffers[view_.buffer as number];
		const end = ((view_.byteOffset as number | undefined) ?? 0) + (view_.byteLength as number);
		if (!isRecord(buffer) || end > (buffer.byteLength as number) || (view_.byteOffset as number | undefined ?? 0) < 0) {
			throw new GlbError('buffer-range', `bufferView ${i} reads outside its buffer.`);
		}
	}

	const extensionsUsed = strings(json.extensionsUsed, 'extensionsUsed');
	const extensionsRequired = strings(json.extensionsRequired, 'extensionsRequired');
	for (const name of extensionsRequired) if (!extensionsUsed.includes(name)) throw new GlbError('extension-declaration', `${name} is required but not listed in extensionsUsed.`);

	const images = list(json.images);
	const imageSha256 = images.map((image, i) => {
		if (!isRecord(image) || !Number.isInteger(image.bufferView)) throw new GlbError('external-resource', `Image ${i} must be embedded through a bufferView.`);
		const source = bufferViews[image.bufferView as number];
		if (!isRecord(source)) throw new GlbError('buffer-range', `Image ${i} references a missing bufferView.`);
		const begin = (source.byteOffset as number | undefined) ?? 0;
		if (!bin || begin + (source.byteLength as number) > bin.byteLength) throw new GlbError('buffer-range', `Image ${i} reads outside the BIN chunk.`);
		return sha256Hex(bin.subarray(begin, begin + (source.byteLength as number)));
	});

	const meshes = list(json.meshes);
	const summary: GlbSummary = {
		bytes: bytes.byteLength, sha256: sha256Hex(bytes), version: 2,
		generator: typeof asset.generator === 'string' ? asset.generator : null,
		extensionsUsed, extensionsRequired,
		counts: {
			scenes: list(json.scenes).length, nodes: list(json.nodes).length, meshes: meshes.length,
			primitives: meshes.reduce<number>((sum, mesh) => sum + (isRecord(mesh) ? list(mesh.primitives).length : 0), 0),
			accessors: list(json.accessors).length, bufferViews: bufferViews.length, materials: list(json.materials).length,
			textures: list(json.textures).length, images: images.length
		},
		imageSha256,
		nodeNames: list(json.nodes).map((node) => isRecord(node) && typeof node.name === 'string' ? node.name : ''),
		binChunkBytes: bin?.byteLength ?? 0,
		compression: {
			meshopt: extensionsUsed.includes(MESHOPT_EXTENSION), draco: extensionsUsed.includes(DRACO_EXTENSION), quantization: extensionsUsed.includes(QUANTIZATION_EXTENSION)
		}
	};
	return { summary, json, bin };
}

export function isSha256(value: unknown): value is string {
	return typeof value === 'string' && SHA256_PATTERN.test(value);
}
