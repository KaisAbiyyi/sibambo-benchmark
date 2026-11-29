import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { ImageUtils, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';
import { parseGlb } from '../../glb-baselines/src/glb';
import { sha256Hex } from '../../glb-baselines/src/hash';
import { pinnedPackage, XKT_RECIPE } from './toolchain';

export type FileIdentity = { path: string; sha256: string; bytes: number };
export const identify = (path: string, bytes: Uint8Array): FileIdentity =>
	({ path: resolve(path), sha256: sha256Hex(bytes), bytes: bytes.length });
export const readBytes = (path: string) => new Uint8Array(readFileSync(path));

export type PrepareReport = {
	schema: 'sibambo-tex4-preparation-v1';
	recipeId: typeof XKT_RECIPE;
	standard: FileIdentity;
	prepared: FileIdentity;
	tools: { gltfTransform: string; extensions: string; sharp: string; libvips: string };
	textures: { changed: number; kept: number; total: number; report: Tex4Change[] };
};

type Tex4Change = { name: string; mime: string } & (
	{ from: string; to: string } | { size: null; action: 'unknown-size-kept' }
);

export async function prepareGlb(input: string, outDir: string): Promise<PrepareReport> {
	const tools = {
		gltfTransform: pinnedPackage('@gltf-transform/core').version,
		extensions: pinnedPackage('@gltf-transform/extensions').version,
		sharp: pinnedPackage('sharp').version,
		libvips: sharp.versions.vips
	};
	if (!/\.glb$/i.test(input)) throw new Error('Preparation requires a Standard GLB.');
	const stem = basename(input).replace(/\.glb$/i, '');
	const preparedPath = resolve(outDir, `${stem}.tex4.glb`);
	const reportPath = join(outDir, `${stem}.tex4.report.json`);
	if (resolve(input) === preparedPath || existsSync(preparedPath) || existsSync(reportPath)) {
		throw new Error('Use a fresh preparation destination.');
	}
	const bytes = readBytes(input);
	const { compression, counts } = parseGlb(bytes);
	if (compression.meshopt || compression.draco || compression.quantization) throw new Error('Preparation requires the uncompressed Standard GLB.');
	if (!counts.primitives) throw new Error('Standard GLB has no mesh primitives.');
	const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
	const document = await io.readBinary(bytes);
	let changed = 0;
	let kept = 0;
	const report: Tex4Change[] = [];
	for (const texture of document.getRoot().listTextures()) {
		const image = texture.getImage();
		if (!image) continue;
		const mime = texture.getMimeType();
		const size = ImageUtils.getSize(image, mime);
		const name = texture.getName();
		if (!size) {
			report.push({ name, mime, size: null, action: 'unknown-size-kept' });
			kept += 1;
			continue;
		}
		const [width, height] = size;
		const tiny = width * height < 256;
		if (!tiny && width % 4 === 0 && height % 4 === 0) {
			kept += 1;
			continue;
		}
		const aligned = (dimension: number) => Math.ceil(Math.max(dimension, tiny ? 16 : 0) / 4) * 4;
		const [w, h] = [aligned(width), aligned(height)];
		const png = await sharp(Buffer.from(image)).resize(w, h, { fit: 'fill', kernel: 'lanczos3' }).png({ compressionLevel: 9 }).toBuffer();
		texture.setImage(new Uint8Array(png)).setMimeType('image/png');
		if (texture.getURI()) texture.setURI(texture.getURI().replace(/\.(jpe?g|png)$/i, '') + '.png');
		report.push({ name, mime, from: `${width}x${height}`, to: `${w}x${h}` });
		changed += 1;
	}
	const prepared = await io.writeBinary(document);
	const evidence: PrepareReport = {
		schema: 'sibambo-tex4-preparation-v1', recipeId: XKT_RECIPE,
		standard: identify(input, bytes), prepared: identify(preparedPath, prepared),
		tools, textures: { changed, kept, total: changed + kept, report }
	};
	mkdirSync(outDir, { recursive: true });
	writeFileSync(preparedPath, prepared, { flag: 'wx' });
	writeFileSync(reportPath, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
	return evidence;
}
