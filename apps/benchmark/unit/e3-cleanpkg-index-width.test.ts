import { describe, expect, test } from 'bun:test';
import { strToU8, zipSync } from 'fflate';
import { importHistoricalModel } from '../src/lib/research/historical-import';

const HIGH_VERTEX_INDICES = [65_536, 65_537, 65_538] as const;
const VERTEX_COUNT = 65_539;

function cleanPackageWithHighDefinitionIndices() {
	const positionsByteLength = VERTEX_COUNT * 3 * Float32Array.BYTES_PER_ELEMENT;
	const loopIndicesOffset = positionsByteLength;
	const loopOffsetsOffset = loopIndicesOffset + 3 * Uint32Array.BYTES_PER_ELEMENT;
	const polygonOffsetsOffset = loopOffsetsOffset + Uint32Array.BYTES_PER_ELEMENT;
	const transformsOffset = polygonOffsetsOffset + Uint32Array.BYTES_PER_ELEMENT;
	const definitionIndicesOffset = transformsOffset + 12 * Float64Array.BYTES_PER_ELEMENT;
	const buffers = new Uint8Array(definitionIndicesOffset + Uint16Array.BYTES_PER_ELEMENT);

	const positions = new Float32Array(buffers.buffer, 0, VERTEX_COUNT * 3);
	// Low-index aliases form a visibly different triangle from the intended high-index face.
	positions.set([20, 20, 0, 22, 20, 0, 20, 22, 0], 0);
	positions.set([1, 0, 0, 0, 2, 0, 0, 0, 3], HIGH_VERTEX_INDICES[0] * 3);
	new Uint32Array(buffers.buffer, loopIndicesOffset, 3).set(HIGH_VERTEX_INDICES);
	new Uint32Array(buffers.buffer, loopOffsetsOffset, 1).set([0]);
	new Uint32Array(buffers.buffer, polygonOffsetsOffset, 1).set([0]);
	new Float64Array(buffers.buffer, transformsOffset, 12).set([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
	new Uint16Array(buffers.buffer, definitionIndicesOffset, 1).set([0]);

	const manifest = {
		format: { identifier: 'bom_engine_clean_package', version: '1.0.0' },
		coordinate_system: { instance_transform_space: 'world' },
		buffers: {
			uri: 'buffers.bin', byte_length: buffers.byteLength,
			sections: [
				[0, positionsByteLength, VERTEX_COUNT, 3, 'float32'],
				[loopIndicesOffset, 12, 3, 1, 'uint32'],
				[loopOffsetsOffset, 4, 1, 1, 'uint32'],
				[polygonOffsetsOffset, 4, 1, 1, 'uint32'],
				[transformsOffset, 96, 1, 12, 'float64'],
				[definitionIndicesOffset, 2, 1, 1, 'uint16']
			]
		},
		definitions: [{ id: 'high-index-definition', geometry: { binary: {
			surface_count: 1,
			positions: { section: 0, origin: [0, 0, 0], component_type: 'float32' },
			loop_vertex_indices: { section: 1, component_type: 'uint32' },
			loop_offsets: { section: 2, component_type: 'uint32' },
			polygon_loop_offsets: { section: 3, component_type: 'uint32' }
		} } }],
		instances: [{ id: 'high-index-instance' }],
		binary_tables: { instances: {
			count: 1,
			transforms: { section: 4, component_type: 'float64' },
			definition_indices: { section: 5, component_type: 'uint16' }
		} }
	};

	return zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), 'buffers.bin': buffers });
}

describe('Benchmark E3 CleanPKG high-index definition adapter', () => {
	test('retains uint32 topology and the referenced high-index vertex positions', async () => {
		const imported = await importHistoricalModel('e3', cleanPackageWithHighDefinitionIndices(), 'high-index.cleanpkg', 'cleanpkg');
		const group = imported.preparedRuntimeScene.groups.find((candidate) => candidate.definitionIndex === 0);
		expect(group).toBeDefined();
		expect(group!.indices).toBeInstanceOf(Uint32Array);
		expect([...group!.indices].sort((a, b) => a - b)).toEqual([...HIGH_VERTEX_INDICES]);

		const positions = imported.preparedRuntimeScene.meshes[group!.sourceMeshIndex].positions;
		const referencedPositions = HIGH_VERTEX_INDICES.flatMap((index) => Array.from(positions.slice(index * 3, index * 3 + 3)));
		// CleanPKG coordinates are mapped to Three.js as (x, z, -y).
		expect(referencedPositions).toEqual([1, 0, 0, 0, 0, -2, 0, 3, 0]);
	});
});
