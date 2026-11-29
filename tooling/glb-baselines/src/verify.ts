import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { compareGeometry, summarizeGeometry, type GeometryComparison } from './geometry';
import { DRACO_EXTENSION, GlbError, MESHOPT_EXTENSION, QUANTIZATION_EXTENSION, readGlb, type GlbSummary } from './glb';
import { sha256Hex } from './hash';
import { CONDITION_IDS, type Condition, type ConditionId, type Manifest, type Status } from './manifest';
import { RESEARCH_MESHOPT_ID } from './meshopt-recipe';
import { validateResearchMeshopt } from './research-meshopt';

export type FileCheck = { familyId: string; condition: ConditionId | 'xkt'; status: Status; reason: string; measured?: GeometryComparison };

const BOMC_MAGIC = [0x42, 0x4f, 0x4d, 0x43];

/**
 * Re-hashes every artifact the manifest claims as PASS against files under `root`. A claimed PASS without a matching file is
 * FAIL; without a `root` nothing is checked and every row is NOT_RUN. With `measure`, derivatives are decoded and compared to
 * their parent Standard GLB so a recorded decodedGeometry gate can be cross-checked against the actual files.
 */
export async function verifyFiles(manifest: Manifest, root: string | null, measure = false): Promise<FileCheck[]> {
	const checks: FileCheck[] = [];
	const base = root ? resolve(root) : null;
	for (const family of manifest.families) {
		let standardBytes: Uint8Array | null = null;
		let standardSummary: GlbSummary | null = null;
		const entries: Array<[FileCheck['condition'], Condition]> = CONDITION_IDS.map((id) => [id, family.conditions[id]]);
		if (family.externalComparators?.xkt) entries.push(['xkt', family.externalComparators.xkt]);
		for (const [id, condition] of entries) {
			const push = (status: Status, reason: string, measured?: GeometryComparison) => checks.push({ familyId: family.familyId, condition: id, status, reason, measured });
			if (condition.status !== 'PASS' || !condition.artifact) { push('NOT_RUN', `Condition is ${condition.status}.`); continue; }
			if (!base) { push('NOT_RUN', 'No artifact root supplied; files were not checked.'); continue; }
			const path = resolve(join(base, condition.artifact.fileName));
			if (path !== base && !path.startsWith(base + sep)) { push('FAIL', 'Artifact path escapes the artifact root.'); continue; }
			if (!existsSync(path)) { push('FAIL', 'Claimed PASS artifact is missing from the artifact root.'); continue; }
			const bytes = new Uint8Array(readFileSync(path));
			if (bytes.byteLength !== condition.artifact.bytes) { push('FAIL', `Byte count differs: manifest ${condition.artifact.bytes}, file ${bytes.byteLength}.`); continue; }
			if (sha256Hex(bytes) !== condition.artifact.sha256) { push('FAIL', 'SHA-256 differs from the manifest.'); continue; }
			if (id === 'xkt') {
				if (!standardSummary || condition.lineage?.parentSha256 !== standardSummary.sha256) {
					push('FAIL', 'XKT requires the verified Standard parent.');
					continue;
				}
				const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
				const isXkt12 = bytes.length >= 8 && header.getUint32(0, true) === 0x8000000c;
				const elements = isXkt12 ? header.getUint32(4, true) : 0;
				if (elements < 3 || elements > Math.floor((bytes.length - 8) / 4)) {
					push('FAIL', 'Invalid compressed XKT v12 header.');
					continue;
				}
				let end = 8 + elements * 4;
				for (let i = 0; i < elements && end <= bytes.length; i += 1) end += header.getUint32(8 + i * 4, true);
				if (end !== bytes.length) {
					push('FAIL', 'XKT element sizes do not match the file length.');
					continue;
				}
				push('PASS', 'Hash and XKT v12 header match; bound to the verified Standard GLB.');
				continue;
			}
			if (condition.format === 'bomc-1.2') {
				push(BOMC_MAGIC.every((value, index) => bytes[index] === value) ? 'PASS' : 'FAIL', BOMC_MAGIC.every((value, index) => bytes[index] === value) ? 'Hash and BOMC magic match.' : 'File does not start with the BOMC magic.');
				continue;
			}
			try {
				const layout = readGlb(bytes);
				const { summary } = layout;
				const compressed = [MESHOPT_EXTENSION, DRACO_EXTENSION, QUANTIZATION_EXTENSION].filter((name) => summary.extensionsUsed.includes(name));
				if (id === 'glb-standard') {
					if (compressed.length) { push('FAIL', `Standard GLB uses ${compressed.join(', ')}.`); continue; }
					standardBytes = bytes;
					standardSummary = summary;
					push('PASS', 'Hash matches and the Standard GLB is an uncompressed, unquantized, valid container.');
					continue;
				}
				const recorded = [...(condition.compression?.extensionsObserved ?? [])].sort();
				if (JSON.stringify(recorded) !== JSON.stringify([...summary.extensionsUsed].sort())) { push('FAIL', 'Recorded extensionsObserved differ from the extensions declared in the file.'); continue; }
				if (id === 'glb-meshopt' && condition.compression?.recipeId === RESEARCH_MESHOPT_ID) {
					if (!standardSummary || !standardBytes || condition.lineage?.parentSha256 !== standardSummary.sha256) {
						push('FAIL', 'Research Meshopt requires the verified Standard parent.');
						continue;
					}
					const { geometry, payload } = await validateResearchMeshopt(bytes, layout, standardSummary);
					push('PASS', `Hash and profile match. Decoded ${payload.compressedViews} Meshopt views (${payload.encodedBytes} encoded bytes).`,
						measure ? compareGeometry(await summarizeGeometry(standardBytes), geometry) : undefined);
				} else if (measure && standardBytes) push('PASS', 'Hash matches, extensions match, geometry measured against the Standard GLB.', compareGeometry(await summarizeGeometry(standardBytes), await summarizeGeometry(bytes)));
				else push('PASS', 'Hash matches and the extensions agree with the manifest.');
			} catch (error) {
				push('FAIL', `GLB rejected (${error instanceof GlbError ? error.code : 'error'}): ${(error as Error).message}`);
			}
		}
	}
	return checks;
}
