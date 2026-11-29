import type { ConversionRecipe } from './manifest';

export const RESEARCH_MESHOPT_ID = 'gltfpack-1.2-meshopt-float';
export const GLTFPACK_PIN = {
	version: '1.2',
	sha256: 'ff64f45e84aac9a1f58880e40934b3f29277413e2d0b3ed257322261ec021d2b'
} as const;
export const RESEARCH_MESHOPT_RECIPE: ConversionRecipe = {
	tool: 'gltfpack',
	version: GLTFPACK_PIN.version,
	command: 'meshopt',
	args: ['-cc', '-kn', '-km', '-ke', '-vpf', '-vtf', '-vn', '10', '-vc', '8'],
	effectiveOperations: [
		'identical-mesh deduplication (shared meshes; draw calls unchanged by deduplication)',
		'flattening of unnamed nodes',
		'EXT_meshopt_compression',
		'normals 10-bit and colors 8-bit quantized',
		'positions and UVs kept as float (gltfpack may use the lossy EXPONENTIAL filter)',
		'textures copied unchanged'
	]
};
