import { expect, test } from 'bun:test';
import { Document, NodeIO } from '@gltf-transform/core';
import { compareGeometry, KdTree, summarizeGeometry, type GeometryComparison, type GeometrySummary } from '../src/geometry';
import { compareGeometryLegacy } from './legacy-compare-geometry';

type Vec3 = [number, number, number];
type Vertex = { position: Vec3; normal: Vec3; uv: [number, number] };
type Random = () => number;

function mulberry32(seed: number): Random {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let bits = Math.imul(seed ^ (seed >>> 15), seed | 1);
		bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
		return ((bits ^ (bits >>> 14)) >>> 0) / 0x100000000;
	};
}

function summaryFrom(
	positions: Float64Array,
	normals: Float64Array | null,
	uvs: Float64Array | null
): GeometrySummary {
	const vertices = positions.length / 3;
	const min: Vec3 = [Infinity, Infinity, Infinity];
	const max: Vec3 = [-Infinity, -Infinity, -Infinity];
	for (let offset = 0; offset < positions.length; offset += 3) {
		for (let axis = 0; axis < 3; axis += 1) {
			const value = positions[offset + axis];
			min[axis] = Math.min(min[axis], value);
			max[axis] = Math.max(max[axis], value);
		}
	}
	return {
		vertices,
		triangles: Math.floor(vertices / 3),
		nonTrianglePrimitives: 0,
		bbox: vertices ? { min, max } : null,
		positions,
		normals,
		uvs,
		nodeNames: [],
		nodeExtras: [],
		materialNames: [],
		imageSha256: [],
		localTransforms: []
	};
}

function expectIdentical(actual: GeometryComparison, expected: GeometryComparison) {
	for (const key of Object.keys(expected) as (keyof GeometryComparison)[]) {
		const value = expected[key];
		if (typeof value === 'number') {
			expect({ field: key, identical: Object.is(actual[key], value) }).toEqual({ field: key, identical: true });
		} else {
			expect({ field: key, value: actual[key] }).toEqual({ field: key, value });
		}
	}
}

/** Literal O(N·M) evaluation of the locked metric definition (plan D1 and D4). Normative oracle for I1. */
function bruteForceDeviations(reference: GeometrySummary, candidate: GeometrySummary) {
	const rp = reference.positions, cp = candidate.positions;
	const diagonal = Math.hypot(...reference.bbox!.max.map((value, k) => value - reference.bbox!.min[k]));
	const extent = Math.max(diagonal, 1e-9);
	let max = 0;
	for (let c = 0; c < cp.length; c += 3) {
		let best = Infinity;
		for (let r = 0; r < rp.length; r += 3) best = Math.min(best, Math.hypot(rp[r] - cp[c], rp[r + 1] - cp[c + 1], rp[r + 2] - cp[c + 2]));
		max = Math.max(max, best);
	}
	for (let r = 0; r < rp.length; r += 3) {
		let best = Infinity;
		for (let c = 0; c < cp.length; c += 3) best = Math.min(best, Math.hypot(cp[c] - rp[r], cp[c + 1] - rp[r + 1], cp[c + 2] - rp[r + 2]));
		max = Math.max(max, best);
	}
	const radius = max * 2 + extent * 1e-9;
	const inRadius = (r: number, v: number) => Math.hypot(rp[r * 3] - cp[v * 3], rp[r * 3 + 1] - cp[v * 3 + 1], rp[r * 3 + 2] - cp[v * 3 + 2]) <= radius;
	let uvDeviationMax: number | null = null;
	let normalDeviationDegreesMax: number | null = null;
	if (reference.uvs && candidate.uvs) {
		const ru = reference.uvs, cu = candidate.uvs;
		let worst = 0;
		for (let v = 0; v < candidate.vertices; v += 1) {
			let best = Infinity;
			for (let r = 0; r < reference.vertices; r += 1) if (inRadius(r, v)) best = Math.min(best, Math.hypot(ru[r * 2] - cu[v * 2], ru[r * 2 + 1] - cu[v * 2 + 1]));
			worst = Math.max(worst, Number.isFinite(best) ? best : Infinity);
		}
		uvDeviationMax = worst;
	}
	if (reference.normals && candidate.normals) {
		const rn = reference.normals, cn = candidate.normals;
		let worst = 0;
		for (let v = 0; v < candidate.vertices; v += 1) {
			let best = Infinity;
			for (let r = 0; r < reference.vertices; r += 1) {
				if (!inRadius(r, v)) continue;
				const dot = rn[r * 3] * cn[v * 3] + rn[r * 3 + 1] * cn[v * 3 + 1] + rn[r * 3 + 2] * cn[v * 3 + 2];
				best = Math.min(best, Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI);
			}
			worst = Math.max(worst, best);
		}
		normalDeviationDegreesMax = worst;
	}
	return { positionDeviationMax: max, uvDeviationMax, normalDeviationDegreesMax };
}

function expectBruteForce(actual: GeometryComparison, reference: GeometrySummary, candidate: GeometrySummary) {
	const expected = bruteForceDeviations(reference, candidate);
	for (const key of ['positionDeviationMax', 'uvDeviationMax', 'normalDeviationDegreesMax'] as const) {
		expect({ field: key, identical: Object.is(actual[key], expected[key]) }).toEqual({ field: key, identical: true });
	}
}

function pointCloud(): Float64Array {
	const random = mulberry32(29);
	const count = 5000;
	const unique = 3500;
	const positions = new Float64Array(count * 3);
	for (let offset = 0; offset < unique * 3; offset += 1) {
		positions[offset] = random();
	}
	for (let index = unique; index < count; index += 1) {
		const source = Math.floor(random() * unique) * 3;
		positions.set(positions.subarray(source, source + 3), index * 3);
	}
	return positions;
}

test('nearestBounded returns the exact nearest distance when early exit is disabled', () => {
	const positions = pointCloud();
	const tree = new KdTree(positions);
	const random = mulberry32(31);
	for (let query = 0; query < 2000; query += 1) {
		const x = random(), y = random(), z = random();
		let nearest = Infinity;
		for (let offset = 0; offset < positions.length; offset += 3) {
			const distance = Math.hypot(positions[offset] - x, positions[offset + 1] - y, positions[offset + 2] - z);
			nearest = Math.min(nearest, distance);
		}
		const distance = tree.nearestBounded(x, y, z, -1);
		expect(distance).toBe(nearest);
		expect(distance).not.toBe(Infinity);
	}
}, 20_000);

test('forEachWithin returns exactly the points inside or on the query radius', () => {
	const positions = pointCloud();
	const tree = new KdTree(positions);
	const idleVisitor = Reflect.get(tree, 'visit');
	const [firstX, firstY, firstZ] = positions;
	let visited = 0;
	tree.forEachWithin(firstX, firstY, firstZ, 0, () => {
		visited += 1;
		return true;
	});
	expect(visited).toBe(1);
	expect(Reflect.get(tree, 'visit')).toBe(idleVisitor);
	const visitorError = new Error('visitor error');
	expect(() => tree.forEachWithin(firstX, firstY, firstZ, 0, () => {
		throw visitorError;
	})).toThrow(visitorError);
	expect(Reflect.get(tree, 'visit')).toBe(idleVisitor);

	const random = mulberry32(37);
	for (let query = 0; query < 60; query += 1) {
		const offset = Math.floor(random() * (positions.length / 3)) * 3;
		const x = query % 2 === 0 ? positions[offset] : random();
		const y = query % 2 === 0 ? positions[offset + 1] : random();
		const z = query % 2 === 0 ? positions[offset + 2] : random();
		for (const radius of [0, 0.01, 0.5]) {
			const expected: number[] = [];
			for (let index = 0; index < positions.length; index += 3) {
				if (Math.hypot(positions[index] - x, positions[index + 1] - y, positions[index + 2] - z) <= radius) {
					expected.push(index / 3);
				}
			}
			const actual: number[] = [];
			tree.forEachWithin(x, y, z, radius, (index) => {
				const p = index * 3;
				expect(Math.hypot(positions[p] - x, positions[p + 1] - y, positions[p + 2] - z)).toBeLessThanOrEqual(radius);
				actual.push(index);
				return false;
			});
			expect(actual.sort((a, b) => a - b)).toEqual(expected);
		}
	}
});

function wallPosition(random: Random, index: number): Vec3 {
	return [Math.round(random() * 10_000) / 1000, Math.round(random() * 3000) / 1000, (index % 3) * 4];
}

function unit(x: number, y: number, z: number): Vec3 {
	const length = Math.hypot(x, y, z);
	return length === 0 ? [1, 0, 0] : [x / length, y / length, z / length];
}

function vertexSummary(vertices: Vertex[], includeUvs: boolean): GeometrySummary {
	const positions = new Float64Array(vertices.length * 3);
	const normals = new Float64Array(vertices.length * 3);
	const uvs = includeUvs ? new Float64Array(vertices.length * 2) : null;
	for (let index = 0; index < vertices.length; index += 1) {
		const vertex = vertices[index];
		positions.set(vertex.position, index * 3);
		normals.set(vertex.normal, index * 3);
		uvs?.set(vertex.uv, index * 2);
	}
	return summaryFrom(positions, normals, uvs);
}

function wallsPlusOutlier(seed: number): [GeometrySummary, GeometrySummary] {
	const random = mulberry32(seed);
	const used = new Set<string>();
	const reference: Vertex[] = [];
	const candidate: Vertex[] = [];
	for (let index = 0; index < 1500; index += 1) {
		let position = wallPosition(random, index);
		while (used.has(position.join(','))) {
			position = wallPosition(random, index);
		}
		used.add(position.join(','));
		const normal = unit(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1);
		const uv: [number, number] = [random(), random()];
		const original = { position, normal, uv };
		const repeats = 1 + Math.floor(random() * 6);
		for (let repeat = 0; repeat < repeats; repeat += 1) {
			reference.push(original);
		}
		if (seed <= 2) {
			const count = seed === 1 ? repeats : 1;
			for (let repeat = 0; repeat < count; repeat += 1) {
				candidate.push(original);
			}
		} else {
			const [x, y, z] = position;
			candidate.push({
				position: [Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(z * 100) / 100],
				normal: unit(normal[0] + random() * 0.01, normal[1] + random() * 0.01, normal[2] + random() * 0.01),
				uv: [uv[0] + random() * 0.01, uv[1] + random() * 0.01]
			});
		}
	}
	const outlier: Vertex = { position: [5000, 0, 5000], normal: [0, 0, 1], uv: [0, 0] };
	reference.push(outlier);
	candidate.push(outlier);
	for (let index = candidate.length - 1; index > 0; index -= 1) {
		const other = Math.floor(random() * (index + 1));
		[candidate[index], candidate[other]] = [candidate[other], candidate[index]];
	}
	return [vertexSummary(reference, seed % 2 === 0), vertexSummary(candidate, seed % 2 === 0)];
}

for (let seed = 1; seed <= 8; seed += 1) {
	test('matches the frozen comparator for walls and an outlier with seed ' + seed, () => {
		const [reference, candidate] = wallsPlusOutlier(seed);
		const comparison = compareGeometry(reference, candidate);
		expectIdentical(comparison, compareGeometryLegacy(reference, candidate));
		expectBruteForce(comparison, reference, candidate);
		if (seed === 1) {
			expect(comparison.exactGeometry).toBe('PASS');
		}
		if (seed >= 3) {
			expect(comparison.exactGeometry).toBe('FAIL');
		}
	}, 60_000);
}

test('keeps deviations null when the candidate is empty', () => {
	const reference = summaryFrom(new Float64Array([0, 0, 0]), null, null);
	const candidate = summaryFrom(new Float64Array(), null, null);
	const comparison = compareGeometry(reference, candidate);
	expectIdentical(comparison, compareGeometryLegacy(reference, candidate));
	expect(comparison.positionDeviationMax).toBeNull();
	expect(comparison.positionDeviationRelative).toBeNull();
	expect(comparison.normalDeviationDegreesMax).toBeNull();
	expect(comparison.uvDeviationMax).toBeNull();
});

test('rejects non-finite world-space positions', () => {
	const reference = summaryFrom(new Float64Array([0, 0, 0]), null, null);
	const candidate = summaryFrom(new Float64Array([0, NaN, 0]), null, null);
	expect(() => compareGeometry(reference, candidate)).toThrow('Decoded world-space positions are non-finite.');
});

test('preserves the legacy NaN normal deviation', () => {
	const positions = new Float64Array([0, 0, 0, 0, 0, 0, 1, 0, 0]);
	const reference = summaryFrom(positions, new Float64Array([0, 0, 1, 0, 1, 0, 0, 0, 1]), null);
	const candidate = summaryFrom(positions, new Float64Array([0, 0, 1, 0, NaN, 0, 0, 0, 1]), null);
	const comparison = compareGeometry(reference, candidate);
	expectIdentical(comparison, compareGeometryLegacy(reference, candidate));
	expect(comparison.normalDeviationDegreesMax).toBeNaN();
});

test('compares 200,000 wall vertices plus an outlier within twenty seconds', () => {
	const count = 200_000;
	const random = mulberry32(123);
	const positions = new Float64Array(count * 3);
	const rounded = new Float64Array(count * 3);
	for (let index = 0; index < count - 1; index += 1) {
		const [x, y, z] = wallPosition(random, index);
		positions.set([x, y, z], index * 3);
		rounded.set([Math.round(x * 100) / 100, Math.round(y * 100) / 100, z], index * 3);
	}
	positions.set([5000, 0, 5000], (count - 1) * 3);
	rounded.set([5000, 0, 5000], (count - 1) * 3);
	const reference = summaryFrom(positions, null, null);
	const candidate = summaryFrom(rounded, null, null);
	const started = performance.now();
	const comparison = compareGeometry(reference, candidate);
	expect(performance.now() - started).toBeLessThan(20_000);
	expect(comparison.positionDeviationMax!).toBeGreaterThan(0);
}, 60_000);

// Regression for IMPLEMENTATION_REVIEW v1.2 P1 (plan v1.1 D15). The candidate at x = 1 - 2^-53 and the
// reference at x = 2 are exactly `radius` (= 1) apart after rounding, so the inclusive ball admits the
// matching normal. The frozen 5d089c8 grid (cell 1, reach 1) puts them in cells 0 and 2 and misses it.
// The legacy result of 90 degrees is a grid artifact and an intentional exception to I1.
const BOUNDARY_EDGE_X = 0.9999999999999999;
const BOUNDARY_NEAR_X = 0.499999999;

function expectBoundaryDivergence(reference: GeometrySummary, candidate: GeometrySummary) {
	const comparison = compareGeometry(reference, candidate);
	const legacy = compareGeometryLegacy(reference, candidate);
	expectBruteForce(comparison, reference, candidate);
	expect(comparison.bboxDiagonal).toBe(2);
	expect(comparison.positionDeviationMax).toBe(0.499999999);
	expect(comparison.positionDeviationMax! * 2 + comparison.bboxDiagonal! * 1e-9).toBe(1);
	expect(Math.hypot(2 - BOUNDARY_EDGE_X, 0, 0)).toBe(1);
	expect(comparison.normalDeviationDegreesMax).toBe(0);
	expect(legacy.normalDeviationDegreesMax).toBe(90);
	expectIdentical(comparison, { ...legacy, normalDeviationDegreesMax: 0 });
}

test('follows the inclusive radius where the frozen grid misses a boundary neighbour', () => {
	const reference = summaryFrom(
		new Float64Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 2, 0, 0, 2, 0, 0]),
		new Float64Array([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1]),
		null
	);
	const candidate = summaryFrom(
		new Float64Array([BOUNDARY_EDGE_X, 0, 0, BOUNDARY_NEAR_X, 0, 0, 2, 0, 0]),
		new Float64Array([0, 0, 1, 1, 0, 0, 0, 0, 1]),
		null
	);
	expectBoundaryDivergence(reference, candidate);
});

type BoundaryGroup = { x: number; normal: Vec3; count: number; indices: number[] };

function boundaryGlb(groups: BoundaryGroup[]): Promise<Uint8Array> {
	const document = new Document();
	const buffer = document.createBuffer();
	const scene = document.createScene('scene');
	groups.forEach((group, index) => {
		const normals = new Float32Array(group.count * 3);
		for (let vertex = 0; vertex < group.count; vertex += 1) normals.set(group.normal, vertex * 3);
		const primitive = document.createPrimitive()
			.setAttribute('POSITION', document.createAccessor().setType('VEC3').setArray(new Float32Array(group.count * 3)).setBuffer(buffer))
			.setAttribute('NORMAL', document.createAccessor().setType('VEC3').setArray(normals).setBuffer(buffer))
			.setIndices(document.createAccessor().setType('SCALAR').setArray(new Uint16Array(group.indices)).setBuffer(buffer));
		const mesh = document.createMesh('mesh-' + index).addPrimitive(primitive);
		scene.addChild(document.createNode('node-' + index).setTranslation([group.x, 0, 0]).setMesh(mesh));
	});
	return new NodeIO().writeBinary(document);
}

test('follows the inclusive radius for a decoded GLB pair on the grid boundary', async () => {
	const reference = await summarizeGeometry(await boundaryGlb([
		{ x: 0, normal: [1, 0, 0], count: 3, indices: [0, 1, 2] },
		{ x: 1, normal: [1, 0, 0], count: 3, indices: [0, 1, 2] },
		{ x: 2, normal: [0, 0, 1], count: 2, indices: [0, 1, 1] }
	]));
	const candidate = await summarizeGeometry(await boundaryGlb([
		{ x: BOUNDARY_EDGE_X, normal: [0, 0, 1], count: 3, indices: [0, 1, 2] },
		{ x: BOUNDARY_NEAR_X, normal: [1, 0, 0], count: 3, indices: [0, 1, 2] },
		{ x: 2, normal: [0, 0, 1], count: 3, indices: [0, 1, 2] }
	]));
	expect([reference.vertices, reference.triangles, candidate.vertices, candidate.triangles]).toEqual([8, 3, 9, 3]);
	expectBoundaryDivergence(reference, candidate);
});
