/** Synthetic research admission fixtures. These are adapter test data, not exporter captures. */
import { strToU8, zipSync } from 'fflate';
import type { EngineId, EngineFormat, ResearchProvenance } from '../../src/lib/research/types';
import { sha256 } from '@sibambo/provenance';

export const HISTORICAL_PRODUCERS = {
	e1: 'abdc70bbfd176c481be4a6a3e71f4a9944d4faee',
	e2: '657d8671a66a78d643935d891e5c8b07154b8948',
	e3: 'd245b6873a992c87f7647c6b816c13e6ab7815e0'
} as const;

export const RESEARCH_FIXTURE_LABEL = 'SYNTHETIC ADAPTER FIXTURE — NOT AN EXPORTER CAPTURE';

export function canonicalV3Fixture() {
	return {
		format: { name: 'BOM Engine Canonical', version: '3.0.0', schema: 'canonical-v3' },
		tags: [{ id: 'tag:0', name: 'Untagged', visible: true }], materials: [{ id: 'material:0', name: 'Synthetic blue', color: { hex: '#3377cc' }, opacity: 1 }],
		transforms: [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]],
		meshes: [{ id: 'mesh:triangle', definition_id: 'definition:panel', positions_m: [0, 0, 0, 2, 0, 0, 0, 0, 2], faces: [{ id: 'face:triangle', outer: [0, 1, 2], holes: [], triangles: [0, 1, 2], front_material_id: 'material:0', back_material_id: null, tag_id: 'tag:0', normal: [0, -1, 0], area_m2: 2, surface_hint: 'wall' }] }],
		definitions: [
			{ id: 'definition:root', kind: 'root', name: 'Root', mesh_id: null, node_ids: ['triangle-node'] },
			{ id: 'definition:panel', kind: 'component_definition', name: 'Synthetic triangle', mesh_id: 'mesh:triangle', node_ids: [] }
		],
		nodes: [
			{ id: 'root-node', kind: 'root', name: 'Root', transform_id: 0, definition_id: 'definition:root' },
			{ id: 'triangle-node', kind: 'component_instance', name: 'Synthetic triangle', transform_id: 0, owner_definition_id: 'definition:root', definition_id: 'definition:panel' }
		]
	};
}

function cleanPackageTriangle() {
	const bin = new Uint8Array(178);
	new Float32Array(bin.buffer, 0, 9).set([0, 0, 0, 2, 0, 0, 0, 0, 2]);
	new Uint16Array(bin.buffer, 36, 3).set([0, 1, 2]);
	new Uint32Array(bin.buffer, 44, 2).set([0, 3]);
	new Uint32Array(bin.buffer, 52, 2).set([0, 1]);
	new Uint16Array(bin.buffer, 60, 1).set([0xffff]);
	new Uint16Array(bin.buffer, 64, 1).set([0xffff]);
	new Uint16Array(bin.buffer, 68, 1).set([0xffff]);
	new Uint16Array(bin.buffer, 72, 1).set([0]);
	new Float64Array(bin.buffer, 80, 12).set([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
	new Uint16Array(bin.buffer, 176, 1).set([0]);
	const sections = [[0, 36, 3, 3, 'float32'], [36, 6, 3, 1, 'uint16'], [44, 8, 2, 1, 'uint32'], [52, 8, 2, 1, 'uint32'], [60, 2, 1, 1, 'uint16'], [64, 2, 1, 1, 'uint16'], [68, 2, 1, 1, 'uint16'], [72, 2, 1, 1, 'uint16'], [80, 96, 1, 12, 'float64'], [176, 2, 1, 1, 'uint16']] as const;
	const binary = { surface_count: 1, positions: { section: 0, component_type: 'float32' }, loop_vertex_indices: { section: 1, component_type: 'uint16' }, loop_offsets: { section: 2, component_type: 'uint32' }, polygon_loop_offsets: { section: 3, component_type: 'uint32' }, front_material_indices: { section: 4, component_type: 'uint16' }, back_material_indices: { section: 5, component_type: 'uint16' }, inherited_material_indices: { section: 6, component_type: 'uint16' }, surface_flags: { section: 7, component_type: 'uint16' } };
	const manifest = { format: { identifier: 'bom_engine_clean_package', version: '1.0.0' }, units: 'm', definitions: [{ id: 'triangle', geometry: { surface_metadata: [{ id: 'synthetic-triangle', type: 'wall' }], binary } }], instances: [{ id: 'triangle-instance' }], binary_tables: { instances: { count: 1, transforms: { section: 8, component_type: 'float64' }, definition_indices: { section: 9, component_type: 'uint16' } } }, buffers: { uri: 'buffers.bin', byte_length: bin.byteLength, sections } };
	return zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), 'buffers.bin': bin });
}

export function bytesFor(engine: EngineId, variant: 'normal' | 'legacyBomc' | 'truncatedBomc' | 'spoofZip' = 'normal'): Uint8Array {
	if (engine === 'e1') return strToU8(JSON.stringify({ export_level: 'standard', schema_version: '2.0', entities: [{ id: 'synthetic-face', name: 'Synthetic triangle', type: 'Face', surface_type: 'wall', area_m2: 2, vertices: [{ position: { x: 0, y: 0, z: 0 } }, { position: { x: 2, y: 0, z: 0 } }, { position: { x: 0, y: 0, z: 2 } }] }] }));
	if (engine === 'e2') return strToU8(JSON.stringify(canonicalV3Fixture()));
	if (engine === 'e3') return cleanPackageTriangle();
	if (variant === 'spoofZip') return zipSync({ 'notes.txt': strToU8('a ZIP is not necessarily CleanPKG') });
	const bytes = new Uint8Array(variant === 'truncatedBomc' ? 12 : 32);
	bytes.set([0x42, 0x4f, 0x4d, 0x43, 0x0d, 0x0a, 0x1a, 0x0a]);
	const view = new DataView(bytes.buffer);
	view.setUint16(8, 1, true); view.setUint16(10, variant === 'legacyBomc' ? 1 : 2, true);
	if (variant === 'normal') { view.setUint32(12, 0x01020304, true); view.setUint32(20, 0, true); view.setBigUint64(24, 32n, true); }
	return bytes;
}

export async function provenanceFor(engine: EngineId, bytes: Uint8Array, overrides: Partial<ResearchProvenance> = {}): Promise<ResearchProvenance> {
	const formats: Record<EngineId, EngineFormat> = { e1: 'tiered-json', e2: 'canonical-v3', e3: 'cleanpkg', e4: 'bomc-1.2' };
	const profiles: Record<EngineId, string> = { e1: 'standard', e2: 'canonical', e3: 'cleanpkg', e4: 'research' };
	const producer = engine === 'e4'
		? { label: RESEARCH_FIXTURE_LABEL, sourceTreeSha256: 'a5816c9daf958e40865917b234beb95cbafa37c0c035cb47f19bebd39cd9f0eb' }
		: { label: RESEARCH_FIXTURE_LABEL, commitSha: HISTORICAL_PRODUCERS[engine] };
	return {
		schema: 'sibambo-research-provenance-v1', engine,
		artifact: { sha256: await sha256(Uint8Array.from(bytes).buffer), bytes: bytes.byteLength, format: formats[engine], profile: profiles[engine] },
		producer, model: { id: 'synthetic-adapter-fixture' },
		capture: { id: `synthetic-${engine}`, exportedAt: '2026-09-26T00:00:00Z', evidence: RESEARCH_FIXTURE_LABEL, method: 'operator-attested' },
		...overrides
	};
}

export function browserE4Fixture() {
	// A minimal graph with one triangle, serialized as a BOMC 1.2-shaped adapter input.
	// It exercises route admission/render plumbing only and is not a producer output.
	return bytesFor('e4');
}
