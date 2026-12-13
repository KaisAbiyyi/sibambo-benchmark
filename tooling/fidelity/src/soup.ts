/** Geometry instance: local triangles plus a column-major local-to-world matrix (null = already in world space). */
export type Instance = {
	positions: ArrayLike<number>;
	indices: ArrayLike<number> | null;
	matrix: ArrayLike<number> | null;
	material: string;
};

export type Vec3 = [number, number, number];

/** World triangles as Float32 relative to `origin`. Transforms are evaluated in Float64 before the final rounding. */
export type Soup = { origin: Vec3; triangles: Float32Array; count: number; skippedNonFinite: number };

/** SketchUp can store a uniform scale in the last matrix element, and the GPU divides by it, so this does too. */
export function transformPoint(m: ArrayLike<number> | null, x: number, y: number, z: number): Vec3 {
	if (!m) return [x, y, z];
	const w = m[3] * x + m[7] * y + m[11] * z + m[15];
	return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, (m[2] * x + m[6] * y + m[10] * z + m[14]) / w];
}

export const triangleCount = (instance: Instance) => Math.floor((instance.indices ? instance.indices.length : instance.positions.length / 3) / 3);

export function buildSoup(instances: readonly Instance[], origin: Vec3): Soup {
	const total = instances.reduce((sum, instance) => sum + triangleCount(instance), 0);
	const triangles = new Float32Array(total * 9);
	let count = 0;
	let skippedNonFinite = 0;
	for (const { positions, indices, matrix } of instances) {
		const corners = indices ? indices.length : positions.length / 3;
		for (let corner = 0; corner + 2 < corners; corner += 3) {
			const base = count * 9;
			let finite = true;
			for (let k = 0; k < 3; k += 1) {
				const vertex = (indices ? indices[corner + k] : corner + k) * 3;
				const p = transformPoint(matrix, positions[vertex], positions[vertex + 1], positions[vertex + 2]);
				for (let axis = 0; axis < 3; axis += 1) {
					if (!Number.isFinite(p[axis])) finite = false;
					triangles[base + k * 3 + axis] = p[axis] - origin[axis];
				}
			}
			if (finite) count += 1;
			else skippedNonFinite += 1;
		}
	}
	return { origin, triangles: count === total ? triangles : triangles.slice(0, count * 9), count, skippedNonFinite };
}

export function soupBounds(soup: Soup): { min: Vec3; max: Vec3 } {
	const min: Vec3 = [Infinity, Infinity, Infinity];
	const max: Vec3 = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < soup.count * 9; i += 1) {
		const axis = i % 3;
		const value = soup.triangles[i];
		if (value < min[axis]) min[axis] = value;
		if (value > max[axis]) max[axis] = value;
	}
	for (let axis = 0; axis < 3; axis += 1) { min[axis] += soup.origin[axis]; max[axis] += soup.origin[axis]; }
	return { min, max };
}
