import { buildBomc } from '../../five-way/bomc-fixture';
import { describe, expect, test } from 'bun:test';
import { deflateSync } from 'node:zlib';
import { compareAabbs, compareImages } from '../src/aabb';
import { withoutImageDecoding } from '../src/geometry-loader';
import { isSheared, readBomcInstances, readGlbInstances, readXktInstances } from '../src/readers';
import { buildSoup, soupBounds, transformPoint, type Instance } from '../src/soup';
import { compareSurfaces, mulberry32, pointTriangleDistanceSquared, TriangleBvh } from '../src/surface';

const quad = (z: number, size = 1): Instance => ({ positions: [0, 0, z, size, 0, z, size, size, z, 0, size, z], indices: [0, 1, 2, 0, 2, 3], matrix: null, material: 'm' });
const soup = (...instances: Instance[]) => buildSoup(instances, [0, 0, 0]);

describe('surface distance', () => {
	test('identical surfaces are at zero distance and parallel planes at their gap', () => {
		const same = compareSurfaces(soup(quad(0)), soup(quad(0)), 2000);
		expect(same.hausdorff).toBeLessThan(1e-7);
		const gap = compareSurfaces(soup(quad(0)), soup(quad(0.25)), 2000);
		expect(gap.hausdorff).toBeCloseTo(0.25, 6);
		expect(gap.chamfer).toBeCloseTo(0.25, 6);
		expect(gap.hausdorffRelative).toBeCloseTo(0.25 / Math.SQRT2, 6);
	});

	test('missing geometry is visible only from the reference side', () => {
		const r = compareSurfaces(soup(quad(0), quad(5)), soup(quad(0)), 4000);
		expect(r.candidateToReference.max).toBeLessThan(1e-7);
		expect(r.referenceToCandidate.max).toBeCloseTo(5, 5);
		expect(r.referenceToCandidate.mean).toBeCloseTo(2.5, 0);
		expect(r.hausdorff).toBeCloseTo(5, 5);
	});

	test('the BVH agrees with brute force on random and degenerate triangles', () => {
		const random = mulberry32(7);
		const positions = Array.from({ length: 900 }, () => random() * 4 - 2);
		for (let i = 0; i < 9; i += 1) positions[i] = 0.3; // a point triangle
		positions.splice(9, 9, 0, 0, 0, 1, 1, 1, 0.5, 0.5, 0.5); // a segment triangle
		const s = soup({ positions, indices: null, matrix: null, material: '' });
		const bvh = new TriangleBvh(s);
		for (let i = 0; i < 300; i += 1) {
			const p = [random() * 8 - 4, random() * 8 - 4, random() * 8 - 4];
			let best = Infinity;
			for (let t = 0; t < s.count; t += 1) best = Math.min(best, pointTriangleDistanceSquared(p[0], p[1], p[2], s.triangles, t * 9));
			expect(bvh.distance(p[0], p[1], p[2])).toBeCloseTo(Math.sqrt(best), 12);
		}
	});

	test('point to triangle distance covers face, edge and corner regions', () => {
		const t = [0, 0, 0, 1, 0, 0, 0, 1, 0];
		expect(pointTriangleDistanceSquared(0.2, 0.2, 3, t, 0)).toBeCloseTo(9, 12);
		expect(pointTriangleDistanceSquared(0.5, -2, 0, t, 0)).toBeCloseTo(4, 12);
		expect(pointTriangleDistanceSquared(2, 0, 0, t, 0)).toBeCloseTo(1, 12);
		expect(pointTriangleDistanceSquared(1, 1, 0, t, 0)).toBeCloseTo(0.5, 12);
	});

	test('repeat runs give identical numbers', () => {
		const once = () => JSON.stringify(compareSurfaces(soup(quad(0), quad(1, 3)), soup(quad(0.01), quad(1, 3)), 3000));
		expect(once()).toBe(once());
	});

	test('non-finite triangles are counted, not sampled', () => {
		const s = soup({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, NaN, 0, 0, 1, 0, 0, 0, 1, 0], indices: null, matrix: null, material: '' });
		expect([s.count, s.skippedNonFinite, s.triangles.length]).toEqual([1, 1, 9]);
	});
});

test('AABB matching reports deviation, and a different material stays unmatched', () => {
	const moved: Instance = { ...quad(0), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.01, 0, 0, 1] };
	const r = compareAabbs([quad(0), { ...quad(2), material: 'other' }], [moved, quad(2)]);
	expect([r.matched, r.unmatched]).toEqual([1, 1]);
	expect(r.absolute!.max).toBeCloseTo(0.01, 9);
});

test('a uniform scale in the last matrix element is applied', () => {
	expect(transformPoint([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 4, 6, 8, 2], 2, 2, 2)).toEqual([3, 4, 5]);
});

test('images are compared as sets of byte hashes', () => {
	expect(compareImages(['a', 'a', 'b'], ['b', 'c'])).toEqual({ reference: 2, candidate: 2, identical: 1 });
});

test('a sheared node matrix in a GLB is kept, also below a parent', async () => {
	const positions = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
	const shear = [1, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
	const json = new TextEncoder().encode(JSON.stringify({
		asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }],
		nodes: [{ name: 'parent', translation: [10, 0, 0], scale: [2, 1, 1], children: [1] }, { name: 'child', mesh: 0, matrix: shear }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
		bufferViews: [{ buffer: 0, byteLength: 36 }], buffers: [{ byteLength: 36 }]
	}));
	const padded = new Uint8Array(Math.ceil(json.length / 4) * 4).fill(32);
	padded.set(json);
	const glb = new Uint8Array(28 + padded.length + 36), view = new DataView(glb.buffer);
	[0x46546c67, 2, glb.length, padded.length, 0x4e4f534a].forEach((v, i) => view.setUint32(i * 4, v, true));
	glb.set(padded, 20);
	view.setUint32(20 + padded.length, 36, true);
	view.setUint32(24 + padded.length, 0x004e4942, true);
	glb.set(positions, 28 + padded.length);
	const { instances, notes } = await readGlbInstances(glb);
	expect(isSheared(shear)).toBe(true);
	expect(notes).toEqual(['nodes with a sheared matrix: 1']);
	// (0,1,0) -> shear (1,1,0) -> parent (12,1,0)
	expect(Array.from(buildSoup(instances, [0, 0, 0]).triangles)).toEqual([10, 0, 0, 12, 0, 0, 12, 1, 0]);
});

test('XKT v12 decodes single-use tile geometry and reused geometry around the tile centre', () => {
	const bytes = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
	const empty = new Uint8Array(0), json = new TextEncoder().encode('{}');
	const elements: Uint8Array[] = Array.from({ length: 29 }, () => empty);
	elements[0] = json;
	// Geometry 0 (used once) spans the tile; geometry 1 (used twice) is a unit triangle.
	elements[4] = bytes(new Uint16Array([0, 0, 0, 65535, 0, 0, 0, 65535, 65535, 0, 0, 0, 65535, 0, 0, 0, 65535, 0]));
	elements[8] = bytes(new Uint32Array([0, 1, 2, 0, 1, 2]));
	const translate = (x: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
	elements[11] = bytes(new Float32Array([...translate(0), ...translate(1)]));
	const s = 1 / 65535;
	elements[12] = bytes(new Float32Array([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1]));
	elements[13] = new Uint8Array([1, 1]);
	elements[15] = bytes(new Uint32Array([0, 9]));
	elements[19] = bytes(new Uint32Array([0, 3]));
	elements[21] = bytes(new Uint32Array([0, 1, 1]));
	elements[22] = bytes(new Uint32Array([0, 0, 16]));
	elements[26] = bytes(new Uint32Array([0, 1]));
	elements[27] = bytes(new Float64Array([10, 20, 30, 14, 26, 38]));
	elements[28] = bytes(new Uint32Array([0]));
	const packed = elements.map((e) => new Uint8Array(deflateSync(e)));
	const file = new Uint8Array(31 * 4 + packed.reduce((sum, e) => sum + e.length, 0));
	const view = new DataView(file.buffer);
	view.setUint32(0, 12 | 0x80000000, true);
	view.setUint32(4, 29, true);
	let offset = 31 * 4;
	packed.forEach((e, i) => { view.setUint32((i + 2) * 4, e.length, true); file.set(e, offset); offset += e.length; });
	const { instances } = readXktInstances(file);
	expect(instances).toHaveLength(3);
	const bounds = (i: number) => soupBounds(buildSoup([instances[i]], [0, 0, 0]));
	bounds(0).max.forEach((v, a) => expect(v).toBeCloseTo([14, 26, 38][a], 4));
	bounds(0).min.forEach((v, a) => expect(v).toBeCloseTo([10, 20, 30][a], 4));
	bounds(1).min.forEach((v, a) => expect(v).toBeCloseTo([12, 23, 34][a], 4));
	bounds(2).max.forEach((v, a) => expect(v).toBeCloseTo([14, 24, 34][a], 4));
});

test('the BOMC reader returns the triangles the viewer receives, for both profiles', async () => {
	for (const profile of [1, 3] as const) {
		const { instances } = await readBomcInstances(new Uint8Array(buildBomc(profile)));
		const soup = buildSoup(instances, [0, 0, 0]);
		expect(soup.count).toBeGreaterThan(0);
		expect(soup.skippedNonFinite).toBe(0);
		expect(compareSurfaces(soup, soup, 100).hausdorff).toBeLessThan(1e-6);
	}
});

test('the image step is removed from the current loader, and a changed loader is rejected', async () => {
	const source = await Bun.file(new URL('../../../packages/e4-import/src/bomc-loader.ts', import.meta.url)).text();
	const patched = withoutImageDecoding(source);
	expect(patched).not.toContain('await decodeBomcJcmToPng(');
	expect(patched).toContain('await hydrateSemanticMaterials([], [], {})');
	expect(() => withoutImageDecoding(patched)).toThrow('bomc-loader.ts changed');
});
