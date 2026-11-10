import { Document, NodeIO, type Node } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import { MeshoptDecoder } from 'meshoptimizer';
import { sha256Hex } from './hash';

/**
 * Decoded-geometry measurement. Everything is compared in world space after decoding, and vertex sets are compared
 * without assuming order, because reorder (Meshopt) and edgebreaker (Draco) both change vertex and triangle order.
 */
export type GeometrySummary = {
	vertices: number;
	triangles: number;
	nonTrianglePrimitives: number;
	bbox: { min: [number, number, number]; max: [number, number, number] } | null;
	positions: Float64Array;
	normals: Float64Array | null;
	uvs: Float64Array | null;
	nodeNames: string[];
	nodeExtras: string[];
	materialNames: string[];
	imageSha256: string[];
	localTransforms: string[];
};

let ioPromise: Promise<NodeIO> | null = null;
export function decodingIo(): Promise<NodeIO> {
	ioPromise ??= (async () => {
		await MeshoptDecoder.ready;
		return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
			'meshopt.decoder': MeshoptDecoder,
			'draco3d.decoder': await draco3d.createDecoderModule()
		});
	})();
	return ioPromise;
}

export async function readDocument(bytes: Uint8Array): Promise<Document> {
	return (await decodingIo()).readBinary(bytes);
}

type Matrix = ArrayLike<number>;

function transformPoint(m: Matrix, x: number, y: number, z: number): [number, number, number] {
	return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
}

/** Inverse-transpose of the upper 3x3, applied to a direction, then normalized. */
function normalMatrix(m: Matrix): number[] {
	const [a, b, c, d, e, f, g, h, i] = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]];
	const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g) || 1;
	const inv = [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det, (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det, (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det];
	return [inv[0], inv[3], inv[6], inv[1], inv[4], inv[7], inv[2], inv[5], inv[8]]; // transpose
}

export function summarizeDocument(document: Document): GeometrySummary {
	const positions: number[] = [];
	const normals: number[] = [];
	const uvs: number[] = [];
	let triangles = 0;
	let nonTriangle = 0;
	let hasNormals = true;
	let hasUvs = true;
	const nodeNames: string[] = [];
	const nodeExtras: string[] = [];
	const localTransforms: string[] = [];
	const visit = (node: Node) => {
		nodeNames.push(node.getName());
		nodeExtras.push(JSON.stringify(node.getExtras()));
		localTransforms.push(JSON.stringify([node.getTranslation(), node.getRotation(), node.getScale()]));
		const mesh = node.getMesh();
		if (mesh) {
			const world = node.getWorldMatrix();
			const nm = normalMatrix(world);
			for (const primitive of mesh.listPrimitives()) {
				const position = primitive.getAttribute('POSITION');
				if (!position) continue;
				if (primitive.getMode() !== 4) { nonTriangle += 1; continue; }
				const indices = primitive.getIndices();
				triangles += (indices ? indices.getCount() : position.getCount()) / 3;
				const normal = primitive.getAttribute('NORMAL');
				const uv = primitive.getAttribute('TEXCOORD_0');
				hasNormals &&= Boolean(normal);
				hasUvs &&= Boolean(uv);
				const target: number[] = [0, 0, 0];
				for (let index = 0; index < position.getCount(); index += 1) {
					position.getElement(index, target);
					positions.push(...transformPoint(world, target[0], target[1], target[2]));
					if (normal) {
						normal.getElement(index, target);
						const n = [nm[0] * target[0] + nm[1] * target[1] + nm[2] * target[2], nm[3] * target[0] + nm[4] * target[1] + nm[5] * target[2], nm[6] * target[0] + nm[7] * target[1] + nm[8] * target[2]];
						const length = Math.hypot(n[0], n[1], n[2]) || 1;
						normals.push(n[0] / length, n[1] / length, n[2] / length);
					}
					if (uv) { const t2: number[] = [0, 0]; uv.getElement(index, t2); uvs.push(t2[0], t2[1]); }
				}
			}
		}
		for (const child of node.listChildren()) visit(child);
	};
	for (const scene of document.getRoot().listScenes()) for (const node of scene.listChildren()) visit(node);

	const flat = Float64Array.from(positions);
	let bbox: GeometrySummary['bbox'] = null;
	if (flat.length) {
		const min: [number, number, number] = [Infinity, Infinity, Infinity];
		const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
		for (let i = 0; i < flat.length; i += 3) for (let k = 0; k < 3; k += 1) { min[k] = Math.min(min[k], flat[i + k]); max[k] = Math.max(max[k], flat[i + k]); }
		bbox = { min, max };
	}
	return {
		vertices: flat.length / 3, triangles, nonTrianglePrimitives: nonTriangle, bbox, positions: flat,
		normals: hasNormals && normals.length ? Float64Array.from(normals) : null, uvs: hasUvs && uvs.length ? Float64Array.from(uvs) : null,
		nodeNames, nodeExtras, localTransforms,
		materialNames: document.getRoot().listMaterials().map((material) => material.getName()),
		imageSha256: document.getRoot().listTextures().map((texture) => sha256Hex(texture.getImage() ?? new Uint8Array()))
	};
}

export async function summarizeGeometry(bytes: Uint8Array): Promise<GeometrySummary> {
	return summarizeDocument(await readDocument(bytes));
}

/** Uniform grid over the reference points for nearest-neighbour and radius queries. */
export class PointGrid {
	private readonly cells = new Map<number, number[]>();
	readonly cell: number;
	constructor(private readonly points: Float64Array, extent: number) {
		const count = Math.max(1, points.length / 3);
		this.cell = Math.max(extent / Math.max(1, Math.cbrt(count)), extent * 1e-6, 1e-12);
		for (let i = 0; i < points.length; i += 3) {
			const key = this.key(Math.floor(points[i] / this.cell), Math.floor(points[i + 1] / this.cell), Math.floor(points[i + 2] / this.cell));
			const bucket = this.cells.get(key);
			if (bucket) bucket.push(i / 3); else this.cells.set(key, [i / 3]);
		}
	}
	private key(x: number, y: number, z: number) { return ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) | 0; }
	private distance(index: number, x: number, y: number, z: number) {
		const p = this.points;
		return Math.hypot(p[index * 3] - x, p[index * 3 + 1] - y, p[index * 3 + 2] - z);
	}
	nearest(x: number, y: number, z: number, maxRing = 4096): { index: number; distance: number } {
		const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell), cz = Math.floor(z / this.cell);
		let best = { index: -1, distance: Infinity };
		for (let ring = 0; ring <= maxRing; ring += 1) {
			for (let dx = -ring; dx <= ring; dx += 1) for (let dy = -ring; dy <= ring; dy += 1) for (let dz = -ring; dz <= ring; dz += 1) {
				if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== ring) continue;
				for (const index of this.cells.get(this.key(cx + dx, cy + dy, cz + dz)) ?? []) {
					const distance = this.distance(index, x, y, z);
					if (distance < best.distance) best = { index, distance };
				}
			}
			if (best.index >= 0 && ring * this.cell >= best.distance) break;
		}
		return best;
	}
	within(x: number, y: number, z: number, radius: number): number[] {
		const reach = Math.ceil(radius / this.cell);
		const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell), cz = Math.floor(z / this.cell);
		const found: number[] = [];
		for (let dx = -reach; dx <= reach; dx += 1) for (let dy = -reach; dy <= reach; dy += 1) for (let dz = -reach; dz <= reach; dz += 1) {
			for (const index of this.cells.get(this.key(cx + dx, cy + dy, cz + dz)) ?? []) if (this.distance(index, x, y, z) <= radius) found.push(index);
		}
		return found;
	}
}

export type GeometryComparison = {
	reference: { vertices: number; triangles: number };
	candidate: { vertices: number; triangles: number };
	vertexCountEqual: boolean;
	triangleCountEqual: boolean;
	bboxDiagonal: number | null;
	bboxMaxDelta: number | null;
	/** Two-sided vertex-set deviation in world units (max over both directions). */
	positionDeviationMax: number | null;
	positionDeviationRelative: number | null;
	uvDeviationMax: number | null;
	normalDeviationDegreesMax: number | null;
	materialNamesEqual: boolean;
	nodeNamesEqual: boolean;
	nodeExtrasEqual: boolean;
	localTransformsEqual: boolean;
	texturesByteIdentical: boolean;
	/** PASS only if the decoded vertex set and triangle count are identical; anything quantized is FAIL by measurement, never assumed. */
	exactGeometry: 'PASS' | 'FAIL';
};

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value, index) => value === b[index]);

export function compareGeometry(reference: GeometrySummary, candidate: GeometrySummary): GeometryComparison {
	let diagonal: number | null = null;
	let bboxMaxDelta: number | null = null;
	if (reference.bbox && candidate.bbox) {
		diagonal = Math.hypot(...reference.bbox.max.map((value, k) => value - reference.bbox!.min[k]));
		bboxMaxDelta = Math.max(...reference.bbox.min.map((value, k) => Math.abs(value - candidate.bbox!.min[k])), ...reference.bbox.max.map((value, k) => Math.abs(value - candidate.bbox!.max[k])));
	}
	let deviation: number | null = null;
	let uvDeviation: number | null = null;
	let normalDeviation: number | null = null;
	if (reference.vertices && candidate.vertices && diagonal !== null) {
		const extent = Math.max(diagonal, 1e-9);
		const referenceGrid = new PointGrid(reference.positions, extent);
		const candidateGrid = new PointGrid(candidate.positions, extent);
		let max = 0;
		for (let i = 0; i < candidate.positions.length; i += 3) max = Math.max(max, referenceGrid.nearest(candidate.positions[i], candidate.positions[i + 1], candidate.positions[i + 2]).distance);
		for (let i = 0; i < reference.positions.length; i += 3) max = Math.max(max, candidateGrid.nearest(reference.positions[i], reference.positions[i + 1], reference.positions[i + 2]).distance);
		deviation = max;
		const radius = max * 2 + extent * 1e-9;
		if (reference.uvs && candidate.uvs) {
			let worst = 0;
			for (let v = 0; v < candidate.vertices; v += 1) {
				const options = referenceGrid.within(candidate.positions[v * 3], candidate.positions[v * 3 + 1], candidate.positions[v * 3 + 2], radius);
				let best = Infinity;
				for (const r of options) best = Math.min(best, Math.hypot(reference.uvs[r * 2] - candidate.uvs[v * 2], reference.uvs[r * 2 + 1] - candidate.uvs[v * 2 + 1]));
				worst = Math.max(worst, Number.isFinite(best) ? best : Infinity);
			}
			uvDeviation = worst;
		}
		if (reference.normals && candidate.normals) {
			let worst = 0;
			for (let v = 0; v < candidate.vertices; v += 1) {
				const options = referenceGrid.within(candidate.positions[v * 3], candidate.positions[v * 3 + 1], candidate.positions[v * 3 + 2], radius);
				let best = Infinity;
				for (const r of options) {
					const dot = reference.normals[r * 3] * candidate.normals[v * 3] + reference.normals[r * 3 + 1] * candidate.normals[v * 3 + 1] + reference.normals[r * 3 + 2] * candidate.normals[v * 3 + 2];
					best = Math.min(best, Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI);
				}
				worst = Math.max(worst, best);
			}
			normalDeviation = worst;
		}
	}
	const vertexCountEqual = reference.vertices === candidate.vertices;
	const triangleCountEqual = reference.triangles === candidate.triangles;
	return {
		reference: { vertices: reference.vertices, triangles: reference.triangles }, candidate: { vertices: candidate.vertices, triangles: candidate.triangles },
		vertexCountEqual, triangleCountEqual, bboxDiagonal: diagonal, bboxMaxDelta,
		positionDeviationMax: deviation, positionDeviationRelative: deviation !== null && diagonal ? deviation / diagonal : null,
		uvDeviationMax: uvDeviation, normalDeviationDegreesMax: normalDeviation,
		materialNamesEqual: sameList(reference.materialNames, candidate.materialNames), nodeNamesEqual: sameList(reference.nodeNames, candidate.nodeNames),
		nodeExtrasEqual: sameList(reference.nodeExtras, candidate.nodeExtras), localTransformsEqual: sameList(reference.localTransforms, candidate.localTransforms),
		texturesByteIdentical: sameList(reference.imageSha256, candidate.imageSha256),
		exactGeometry: deviation === 0 && vertexCountEqual && triangleCountEqual ? 'PASS' : 'FAIL'
	};
}
