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

const KD_LEAF = 8;
const KD_PRUNE_SLACK = 1 + 1e-9;
const KD_NO_VISIT = () => false;

function kdSelect(perm: Uint32Array, p: Float64Array, lo: number, hi: number, k: number, d: number) {
	while (hi > lo) {
		const a = p[perm[lo] * 3 + d], b = p[perm[(lo + hi) >>> 1] * 3 + d], c = p[perm[hi] * 3 + d];
		const pivot = a < b ? (b < c ? b : a < c ? c : a) : (a < c ? a : b < c ? c : b);
		let lt = lo, i = lo, gt = hi;
		while (i <= gt) {
			const v = p[perm[i] * 3 + d];
			if (v < pivot) { const t = perm[lt]; perm[lt] = perm[i]; perm[i] = t; lt++; i++; }
			else if (v > pivot) { const t = perm[gt]; perm[gt] = perm[i]; perm[i] = t; gt--; }
			else i++;
		}
		if (k < lt) hi = lt - 1; else if (k > gt) lo = gt + 1; else return;
	}
}

export class KdTree {
	readonly perm: Uint32Array; readonly dim: Uint8Array; readonly n: number;
	private qx = 0; private qy = 0; private qz = 0; private best = Infinity; private bound = 0; private stop = false;
	private radius = 0; private visit: (index: number) => boolean = KD_NO_VISIT;
	constructor(readonly p: Float64Array) {
		const n = this.n = p.length / 3;
		const perm = this.perm = new Uint32Array(n); for (let i = 0; i < n; i++) perm[i] = i;
		this.dim = new Uint8Array(n);
		const stack: number[] = [0, n];
		while (stack.length) {
			const hi = stack.pop()!, lo = stack.pop()!;
			if (hi - lo <= KD_LEAF) continue;
			let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
			for (let i = lo; i < hi; i++) { const j = perm[i] * 3; const x = p[j], y = p[j + 1], z = p[j + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
			const sx = x1 - x0, sy = y1 - y0, sz = z1 - z0;
			const d = sx >= sy && sx >= sz ? 0 : sy >= sz ? 1 : 2;
			const mid = (lo + hi) >>> 1;
			kdSelect(perm, p, lo, hi - 1, mid, d);
			this.dim[mid] = d;
			stack.push(lo, mid, mid + 1, hi);
		}
	}
	/** Exact nearest distance when it exceeds `bound`; otherwise some distance <= bound (early exit). */
	nearestBounded(x: number, y: number, z: number, bound: number): number {
		this.qx = x; this.qy = y; this.qz = z; this.best = Infinity; this.bound = bound; this.stop = false;
		this.nn(0, this.n);
		return this.best;
	}
	private nn(lo: number, hi: number): void {
		const p = this.p, perm = this.perm;
		if (hi - lo <= KD_LEAF) {
			for (let i = lo; i < hi; i++) {
				const j = perm[i] * 3;
				const d = Math.hypot(p[j] - this.qx, p[j + 1] - this.qy, p[j + 2] - this.qz);
				if (d < this.best) { this.best = d; if (d <= this.bound) { this.stop = true; return; } }
			}
			return;
		}
		const mid = (lo + hi) >>> 1, j = perm[mid] * 3;
		const d = Math.hypot(p[j] - this.qx, p[j + 1] - this.qy, p[j + 2] - this.qz);
		if (d < this.best) { this.best = d; if (d <= this.bound) { this.stop = true; return; } }
		const k = this.dim[mid];
		const diff = (k === 0 ? this.qx : k === 1 ? this.qy : this.qz) - p[j + k];
		if (diff < 0) { this.nn(lo, mid); if (this.stop) return; if (-diff <= this.best * KD_PRUNE_SLACK) this.nn(mid + 1, hi); }
		else { this.nn(mid + 1, hi); if (this.stop) return; if (diff <= this.best * KD_PRUNE_SLACK) this.nn(lo, mid); }
	}
	/** Calls visit(index) for points with Math.hypot(point - q) <= radius until visit returns true. */
	forEachWithin(x: number, y: number, z: number, radius: number, visit: (index: number) => boolean): void {
		this.qx = x; this.qy = y; this.qz = z; this.radius = radius; this.visit = visit; this.stop = false;
		try {
			this.rw(0, this.n);
		} finally {
			this.visit = KD_NO_VISIT;
		}
	}
	private rw(lo: number, hi: number): void {
		const p = this.p, perm = this.perm;
		if (hi - lo <= KD_LEAF) {
			for (let i = lo; i < hi; i++) {
				const j = perm[i] * 3;
				if (Math.hypot(p[j] - this.qx, p[j + 1] - this.qy, p[j + 2] - this.qz) <= this.radius && this.visit(perm[i])) { this.stop = true; return; }
			}
			return;
		}
		const mid = (lo + hi) >>> 1, j = perm[mid] * 3;
		if (Math.hypot(p[j] - this.qx, p[j + 1] - this.qy, p[j + 2] - this.qz) <= this.radius && this.visit(perm[mid])) { this.stop = true; return; }
		const k = this.dim[mid];
		const diff = (k === 0 ? this.qx : k === 1 ? this.qy : this.qz) - p[j + k];
		const reach = this.radius * KD_PRUNE_SLACK;
		if (diff < 0) { this.rw(lo, mid); if (this.stop) return; if (-diff <= reach) this.rw(mid + 1, hi); }
		else { this.rw(mid + 1, hi); if (this.stop) return; if (diff <= reach) this.rw(lo, mid); }
	}
}

const kdCache = new WeakMap<Float64Array, KdTree>();
function treeFor(points: Float64Array): KdTree { let tree = kdCache.get(points); if (!tree) { tree = new KdTree(points); kdCache.set(points, tree); } return tree; }
function allFinite(values: Float64Array | null): boolean { if (!values) return true; for (let i = 0; i < values.length; i += 1) if (!Number.isFinite(values[i])) return false; return true; }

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
		if (!allFinite(reference.positions) || !allFinite(candidate.positions)) throw new Error('Decoded world-space positions are non-finite.');
		const extent = Math.max(diagonal, 1e-9);
		const rp = reference.positions, cp = candidate.positions;
		const referenceTree = treeFor(rp);
		const candidateTree = treeFor(cp);
		let max = 0;
		for (let i = 0; i < cp.length; i += 3) { const d = referenceTree.nearestBounded(cp[i], cp[i + 1], cp[i + 2], max); if (d > max) max = d; }
		for (let i = 0; i < rp.length; i += 3) { const d = candidateTree.nearestBounded(rp[i], rp[i + 1], rp[i + 2], max); if (d > max) max = d; }
		deviation = max;
		const radius = max * 2 + extent * 1e-9;
		if (reference.uvs && candidate.uvs) {
			const ru = reference.uvs, cu = candidate.uvs;
			const early = allFinite(ru) && allFinite(cu);
			let worst = 0;
			for (let v = 0; v < candidate.vertices; v += 1) {
				let best = Infinity;
				referenceTree.forEachWithin(cp[v * 3], cp[v * 3 + 1], cp[v * 3 + 2], radius, (r) => {
					best = Math.min(best, Math.hypot(ru[r * 2] - cu[v * 2], ru[r * 2 + 1] - cu[v * 2 + 1]));
					return early && best <= worst;
				});
				worst = Math.max(worst, Number.isFinite(best) ? best : Infinity);
			}
			uvDeviation = worst;
		}
		if (reference.normals && candidate.normals) {
			const rn = reference.normals, cn = candidate.normals;
			const early = allFinite(rn) && allFinite(cn);
			let worst = 0;
			for (let v = 0; v < candidate.vertices; v += 1) {
				let best = Infinity;
				referenceTree.forEachWithin(cp[v * 3], cp[v * 3 + 1], cp[v * 3 + 2], radius, (r) => {
					const dot = rn[r * 3] * cn[v * 3] + rn[r * 3 + 1] * cn[v * 3 + 1] + rn[r * 3 + 2] * cn[v * 3 + 2];
					best = Math.min(best, Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI);
					return early && best <= worst;
				});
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
