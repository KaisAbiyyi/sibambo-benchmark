import { Document, NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';
import { deflate } from 'pako';

export const DIMENSIONS = [[443, 443], [1, 3], [4, 24], [4, 64]] as const;

export async function writeSyntheticStandard(path: string) {
	const document = new Document();
	const buffer = document.createBuffer();
	const scene = document.createScene('C3 tex4 fixture');
	const uv = document.createAccessor().setType('VEC2').setArray(new Float32Array([0, 0, 1, 0, 0, 1])).setBuffer(buffer);
	const normal = document.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1])).setBuffer(buffer);
	const indices = document.createAccessor().setType('SCALAR').setArray(new Uint16Array([0, 1, 2])).setBuffer(buffer);
	for (const [index, [width, height]] of DIMENSIONS.entries()) {
		const offset = index * 2;
		const png = await sharp({ create: { width, height, channels: 3, background: [index * 45, 70, 180] } }).png().toBuffer();
		const texture = document.createTexture(`${width}x${height}`).setImage(new Uint8Array(png)).setMimeType('image/png');
		const material = document.createMaterial(`material-${index}`).setBaseColorTexture(texture);
		const position = document.createAccessor().setType('VEC3').setArray(new Float32Array([offset, 0, 0, offset + 1, 0, 0, offset, 1, 0])).setBuffer(buffer);
		const primitive = document.createPrimitive().setAttribute('POSITION', position).setAttribute('NORMAL', normal)
			.setAttribute('TEXCOORD_0', uv).setIndices(indices).setMaterial(material);
		scene.addChild(document.createNode(`triangle-${index}`).setMesh(document.createMesh().addPrimitive(primitive)));
	}
	await new NodeIO().write(path, document);
}

// Structural stand-ins for negative tests. The converter smoke supplies and decodes actual Basis bytes.
export function ktx2Header() {
	const bytes = new Uint8Array(128);
	bytes.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
	const view = new DataView(bytes.buffer);
	view.setUint32(20, 16, true);
	view.setUint32(24, 16, true);
	view.setUint32(40, 1, true);
	view.setUint32(48, 104, true);
	view.setUint32(52, 4, true);
	view.setBigUint64(80, 108n, true);
	view.setBigUint64(88, 20n, true);
	return bytes;
}

export function xktWithTextures(embedded: Uint8Array[], defect?: 'four-elements' | 'truncated-positions') {
	const offsets = new Uint8Array(embedded.length * 4);
	const data = new Uint8Array(embedded.reduce((sum, block) => sum + block.length, 0));
	const index = new DataView(offsets.buffer);
	let begin = 0;
	for (const [i, block] of embedded.entries()) {
		index.setUint32(i * 4, begin, true);
		data.set(block, begin);
		begin += block.length;
	}
	const encode = new TextEncoder();
	const raw = [
		encode.encode('{}'), data, offsets, new Uint8Array(embedded.length * 18),
		new Uint8Array(18), new Uint8Array(), new Uint8Array(), new Uint8Array(),
		new Uint8Array(12), new Uint8Array(), new Uint8Array(), new Uint8Array(),
		new Uint8Array(64), new Uint8Array([1]), encode.encode('[]'), new Uint8Array(4),
		new Uint8Array(4), new Uint8Array(4), new Uint8Array(4), new Uint8Array(4), new Uint8Array(4),
		new Uint8Array(4), new Uint8Array(4), new Uint8Array(4), new Uint8Array(6),
		encode.encode('["entity"]'), new Uint8Array(4), new Uint8Array(48), new Uint8Array(4)
	];
	const elements = (defect === 'four-elements' ? raw.slice(0, 4) : raw).map((stream) => deflate(stream));
	if (defect === 'truncated-positions') elements[4] = elements[4].subarray(0, -1);
	const tableLength = (2 + elements.length) * 4;
	const bytes = new Uint8Array(tableLength + elements.reduce((sum, element) => sum + element.length, 0));
	const header = new DataView(bytes.buffer);
	header.setUint32(0, 0x8000000c, true);
	header.setUint32(4, elements.length, true);
	let cursor = tableLength;
	for (const [i, element] of elements.entries()) {
		header.setUint32(8 + i * 4, element.length, true);
		bytes.set(element, cursor);
		cursor += element.length;
	}
	return bytes;
}

export function xktElementOffset(bytes: Uint8Array, index: number) {
	const table = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let offset = (2 + table.getUint32(4, true)) * 4;
	for (let element = 0; element < index; element += 1) offset += table.getUint32((2 + element) * 4, true);
	return offset;
}
