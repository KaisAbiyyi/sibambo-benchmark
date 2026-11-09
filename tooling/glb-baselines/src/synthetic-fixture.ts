import { Document, NodeIO } from '@gltf-transform/core';

/** Synthetic, public, fully deterministic fixtures. No SketchUp, private model or customer data is involved. */

function crc32(bytes: Uint8Array) {
	let crc = 0xffffffff;
	for (const byte of bytes) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array) {
	const out = new Uint8Array(12 + data.byteLength);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.byteLength);
	out.set(new TextEncoder().encode(type), 4);
	out.set(data, 8);
	view.setUint32(8 + data.byteLength, crc32(out.subarray(4, 8 + data.byteLength)));
	return out;
}

function adler32(bytes: Uint8Array) {
	let a = 1, b = 0;
	for (const byte of bytes) { a = (a + byte) % 65521; b = (b + a) % 65521; }
	return ((b << 16) | a) >>> 0;
}

/** zlib stream made of stored (uncompressed) blocks, so the bytes never depend on the host zlib version. */
function zlibStored(raw: Uint8Array) {
	const blocks: Uint8Array[] = [Uint8Array.of(0x78, 0x01)];
	for (let offset = 0; offset < raw.byteLength || offset === 0; offset += 65535) {
		const part = raw.subarray(offset, offset + 65535);
		const last = offset + 65535 >= raw.byteLength;
		const header = new Uint8Array(5);
		header[0] = last ? 1 : 0;
		new DataView(header.buffer).setUint16(1, part.byteLength, true);
		new DataView(header.buffer).setUint16(3, ~part.byteLength & 0xffff, true);
		blocks.push(header, part);
		if (last) break;
	}
	const tail = new Uint8Array(4);
	new DataView(tail.buffer).setUint32(0, adler32(raw));
	blocks.push(tail);
	const out = new Uint8Array(blocks.reduce((sum, block) => sum + block.byteLength, 0));
	let at = 0;
	for (const block of blocks) { out.set(block, at); at += block.byteLength; }
	return out;
}

export function makePng(width = 4, height = 4): Uint8Array {
	const header = new Uint8Array(13);
	const view = new DataView(header.buffer);
	view.setUint32(0, width); view.setUint32(4, height); header.set([8, 6, 0, 0, 0], 8);
	const raw = new Uint8Array((width * 4 + 1) * height);
	for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) raw.set([(x * 60) & 255, (y * 60) & 255, 128, 255], y * (width * 4 + 1) + 1 + x * 4);
	const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header), pngChunk('IDAT', zlibStored(raw)), pngChunk('IEND', new Uint8Array())];
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
	let offset = 0;
	for (const part of parts) { out.set(part, offset); offset += part.byteLength; }
	return out;
}

export type FixtureOptions = { grid?: number; withTexture?: boolean; scaleMeters?: number };

/** A wavy NxN surface instanced by two named nodes, one textured material, UVs and unit normals. */
export function buildFixtureDocument({ grid = 12, withTexture = true, scaleMeters = 3 }: FixtureOptions = {}): Document {
	const document = new Document();
	const buffer = document.createBuffer();
	const positions: number[] = [];
	const normals: number[] = [];
	const uvs: number[] = [];
	// Only +, -, *, / and sqrt (all correctly rounded by IEEE 754), so the bytes are identical on every engine and platform.
	const height = (i: number, j: number) => (((i * 7 + j * 13) % 11) - 5) * 0.0123456 * scaleMeters + ((i * j) % 5) * 0.00137;
	for (let j = 0; j <= grid; j += 1) {
		for (let i = 0; i <= grid; i += 1) {
			positions.push((i / grid) * scaleMeters, (j / grid) * scaleMeters, height(i, j));
			const dx = height(i + 1, j) - height(i - 1, j);
			const dy = height(i, j + 1) - height(i, j - 1);
			const dz = 2 * scaleMeters / grid;
			const length = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
			normals.push(-dx / length, -dy / length, (2 * scaleMeters / grid) / length);
			uvs.push(i / grid, j / grid);
		}
	}
	const indices: number[] = [];
	for (let j = 0; j < grid; j += 1) {
		for (let i = 0; i < grid; i += 1) {
			const a = j * (grid + 1) + i;
			indices.push(a, a + 1, a + grid + 1, a + 1, a + grid + 2, a + grid + 1);
		}
	}
	const material = document.createMaterial('Brick').setBaseColorFactor([0.8, 0.4, 0.2, 1]).setRoughnessFactor(0.9).setMetallicFactor(0);
	if (withTexture) {
		const texture = document.createTexture('BrickTexture').setImage(makePng()).setMimeType('image/png');
		material.setBaseColorTexture(texture);
	}
	const primitive = document.createPrimitive()
		.setAttribute('POSITION', document.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buffer))
		.setAttribute('NORMAL', document.createAccessor().setType('VEC3').setArray(new Float32Array(normals)).setBuffer(buffer))
		.setAttribute('TEXCOORD_0', document.createAccessor().setType('VEC2').setArray(new Float32Array(uvs)).setBuffer(buffer))
		.setIndices(document.createAccessor().setType('SCALAR').setArray(new Uint16Array(indices)).setBuffer(buffer))
		.setMaterial(material);
	const mesh = document.createMesh('WavySurface').addPrimitive(primitive);
	const wall = document.createNode('Wall').setMesh(mesh).setExtras({ sketchupPersistentId: 101, layer: 'Walls' });
	const slab = document.createNode('Slab').setMesh(mesh).setTranslation([4, 0, 0.5]).setExtras({ sketchupPersistentId: 102, layer: 'Slabs' });
	const root = document.createNode('Model').addChild(wall).addChild(slab).setExtras({ source: 'synthetic-fixture' });
	document.createScene('Scene').addChild(root);
	document.getRoot().getAsset().generator = 'sibambo-synthetic-fixture';
	return document;
}

export async function buildFixtureGlb(options: FixtureOptions = {}): Promise<Uint8Array> {
	return new NodeIO().writeBinary(buildFixtureDocument(options));
}
