import { describe, expect, test } from 'bun:test';
import { strToU8, unzipSync, zipSync, Unzip } from 'fflate';
import { bytesFor, evolutionCanonicalFixture, evolutionE1Fixture, evolutionE3Fixture } from './helpers/research-fixtures';
import { importHistoricalModel } from '../src/lib/research/historical-import';
import { canonicalV3ToLegacyBom, validateCanonicalV3 } from '../src/lib/research/engines/canonical-v3';
import { CleanPackageLoader, createBoundedDeflateInputStream } from '../src/lib/research/engines/cleanpkg/clean-package-loader';

function e1Bytes() {
	return new TextEncoder().encode(JSON.stringify({
		schema_version: '2.0', export_level: 'standard',
		entities: [{ id: 'face-1', name: 'Panel', type: 'Face', surface_type: 'wall', area_m2: 2, mat_color: '#3377cc', vertices: [
			{ position: { x: 0, y: 0, z: 0 } }, { position: { x: 2, y: 0, z: 0 } }, { position: { x: 0, y: 0, z: 2 } }
		] }]
	}));
}

function e2Document() {
	const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
	const translated = (x: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
	return {
		format: { name: 'BOM Engine Canonical', version: '3.0.0', schema: 'canonical-v3' },
		tags: [{ id: 'tag:0', name: 'Untagged', visible: true }], materials: [], transforms: [identity, translated(2)],
		meshes: [{ id: 'mesh:panel', definition_id: 'definition:panel', positions_m: [0, 0, 0, 1, 0, 0, 0, 1, 0], faces: [{ id: 'face:panel', outer: [0, 1, 2], holes: [], triangles: [0, 1, 2], area_m2: 0.5, surface_hint: 'wall' }] }],
		definitions: [
			{ id: 'definition:root', kind: 'root', name: 'Root', mesh_id: null, node_ids: ['node:a', 'node:b'] },
			{ id: 'definition:panel', kind: 'component_definition', name: 'Panel', mesh_id: 'mesh:panel', node_ids: [] }
		],
		nodes: [
			{ id: 'node:root', kind: 'root', name: 'Root', definition_id: 'definition:root', transform_id: 0 },
			{ id: 'node:a', kind: 'component_instance', name: 'A', definition_id: 'definition:panel', transform_id: 0 },
			{ id: 'node:b', kind: 'component_instance', name: 'B', definition_id: 'definition:panel', transform_id: 1 }
		]
	};
}

function amplificationE2Document(levels: number) {
	const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
	const definitions: Array<{ id: string; kind: string; name: string; mesh_id?: string; node_ids: string[] }> = [];
	const nodes: Array<{ id: string; kind: string; name: string; owner_definition_id?: string; definition_id: string; transform_id: number }> = [
		{ id: 'root-node', kind: 'root', name: 'Root', definition_id: 'definition:0', transform_id: 0 }
	];
	for (let level = 0; level <= levels; level += 1) {
		const id = `definition:${level}`;
		if (level === levels) {
			definitions.push({ id, kind: 'component_definition', name: 'Leaf', mesh_id: 'mesh:leaf', node_ids: [] });
			continue;
		}
		const nodeIds = [0, 1].map((branch) => `node:${level}:${branch}`);
		definitions.push({ id, kind: 'component_definition', name: `Level ${level}`, node_ids: nodeIds });
		for (const nodeId of nodeIds) nodes.push({
			id: nodeId, kind: 'component_instance', name: nodeId, owner_definition_id: id,
			definition_id: `definition:${level + 1}`, transform_id: 0
		});
	}
	return {
		format: { name: 'BOM Engine Canonical', version: '3.0.0', schema: 'canonical-v3' },
		tags: [], materials: [], transforms: [identity],
		meshes: [{ id: 'mesh:leaf', definition_id: `definition:${levels}`, positions_m: [0, 0, 0, 1, 0, 0, 0, 1, 0], faces: [{ id: 'face:leaf', outer: [0, 1, 2], holes: [], triangles: [0, 1, 2] }] }],
		definitions, nodes
	};
}

function deepCanonicalDocument(depth: number) {
	const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
	const definitions: Array<{ id: string; kind: string; name: string; node_ids: string[] }> = [];
	const nodes: Array<{ id: string; kind: string; name: string; owner_definition_id?: string; definition_id: string; transform_id: number }> = [
		{ id: 'root-node', kind: 'root', name: 'Root', definition_id: 'deep:0', transform_id: 0 }
	];
	for (let level = 0; level < depth; level += 1) {
		const id = `deep:${level}`;
		const nodeIds = level + 1 < depth ? [`deep-node:${level}`] : [];
		definitions.push({ id, kind: 'group_definition', name: id, node_ids: nodeIds });
		if (nodeIds.length) nodes.push({
			id: nodeIds[0], kind: 'group', name: nodeIds[0], owner_definition_id: id,
			definition_id: `deep:${level + 1}`, transform_id: 0
		});
	}
	return {
		format: { name: 'BOM Engine Canonical', version: '3.0.0', schema: 'canonical-v3' },
		tags: [], materials: [], transforms: [identity], meshes: [], definitions, nodes
	};
}

function localZipEntry(archive: Uint8Array, name: string) {
	const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
	let endRecord = archive.length - 22;
	while (endRecord >= 0 && view.getUint32(endRecord, true) !== 0x06054b50) endRecord -= 1;
	if (endRecord < 0) throw new Error('ZIP end record not found.');
	const count = view.getUint16(endRecord + 10, true);
	let centralOffset = view.getUint32(endRecord + 16, true);
	for (let index = 0; index < count; index += 1) {
		if (view.getUint32(centralOffset, true) !== 0x02014b50) throw new Error('ZIP central entry not found.');
		const nameLength = view.getUint16(centralOffset + 28, true);
		const extraLength = view.getUint16(centralOffset + 30, true);
		const commentLength = view.getUint16(centralOffset + 32, true);
		const entryName = new TextDecoder().decode(archive.subarray(centralOffset + 46, centralOffset + 46 + nameLength));
		if (entryName === name) {
			const localOffset = view.getUint32(centralOffset + 42, true);
			const localNameLength = view.getUint16(localOffset + 26, true);
			const localExtraLength = view.getUint16(localOffset + 28, true);
			return {
				endRecord,
				centralOffset,
				localOffset,
				dataOffset: localOffset + 30 + localNameLength + localExtraLength,
				compressedSize: view.getUint32(centralOffset + 20, true),
				originalSize: view.getUint32(centralOffset + 24, true),
				crc: view.getUint32(centralOffset + 16, true)
			};
		}
		centralOffset += 46 + nameLength + extraLength + commentLength;
	}
	throw new Error(`ZIP entry ${name} not found.`);
}

function zipWithForgedLocalSize(archive: Uint8Array, name: string, dataDescriptor: boolean) {
	const entry = localZipEntry(archive, name);
	if (!dataDescriptor) {
		const result = archive.slice();
		const view = new DataView(result.buffer, result.byteOffset, result.byteLength);
		view.setUint32(entry.localOffset + 22, 1, true);
		return result;
	}
	const insertion = entry.dataOffset + entry.compressedSize;
	const result = new Uint8Array(archive.byteLength + 16);
	result.set(archive.subarray(0, insertion));
	const descriptor = new DataView(result.buffer, result.byteOffset + insertion, 16);
	descriptor.setUint32(0, 0x08074b50, true);
	descriptor.setUint32(4, entry.crc, true);
	descriptor.setUint32(8, entry.compressedSize, true);
	descriptor.setUint32(12, entry.originalSize, true);
	result.set(archive.subarray(insertion), insertion + 16);
	const view = new DataView(result.buffer, result.byteOffset, result.byteLength);
	view.setUint16(entry.localOffset + 6, view.getUint16(entry.localOffset + 6, true) | 8, true);
	view.setUint32(entry.localOffset + 14, 0, true);
	view.setUint32(entry.localOffset + 18, 0, true);
	view.setUint32(entry.localOffset + 22, 0, true);
	const shiftedCentralOffset = entry.centralOffset + 16;
	view.setUint16(shiftedCentralOffset + 8, view.getUint16(shiftedCentralOffset + 8, true) | 8, true);
	const shiftedEndRecord = entry.endRecord + 16;
	view.setUint32(shiftedEndRecord + 16, view.getUint32(shiftedEndRecord + 16, true) + 16, true);
	return result;
}

async function withParsedZipEntryNames<T>(run: (parsedNames: Set<string>) => Promise<T>): Promise<T> {
	const parsedNames = new Set<string>();
	const originalPush = Unzip.prototype.push;
	Unzip.prototype.push = function (chunk, final) {
		const unzip = this as Unzip;
		const previousOnFile = unzip.onfile;
		unzip.onfile = (file) => {
			parsedNames.add(file.name);
			previousOnFile(file);
		};
		return originalPush.call(unzip, chunk, final);
	};
	try {
		return await run(parsedNames);
	} finally {
		Unzip.prototype.push = originalPush;
	}
}

describe('Benchmark historical engine adapters', () => {
	test('E1 renders tiered schema 2.0 through Benchmark-owned prepared geometry', async () => {
		const result = await importHistoricalModel('e1', e1Bytes(), 'sample.json', 'standard');
		expect(result.counts.faces).toBe(1);
		expect(result.counts.entities).toBeNull();
		expect(result.counts.instances).toBeNull();
		expect(result.diagnostics.limitations).toContain('E1 native entity and component instance counts are unavailable and are exported as N/A.');
		expect(result.preparedRuntimeScene.groups.reduce((sum, group) => sum + group.indices.length / 3, 0)).toBe(1);
		expect(result.preparedRuntimeScene.meshes[0].positions.slice(0, 3)).toEqual(new Float32Array([0, 0, 0]));
		expect(result.diagnostics.timings.totalMs).toBeGreaterThanOrEqual(0);
		expect(result.diagnostics.timings.parseDecodeMs).toBeGreaterThanOrEqual(0);
		expect(result.diagnostics.timings.adaptationMs).toBeGreaterThanOrEqual(0);
	});

	test('E2 preserves canonical instance transforms and uses the historical profile', async () => {
		const json = new TextEncoder().encode(JSON.stringify(e2Document()));
			const result = await importHistoricalModel('e2', json, 'sample.json', 'canonical');
			expect(result.diagnostics.sourceProfile).toBe('canonical');
			expect(result.counts.faces).toBe(2);
		expect(result.counts.instances).toBe(2);
		const positionBuffer = result.preparedRuntimeScene.meshes[0].positions;
		expect(Math.max(...positionBuffer)).toBe(3);
	});

	test('E2 accepts bounded gzip input based on content rather than extension', async () => {
		const gzip = new Uint8Array(await new Response(new Blob([JSON.stringify(e2Document())]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
		const result = await importHistoricalModel('e2', gzip, 'not-a-gzip-name.json', 'canonical');
		expect(result.counts.instances).toBe(2);
	});

	test('E2 rejects expanded entity budgets before copying repeated definition geometry', () => {
		const convertWithLimits = canonicalV3ToLegacyBom as unknown as (value: unknown, limits: { maxExpandedEntities: number; maxExpandedVertices: number }) => unknown;
		expect(() => convertWithLimits(amplificationE2Document(10), { maxExpandedEntities: 500, maxExpandedVertices: 1000 })).toThrow(/expanded entity budget/);
	});

	test('E2 rejects excessive definition depth during graph validation', () => {
		expect(validateCanonicalV3(deepCanonicalDocument(82)).join('; ')).toMatch(/definition graph exceeds 80 levels/);
	});

	test('E1 rejects a different historical schema rather than guessing a fallback', async () => {
		const invalid = new TextEncoder().encode(JSON.stringify({ schema_version: '2.1', export_level: 'standard', entities: [] }));
		await expect(importHistoricalModel('e1', invalid, 'sample.json', 'standard')).rejects.toThrow(/schema 2\.0/);
	});

	test('E1 Evolution 2.2 loads Exact geometry, scenes, and clip planes directly', async () => {
		const bytes = strToU8(JSON.stringify(evolutionE1Fixture('exact')));
		const result = await importHistoricalModel('e1', bytes, 'modern-e1.json', 'exact');
		expect(result.diagnostics.sourceProfile).toBe('exact');
		expect(result.diagnostics.solidPreparationPasses).toBe(1);
		expect(result.counts.faces).toBe(1);
		expect(result.scenes.map((scene) => scene.id)).toEqual(['scene:fixture']);
		expect(result.activeSceneId).toBe('scene:fixture');
		expect(result.clipPlanes).toHaveLength(1);
		expect(result.preparedRuntimeScene.groups[0].batchPositions?.slice(0, 9)).toEqual(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, -1]));
	});

	test('E2 Evolution 3.1 bypasses legacy conversion and preserves current scenes', async () => {
		const bytes = strToU8(JSON.stringify(evolutionCanonicalFixture('research')));
		const result = await importHistoricalModel('e2', bytes, 'modern-e2.json', 'research');
		expect(result.diagnostics.sourceProfile).toBe('research');
		expect(result.diagnostics.solidPreparationPasses).toBe(1);
		expect(result.counts.instances).toBe(1);
		expect(result.scenes).toHaveLength(1);
		expect(result.clipPlanes[0].originM[0]).toBe(0);
		expect(result.clipPlanes[0].originM[1]).toBe(0.25);
		expect(result.clipPlanes[0].originM[2]).toBeCloseTo(0);
		expect(result.preparedRuntimeScene.groups[0].occurrenceHandles).toEqual(['node:root/node:a']);
	});

	test('E3 Evolution 1.1 is version-sniffed from a file-only CleanPKG and decoded as Float64 sections', async () => {
		const result = await importHistoricalModel('e3', evolutionE3Fixture('visual'), 'modern-e3.cleanpkg', 'cleanpkg');
		expect(result.diagnostics.sourceProfile).toBe('visual');
		expect(result.diagnostics.solidPreparationPasses).toBe(1);
		expect(result.counts.faces).toBe(1);
		expect(result.counts.instances).toBe(1);
		expect(result.scenes).toHaveLength(1);
		expect(result.clipPlanes).toHaveLength(1);
		expect(result.preparedRuntimeScene.groups[0].indices.length).toBe(3);
	});

	for (const profile of ['visual', 'research', 'exact'] as const) {
		for (const engine of ['e1', 'e2', 'e3'] as const) {
			test(`${engine.toUpperCase()} Evolution ${profile} preserves profile, texture appearance, scene and clip state`, async () => {
				const bytes = engine === 'e1'
					? strToU8(JSON.stringify(evolutionE1Fixture(profile)))
					: engine === 'e2'
						? strToU8(JSON.stringify(evolutionCanonicalFixture(profile)))
						: evolutionE3Fixture(profile);
				const result = await importHistoricalModel(engine, bytes, `modern-${engine}.data`, profile);
				expect(result.diagnostics.sourceProfile).toBe(profile);
				expect(result.appearance.assets).toHaveLength(1);
				expect(result.appearance.assets[0].path).toBe('assets/tex-fixture.png');
				expect(result.appearance.materials).toHaveLength(1);
				expect(result.appearance.materials[0].baseColorRgba).toEqual([12, 34, 56, 128]);
				expect(result.appearance.materials[0].opacity).toBe(0.5);
				expect(result.appearance.materials[0].textureAsset).toBe('assets/tex-fixture.png');
				expect(result.scenes.map((scene) => scene.id)).toEqual(['scene:fixture']);
				expect(result.activeSceneId).toBe('scene:fixture');
				expect(result.clipPlanes).toHaveLength(1);
				expect(result.diagnostics.timings.totalMs).toBeGreaterThanOrEqual(0);
				expect(result.diagnostics.timings.parseDecodeMs).toBeGreaterThanOrEqual(0);
				expect(result.diagnostics.timings.adaptationMs).toBeGreaterThanOrEqual(0);
			});
		}
	}

	test('E3 rejects a generic ZIP that does not contain a CleanPKG manifest', async () => {
		const genericZip = strToU8('not-a-real-archive');
		await expect(importHistoricalModel('e3', genericZip, 'looks.cleanpkg', 'cleanpkg')).rejects.toThrow(/CleanPKG|ZIP/);
	});

		test('E3 prepares synthetic CleanPKG triangles with Rooms analysis disabled', async () => {
			const result = await importHistoricalModel('e3', bytesFor('e3'), 'synthetic.cleanpkg', 'cleanpkg');
			expect(result.counts.faces).toBe(1);
			expect(result.counts.instances).toBe(1);
			expect(result.preparedRuntimeScene.groups.length).toBeGreaterThan(0);
			expect(result.diagnostics.limitations[0]).toContain('render-only');
			const cleanpkg = result.diagnostics.cleanpkg as Record<string, number>;
			expect(result.diagnostics.timings.parseDecodeMs).toBeCloseTo(
				cleanpkg.archiveReadMs + cleanpkg.manifestParseMs + cleanpkg.binaryDecodeMs,
				6
			);
			expect(result.diagnostics.timings.adaptationMs).toBeCloseTo(cleanpkg.scenePrepMs, 6);
		});

	test('E3 stops ZIP parsing immediately when the entry-count budget is exceeded', async () => {
		const archive = zipSync({
			'manifest.json': strToU8('{}'),
			'buffers.bin': new Uint8Array(),
			...Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`ignored/member-${index}.bin`, strToU8('x')]))
		});
		const loader = new CleanPackageLoader();
		const loadWithLimits = loader.load as unknown as (this: CleanPackageLoader, buffer: Uint8Array, fileName: string, options: { limits: { maxEntryCount: number; maxEntryUncompressedBytes: number; maxTotalUncompressedBytes: number } }) => Promise<unknown>;
		const parsedNames = await withParsedZipEntryNames(async (names) => {
			await expect(loadWithLimits.call(loader, archive, 'bounded.cleanpkg', { limits: { maxEntryCount: 2, maxEntryUncompressedBytes: 2048, maxTotalUncompressedBytes: 4096 } })).rejects.toThrow(/entry count exceeds/i);
			return names;
		});
		expect([...parsedNames]).toEqual(['manifest.json', 'buffers.bin', 'ignored/member-0.bin']);
	});

	test('E3 stops ZIP parsing when a retained entry exceeds its declared byte budget', async () => {
		const archive = zipSync({
			'manifest.json': strToU8('{}'),
			'buffers.bin': new Uint8Array(),
			'assets/large.bin': strToU8('x'.repeat(4096)),
			'ignored/later.bin': strToU8('x')
		});
		const loader = new CleanPackageLoader();
		const loadWithLimits = loader.load as unknown as (this: CleanPackageLoader, buffer: Uint8Array, fileName: string, options: { limits: { maxEntryCount: number; maxEntryUncompressedBytes: number; maxTotalUncompressedBytes: number } }) => Promise<unknown>;
		const parsedNames = await withParsedZipEntryNames(async (names) => {
			await expect(loadWithLimits.call(loader, archive, 'bounded.cleanpkg', { limits: { maxEntryCount: 32, maxEntryUncompressedBytes: 2048, maxTotalUncompressedBytes: 4096 } })).rejects.toThrow(/uncompressed entry limit/i);
			return names;
		});
		expect([...parsedNames]).toEqual(['manifest.json', 'buffers.bin', 'assets/large.bin']);
	});

	test('E3 enforces actual uncompressed archive budgets before retaining entries', async () => {
		const entries = unzipSync(bytesFor('e3'));
		entries['assets/padding.bin'] = strToU8('x'.repeat(4096));
		const archive = zipSync(entries);
		const loader = new CleanPackageLoader();
		const loadWithLimits = loader.load as unknown as (this: CleanPackageLoader, buffer: Uint8Array, fileName: string, options: { limits: { maxEntryCount: number; maxEntryUncompressedBytes: number; maxTotalUncompressedBytes: number } }) => unknown;
		await expect(loadWithLimits.call(loader, archive, 'bounded.cleanpkg', { limits: { maxEntryCount: 32, maxEntryUncompressedBytes: 2048, maxTotalUncompressedBytes: 4096 } })).rejects.toThrow(/uncompressed|expanded|entry limit/i);
	});

	test('E3 accepts oversized unretained ZIP members outside the expanded-size budget', async () => {
		const entries = unzipSync(bytesFor('e3'));
		entries['ignored/padding.bin'] = strToU8('x'.repeat(4096));
		const archive = zipSync(entries);
		const loader = new CleanPackageLoader();
		const loadWithLimits = loader.load as unknown as (this: CleanPackageLoader, buffer: Uint8Array, fileName: string, options: { limits: { maxEntryCount: number; maxEntryUncompressedBytes: number; maxTotalUncompressedBytes: number } }) => Promise<unknown>;
		await expect(loadWithLimits.call(loader, archive, 'bounded.cleanpkg', { limits: { maxEntryCount: 32, maxEntryUncompressedBytes: 2048, maxTotalUncompressedBytes: 4096 } })).resolves.toBeDefined();
	});

	test('E3 checks unsafe unretained paths before excluding members from size budgets', async () => {
		const entries = unzipSync(bytesFor('e3'));
		entries['ignored/../padding.bin'] = strToU8('x'.repeat(4096));
		const archive = zipSync(entries);
		const loader = new CleanPackageLoader();
		const loadWithLimits = loader.load as unknown as (this: CleanPackageLoader, buffer: Uint8Array, fileName: string, options: { limits: { maxEntryCount: number; maxEntryUncompressedBytes: number; maxTotalUncompressedBytes: number } }) => Promise<unknown>;
		await expect(loadWithLimits.call(loader, archive, 'bounded.cleanpkg', { limits: { maxEntryCount: 32, maxEntryUncompressedBytes: 2048, maxTotalUncompressedBytes: 4096 } })).rejects.toThrow(/path traversal/i);
	});

	test('E3 supplies compressed member bytes in bounded pull-sized chunks', async () => {
		const chunks = [Uint8Array.from({ length: 300 }, (_, index) => index % 256), Uint8Array.from([7, 8, 9])];
		const reader = createBoundedDeflateInputStream(chunks).getReader();
		const sizes: number[] = [];
		const received: number[] = [];
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			sizes.push(value.byteLength);
			received.push(...value);
		}
		expect(Math.max(...sizes)).toBeLessThanOrEqual(64);
		expect(received).toEqual([...chunks[0], ...chunks[1]]);
	});

	test('E3 bounds deflate output when local sizes are false or deferred by a data descriptor', async () => {
		const entries = unzipSync(bytesFor('e3'));
		entries['assets/padding.bin'] = strToU8('x'.repeat(4096));
		const archive = zipSync(entries);
		const loader = new CleanPackageLoader();
		const loadWithLimits = loader.load as unknown as (this: CleanPackageLoader, buffer: Uint8Array, fileName: string, options: { limits: { maxEntryCount: number; maxEntryUncompressedBytes: number; maxTotalUncompressedBytes: number } }) => Promise<unknown>;
		const limits = { limits: { maxEntryCount: 32, maxEntryUncompressedBytes: 2048, maxTotalUncompressedBytes: 4096 } };
		for (const forged of [zipWithForgedLocalSize(archive, 'assets/padding.bin', false), zipWithForgedLocalSize(archive, 'assets/padding.bin', true)]) {
			await expect(loadWithLimits.call(loader, forged, 'bounded.cleanpkg', limits)).rejects.toThrow(/uncompressed|expanded|entry limit/i);
		}
	});
});
