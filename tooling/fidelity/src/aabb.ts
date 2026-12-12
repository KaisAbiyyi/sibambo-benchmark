import { transformPoint, triangleCount, type Instance, type Vec3 } from './soup';

/** Port of the WP3 trial script fidelity.mjs: same matching rule (triangle count + material name + 5 cm centre cell and its neighbours). */
const CELL = 0.05;

type Box = { tris: number; material: string; lo: Vec3; hi: Vec3; centre: Vec3 };
export type AabbComparison = {
	instances: { reference: number; candidate: number };
	triangles: { reference: number; candidate: number };
	matched: number; unmatched: number; unmatchedExamples: Array<{ tris: number; material: string; centre: Vec3 }>;
	absolute: { median: number; p99: number; max: number } | null;
	relativeToExtent: { median: number; p99: number; max: number } | null;
	globalBoundsMaxDifference: number; referenceDiagonal: number;
};

/** Distinct embedded images by byte hash. */
export function compareImages(reference: readonly string[], candidate: readonly string[]) {
	const a = new Set(reference), b = new Set(candidate);
	return { reference: a.size, candidate: b.size, identical: [...a].filter((hash) => b.has(hash)).length };
}

export function worldBoxes(instances: readonly Instance[]): Box[] {
	const local = new Map<ArrayLike<number>, [Vec3, Vec3]>();
	return instances.map((instance) => {
		let bounds = local.get(instance.positions);
		if (!bounds) {
			const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
			for (let i = 0; i < instance.positions.length; i += 1) { const a = i % 3, v = instance.positions[i]; if (v < min[a]) min[a] = v; if (v > max[a]) max[a] = v; }
			local.set(instance.positions, bounds = [min, max]);
		}
		const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
		for (let c = 0; c < 8; c += 1) {
			const w = transformPoint(instance.matrix, bounds[c & 1][0], bounds[(c >> 1) & 1][1], bounds[(c >> 2) & 1][2]);
			for (let a = 0; a < 3; a += 1) { lo[a] = Math.min(lo[a], w[a]); hi[a] = Math.max(hi[a], w[a]); }
		}
		return { tris: triangleCount(instance), material: instance.material, lo, hi, centre: [0, 1, 2].map((a) => (lo[a] + hi[a]) / 2) as Vec3 };
	});
}

export function boxesBounds(boxes: readonly Box[]): { min: Vec3; max: Vec3 } {
	const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
	for (const box of boxes) for (let a = 0; a < 3; a += 1) { min[a] = Math.min(min[a], box.lo[a]); max[a] = Math.max(max[a], box.hi[a]); }
	return { min, max };
}

export function compareAabbs(referenceInstances: readonly Instance[], candidateInstances: readonly Instance[]): AabbComparison {
	const reference = worldBoxes(referenceInstances), candidate = worldBoxes(candidateInstances);
	const key = (box: Box, cell: readonly number[]) => `${box.tris}|${box.material}|${cell.join(',')}`;
	const cellOf = (box: Box) => box.centre.map((x) => Math.floor(x / CELL));
	const buckets = new Map<string, number[]>();
	candidate.forEach((box, index) => { const k = key(box, cellOf(box)); const list = buckets.get(k); if (list) list.push(index); else buckets.set(k, [index]); });
	const used = new Uint8Array(candidate.length);
	const absolute: number[] = [], relative: number[] = [];
	const unmatchedExamples: AabbComparison['unmatchedExamples'] = [];
	let unmatched = 0;
	for (const a of reference) {
		const c = cellOf(a);
		let best = -1, bestDistance = Infinity;
		for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) for (let dz = -1; dz <= 1; dz += 1) {
			for (const j of buckets.get(key(a, [c[0] + dx, c[1] + dy, c[2] + dz])) ?? []) {
				if (used[j]) continue;
				const b = candidate[j];
				const d = Math.hypot(a.centre[0] - b.centre[0], a.centre[1] - b.centre[1], a.centre[2] - b.centre[2]);
				if (d < bestDistance) { bestDistance = d; best = j; }
			}
		}
		if (best < 0) { unmatched += 1; if (unmatchedExamples.length < 5) unmatchedExamples.push({ tris: a.tris, material: a.material, centre: a.centre }); continue; }
		used[best] = 1;
		const b = candidate[best];
		let deviation = 0, extent = 1e-9;
		for (let k = 0; k < 3; k += 1) { deviation = Math.max(deviation, Math.abs(a.lo[k] - b.lo[k]), Math.abs(a.hi[k] - b.hi[k])); extent = Math.max(extent, a.hi[k] - a.lo[k]); }
		absolute.push(deviation);
		relative.push(deviation / extent);
	}
	const stats = (values: number[]) => {
		if (!values.length) return null;
		values.sort((x, y) => x - y);
		const q = (p: number) => values[Math.min(values.length - 1, Math.floor(values.length * p))];
		return { median: q(0.5), p99: q(0.99), max: values[values.length - 1] };
	};
	const ra = boxesBounds(reference), rb = boxesBounds(candidate);
	const sum = (boxes: Box[]) => boxes.reduce((total, box) => total + box.tris, 0);
	return {
		instances: { reference: reference.length, candidate: candidate.length }, triangles: { reference: sum(reference), candidate: sum(candidate) },
		matched: absolute.length, unmatched, unmatchedExamples, absolute: stats(absolute), relativeToExtent: stats(relative),
		globalBoundsMaxDifference: Math.max(...[0, 1, 2].flatMap((a) => [Math.abs(ra.min[a] - rb.min[a]), Math.abs(ra.max[a] - rb.max[a])])),
		referenceDiagonal: Math.hypot(...[0, 1, 2].map((a) => ra.max[a] - ra.min[a]))
	};
}
