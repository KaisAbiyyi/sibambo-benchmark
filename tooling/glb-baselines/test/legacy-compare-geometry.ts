// Frozen oracle of accepted commit 5d089c8. Keep this implementation unchanged.
import { PointGrid, type GeometryComparison, type GeometrySummary } from '../src/geometry';

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value, index) => value === b[index]);

export function compareGeometryLegacy(reference: GeometrySummary, candidate: GeometrySummary): GeometryComparison {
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
