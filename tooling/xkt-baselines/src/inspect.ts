import { inflate } from 'pako';

const KTX2 = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export type Inspection = {
	version: 12;
	compressed: true;
	elements: number;
	textures: number;
	validTextures: number;
	invalidTextures: number;
	invalid: Array<{ index: number; reason: string }>;
};

function inflateElement(bytes: Uint8Array, name: string): Uint8Array {
	try {
		const result = inflate(bytes);
		if (!(result instanceof Uint8Array)) throw new Error('Incomplete compressed stream.');
		return result;
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		throw new Error(`Could not inflate XKT ${name}: ${detail}`);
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

/** Checks the compressed XKT v12 texture table and each embedded KTX2 header and level range. */
export function inspectXkt(bytes: Uint8Array): Inspection {
	const data = view(bytes);
	if (bytes.length < 8 || data.getUint32(0, true) !== 0x8000000c) throw new Error('Expected compressed XKT v12.');
	const elements = data.getUint32(4, true);
	let start = (2 + elements) * 4;
	if (elements < 4 || start > bytes.length) throw new Error('Invalid XKT element table.');
	const textureElements: Uint8Array[] = [];
	for (let index = 0; index < elements; index += 1) {
		const end = start + data.getUint32((index + 2) * 4, true);
		if (end > bytes.length) throw new Error(`XKT element ${index} exceeds file size.`);
		if (index === 1 || index === 2) textureElements.push(bytes.subarray(start, end));
		start = end;
	}
	if (start !== bytes.length) throw new Error('XKT element sizes do not match the file length.');
	const textures = inflateElement(textureElements[0], 'texture bytes');
	const parts = inflateElement(textureElements[1], 'texture offsets');
	if (parts.length % 4 !== 0) throw new Error('Misaligned XKT texture offsets.');
	const offsets = view(parts);
	const count = parts.length / 4;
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
