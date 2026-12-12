import { soupBounds, type Soup } from './soup';

export const SAMPLE_SEED = 20261115;
export const SAMPLES_PER_SIDE = 1_000_000;

export function mulberry32(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Area-weighted uniform samples, relative to the soup origin. */
export function sampleSurface(soup: Soup, samples: number, seed: number): { points: Float64Array; area: number } {
	const cumulative = new Float64Array(soup.count);
	const t = soup.triangles;
	let area = 0;
	for (let i = 0, b = 0; i < soup.count; i += 1, b += 9) {
		const ux = t[b + 3] - t[b], uy = t[b + 4] - t[b + 1], uz = t[b + 5] - t[b + 2];
		const vx = t[b + 6] - t[b], vy = t[b + 7] - t[b + 1], vz = t[b + 8] - t[b + 2];
		area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
		cumulative[i] = area;
	}
	if (!(area > 0)) throw new Error('Surface has no area to sample.');
	const random = mulberry32(seed);
	const points = new Float64Array(samples * 3);
	for (let s = 0; s < samples; s += 1) {
		const target = random() * area;
		let lo = 0;
		let hi = soup.count - 1;
		while (lo < hi) { const mid = (lo + hi) >>> 1; if (cumulative[mid] > target) hi = mid; else lo = mid + 1; }
		const root = Math.sqrt(random());
		const r = random();
		const wa = 1 - root, wb = root * (1 - r), wc = root * r;
		const b = lo * 9;
		for (let axis = 0; axis < 3; axis += 1) points[s * 3 + axis] = wa * t[b + axis] + wb * t[b + 3 + axis] + wc * t[b + 6 + axis];
	}
	return { points, area };
}

/** Squared distance from a point to a triangle (Ericson, Real-Time Collision Detection 5.1.5), safe for degenerate triangles. */
export function pointTriangleDistanceSquared(px: number, py: number, pz: number, t: ArrayLike<number>, b: number): number {
	const ax = t[b], ay = t[b + 1], az = t[b + 2];
	const abx = t[b + 3] - ax, aby = t[b + 4] - ay, abz = t[b + 5] - az;
	const acx = t[b + 6] - ax, acy = t[b + 7] - ay, acz = t[b + 8] - az;
	const apx = px - ax, apy = py - ay, apz = pz - az;
	const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
	const nn = nx * nx + ny * ny + nz * nz;
	if (nn > 0) {
		// Barycentric coordinates of the projection; inside means the plane distance is the answer.
		const w = ((aby * apz - abz * apy) * nx + (abz * apx - abx * apz) * ny + (abx * apy - aby * apx) * nz) / nn;
		const v = ((apy * acz - apz * acy) * nx + (apz * acx - apx * acz) * ny + (apx * acy - apy * acx) * nz) / nn;
		if (v >= 0 && w >= 0 && v + w <= 1) { const d = apx * nx + apy * ny + apz * nz; return (d * d) / nn; }
	}
	let best = Infinity;
	for (let e = 0; e < 3; e += 1) {
		const i = b + e * 3, j = b + ((e + 1) % 3) * 3;
		const ex = t[j] - t[i], ey = t[j + 1] - t[i + 1], ez = t[j + 2] - t[i + 2];
		const qx = px - t[i], qy = py - t[i + 1], qz = pz - t[i + 2];
		const ee = ex * ex + ey * ey + ez * ez;
		const s = ee > 0 ? Math.min(1, Math.max(0, (qx * ex + qy * ey + qz * ez) / ee)) : 0;
		const dx = qx - s * ex, dy = qy - s * ey, dz = qz - s * ez;
		const d = dx * dx + dy * dy + dz * dz;
		if (d < best) best = d;
	}
	return best;
}

const LEAF = 8;

/** Median-split BVH over a soup. Nodes are implicit ranges of `order`; children of node n are stored at left[n] and left[n] + 1. */
export class TriangleBvh {
	private readonly order: Uint32Array;
	private readonly bounds: Float32Array;
	private readonly left: Uint32Array;
	private readonly start: Uint32Array;
	private readonly end: Uint32Array;
	private readonly stackNode = new Uint32Array(128);
	private readonly stackDistance = new Float64Array(128);

	constructor(private readonly soup: Soup) {
		const n = soup.count;
		if (n === 0) throw new Error('Cannot build a BVH over an empty surface.');
		const t = soup.triangles;
		const maxNodes = 2 * Math.ceil((2 * n) / LEAF) + 3;
		this.order = Uint32Array.from({ length: n }, (_, i) => i);
		this.bounds = new Float32Array(maxNodes * 6);
		this.left = new Uint32Array(maxNodes);
		this.start = new Uint32Array(maxNodes);
		this.end = new Uint32Array(maxNodes);
		const centroid = new Float32Array(n * 3);
		for (let i = 0; i < n; i += 1) for (let a = 0; a < 3; a += 1) centroid[i * 3 + a] = (Math.min(t[i * 9 + a], t[i * 9 + 3 + a], t[i * 9 + 6 + a]) + Math.max(t[i * 9 + a], t[i * 9 + 3 + a], t[i * 9 + 6 + a])) / 2;
		let nodes = 1;
		this.end[0] = n;
		const pending = [0];
		while (pending.length) {
			const node = pending.pop()!;
			const s = this.start[node], e = this.end[node];
			const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
			const clo = [Infinity, Infinity, Infinity], chi = [-Infinity, -Infinity, -Infinity];
			for (let i = s; i < e; i += 1) {
				const tri = this.order[i];
				for (let a = 0; a < 3; a += 1) {
					for (let k = 0; k < 9; k += 3) { const v = t[tri * 9 + k + a]; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
					const c = centroid[tri * 3 + a];
					if (c < clo[a]) clo[a] = c;
					if (c > chi[a]) chi[a] = c;
				}
			}
			this.bounds.set([...lo, ...hi], node * 6);
			if (e - s <= LEAF) continue;
			const size = [chi[0] - clo[0], chi[1] - clo[1], chi[2] - clo[2]];
			const axis = size[0] >= size[1] && size[0] >= size[2] ? 0 : size[1] >= size[2] ? 1 : 2;
			const mid = (s + e) >>> 1;
			select(this.order, centroid, axis, s, e - 1, mid);
			const child = nodes;
			nodes += 2;
			this.left[node] = child;
			this.start[child] = s; this.end[child] = mid;
			this.start[child + 1] = mid; this.end[child + 1] = e;
			pending.push(child, child + 1);
		}
	}

	private boxDistance(node: number, x: number, y: number, z: number): number {
		const b = this.bounds, i = node * 6;
		const dx = x < b[i] ? b[i] - x : x > b[i + 3] ? x - b[i + 3] : 0;
		const dy = y < b[i + 1] ? b[i + 1] - y : y > b[i + 4] ? y - b[i + 4] : 0;
		const dz = z < b[i + 2] ? b[i + 2] - z : z > b[i + 5] ? z - b[i + 5] : 0;
		return dx * dx + dy * dy + dz * dz;
	}

	distance(x: number, y: number, z: number): number {
		let best = Infinity;
		let depth = 1;
		this.stackNode[0] = 0;
		this.stackDistance[0] = 0;
		while (depth > 0) {
			depth -= 1;
			if (this.stackDistance[depth] >= best) continue;
			const node = this.stackNode[depth];
			const child = this.left[node];
			if (child === 0) {
				for (let i = this.start[node]; i < this.end[node]; i += 1) {
					const d = pointTriangleDistanceSquared(x, y, z, this.soup.triangles, this.order[i] * 9);
					if (d < best) best = d;
				}
				continue;
			}
			const da = this.boxDistance(child, x, y, z), db = this.boxDistance(child + 1, x, y, z);
			const near = da <= db ? child : child + 1;
			const far = near === child ? child + 1 : child;
			const dn = Math.min(da, db), df = Math.max(da, db);
			if (df < best) { this.stackNode[depth] = far; this.stackDistance[depth] = df; depth += 1; }
			if (dn < best) { this.stackNode[depth] = near; this.stackDistance[depth] = dn; depth += 1; }
		}
		return Math.sqrt(best);
	}
}

/** Quickselect on centroid coordinates: afterwards order[k] holds the k-th smallest of [lo, hi]. */
function select(order: Uint32Array, centroid: Float32Array, axis: number, lo: number, hi: number, k: number) {
	while (lo < hi) {
		const pivot = centroid[order[(lo + hi) >>> 1] * 3 + axis];
		let i = lo, j = hi;
		while (i <= j) {
			while (centroid[order[i] * 3 + axis] < pivot) i += 1;
			while (centroid[order[j] * 3 + axis] > pivot) j -= 1;
			if (i <= j) { const swap = order[i]; order[i] = order[j]; order[j] = swap; i += 1; j -= 1; }
		}
		if (k <= j) hi = j;
		else if (k >= i) lo = i;
		else return;
	}
}

export type DirectedDistance = { mean: number; median: number; p99: number; max: number; within1mm: number; maxAt: [number, number, number] };

function directed(points: Float64Array, target: Soup): DirectedDistance {
	const bvh = new TriangleBvh(target);
	const n = points.length / 3;
	const distances = new Float64Array(n);
	let sum = 0, within = 0, worst = 0;
	for (let i = 0; i < n; i += 1) {
		const d = bvh.distance(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]);
		distances[i] = d;
		sum += d;
		if (d <= 0.001) within += 1;
		if (d > distances[worst]) worst = i;
	}
	const maxAt: [number, number, number] = [0, 1, 2].map((a) => points[worst * 3 + a] + target.origin[a]) as [number, number, number];
	distances.sort();
	const q = (p: number) => distances[Math.min(n - 1, Math.floor(n * p))];
	return { mean: sum / n, median: q(0.5), p99: q(0.99), max: distances[n - 1], within1mm: within / n, maxAt };
}

export type SurfaceComparison = {
	samplesPerSide: number; seed: number; referenceDiagonal: number;
	referenceArea: number; candidateArea: number;
	candidateToReference: DirectedDistance; referenceToCandidate: DirectedDistance;
	hausdorff: number; chamfer: number; hausdorffRelative: number; chamferRelative: number;
};

/** Both soups must share one origin. Hausdorff = larger directional maximum; Chamfer = mean of the two directional means. */
export function compareSurfaces(reference: Soup, candidate: Soup, samples = SAMPLES_PER_SIDE, seed = SAMPLE_SEED): SurfaceComparison {
	if (reference.origin.some((value, axis) => value !== candidate.origin[axis])) throw new Error('Soups use different origins.');
	const a = sampleSurface(reference, samples, seed);
	const b = sampleSurface(candidate, samples, seed);
	const candidateToReference = directed(b.points, reference);
	const referenceToCandidate = directed(a.points, candidate);
	const { min, max } = soupBounds(reference);
	const referenceDiagonal = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
	const hausdorff = Math.max(candidateToReference.max, referenceToCandidate.max);
	const chamfer = (candidateToReference.mean + referenceToCandidate.mean) / 2;
	return {
		samplesPerSide: samples, seed, referenceDiagonal, referenceArea: a.area, candidateArea: b.area, candidateToReference, referenceToCandidate,
		hausdorff, chamfer, hausdorffRelative: hausdorff / referenceDiagonal, chamferRelative: chamfer / referenceDiagonal
	};
}
