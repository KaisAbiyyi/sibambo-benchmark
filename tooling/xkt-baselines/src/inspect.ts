import { Inflate } from 'pako';

const KTX2 = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

// Compressed table order written by xeokit-convert 1.3.2 and read by SDK 2.6.114 ParserV12.
const STREAMS = [
	['metadata', 1], ['texture bytes', 1], ['texture offsets', 4], ['texture attributes', 18],
	['positions', 6], ['normals', 1], ['colors', 1], ['UVs', 4], ['indices', 4], ['edge indices', 4],
	['texture set indices', 20], ['mesh matrices', 4], ['reused geometry decode matrix', 4], ['geometry primitive types', 1],
	['geometry axis labels', 1], ['geometry position offsets', 4], ['geometry normal offsets', 4], ['geometry color offsets', 4],
	['geometry UV offsets', 4], ['geometry index offsets', 4], ['geometry edge index offsets', 4],
	['mesh geometry references', 4], ['mesh matrix offsets', 4], ['mesh texture set references', 4],
	['mesh material attributes', 6], ['entity IDs', 1], ['entity mesh offsets', 4], ['tile AABBs', 48], ['tile entity offsets', 4]
] as const;
type StreamName = (typeof STREAMS)[number][0];
const retained = new Set<StreamName>(['metadata', 'texture bytes', 'texture offsets', 'geometry axis labels', 'entity IDs']);

export type Inspection = {
	version: 12;
	compressed: true;
	elements: number;
	textures: number;
	validTextures: number;
	invalidTextures: number;
	invalid: Array<{ index: number; reason: string }>;
};

function inflateElement(bytes: Uint8Array, name: StreamName, retain: boolean) {
	try {
		const inflator = new Inflate();
		let length = 0;
		let completed = false;
		const onEnd = inflator.onEnd.bind(inflator);
		inflator.onEnd = (status) => {
			completed = status === 0;
			onEnd(status);
		};
		if (!retain) {
			// Count geometry bytes as they inflate, without retaining the decompressed geometry.
			inflator.onData = (chunk) => {
				if (!(chunk instanceof Uint8Array)) throw new Error('Unexpected decompressed type.');
				length += chunk.length;
			};
		}
		if (!inflator.push(bytes, true) || !completed || inflator.err) {
			throw new Error(inflator.msg || 'Incomplete compressed stream.');
		}
		const output = retain ? inflator.result : null;
		if (retain && !(output instanceof Uint8Array)) throw new Error('Missing decompressed bytes.');
		return { length: output instanceof Uint8Array ? output.length : length, output };
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		throw new Error(`Could not inflate XKT ${name}: ${detail}`);
	}
}

function parseJson(bytes: Uint8Array, name: StreamName): unknown {
	try {
		return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
	} catch (error) {
		throw new Error(`Invalid XKT ${name} JSON: ${(error as Error).message}`);
	}
}

function textureProblem(bytes: Uint8Array): string | null {
	if (bytes.length < 80 || !KTX2.every((byte, index) => bytes[index] === byte)) return 'Missing KTX2 identifier or header.';
	const data = view(bytes);
	const width = data.getUint32(20, true);
	const height = data.getUint32(24, true);
	const levels = data.getUint32(40, true);
	if (width === 0 || height === 0 || levels === 0) return 'Width, height and level count must be non-zero.';
	const endOfIndex = 80 + levels * 24;
	if (endOfIndex > bytes.length) return 'Truncated KTX2 level index.';
	const dfdOffset = data.getUint32(48, true);
	const dfdLength = data.getUint32(52, true);
	if (dfdLength < 4 || dfdOffset < endOfIndex || dfdOffset + dfdLength > bytes.length) return 'Invalid KTX2 data format descriptor range.';
	for (let level = 0; level < levels; level += 1) {
		const index = 80 + level * 24;
		const offset = data.getBigUint64(index, true);
		const length = data.getBigUint64(index + 8, true);
		if (offset < BigInt(endOfIndex) || length === 0n || offset + length > BigInt(bytes.length)) return 'Invalid KTX2 level payload range.';
	}
	return null;
}

/** Checks all v12 streams, structural tables and each embedded KTX2 header and level range. */
export function inspectXkt(bytes: Uint8Array): Inspection {
	const data = view(bytes);
	if (bytes.length < 8 || data.getUint32(0, true) !== 0x8000000c) throw new Error('Expected compressed XKT v12.');
	const elements = data.getUint32(4, true);
	let start = (2 + elements) * 4;
	if (elements !== STREAMS.length) throw new Error(`Expected ${STREAMS.length} XKT v12 elements, received ${elements}.`);
	if (start > bytes.length) throw new Error('Truncated XKT element table.');
	const streams: Array<[StreamName, number, Uint8Array]> = [];
	for (let index = 0; index < elements; index += 1) {
		const [name, stride] = STREAMS[index];
		const size = data.getUint32((index + 2) * 4, true);
		if (!size) throw new Error(`Missing compressed XKT stream: ${name}.`);
		const end = start + size;
		if (end > bytes.length) throw new Error(`XKT element ${index} exceeds file size.`);
		streams.push([name, stride, bytes.subarray(start, end)]);
		start = end;
	}
	if (start !== bytes.length) throw new Error('XKT element sizes do not match the file length.');
	const lengths = new Map<StreamName, number>();
	const kept = new Map<StreamName, Uint8Array>();
	for (const [name, stride, compressed] of streams) {
		const { length, output } = inflateElement(compressed, name, retained.has(name));
		if (length % stride !== 0) throw new Error(`Misaligned XKT ${name}.`);
		lengths.set(name, length);
		if (output instanceof Uint8Array) kept.set(name, output);
	}
	const length = (name: StreamName) => lengths.get(name)!;
	parseJson(kept.get('metadata')!, 'metadata');
	const labels = parseJson(kept.get('geometry axis labels')!, 'geometry axis labels');
	const entityIds = parseJson(kept.get('entity IDs')!, 'entity IDs');
	const geometryCount = length('geometry primitive types');
	const meshCount = length('mesh geometry references') / 4;
	const entityCount = length('entity mesh offsets') / 4;
	const tileCount = length('tile entity offsets') / 4;
	if (!length('positions') || !geometryCount || !meshCount || !entityCount || !tileCount) {
		throw new Error('XKT is missing drawable geometry, mesh, entity or tile records.');
	}
	if (!Array.isArray(labels) || STREAMS.slice(15, 21).some(([name]) => length(name) !== geometryCount * 4) ||
		length('mesh matrix offsets') !== meshCount * 4 || length('mesh texture set references') !== meshCount * 4 ||
		length('mesh material attributes') !== meshCount * 6 || !Array.isArray(entityIds) || entityIds.length !== entityCount ||
		length('tile AABBs') !== tileCount * 48) {
		throw new Error('XKT geometry, mesh, entity or tile table lengths disagree.');
	}
	const textures = kept.get('texture bytes')!;
	const parts = kept.get('texture offsets')!;
	const offsets = view(parts);
	const count = parts.length / 4;
	if (length('texture attributes') !== count * 18) throw new Error('XKT texture attributes and offsets disagree.');
	if (!count && textures.length) throw new Error('XKT has unindexed texture bytes.');
	const invalid: Inspection['invalid'] = [];
	for (let index = 0; index < count; index += 1) {
		const begin = offsets.getUint32(index * 4, true);
		const end = index + 1 === count ? textures.length : offsets.getUint32((index + 1) * 4, true);
		if ((!index && begin !== 0) || end < begin || end > textures.length) {
			throw new Error(`Invalid XKT texture range at index ${index}.`);
		}
		const reason = textureProblem(textures.subarray(begin, end));
		if (reason) invalid.push({ index, reason });
	}
	return { version: 12, compressed: true, elements, textures: count, validTextures: count - invalid.length, invalidTextures: invalid.length, invalid };
}
