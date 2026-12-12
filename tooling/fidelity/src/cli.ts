import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareAabbs, compareImages } from './aabb';
import { readBomcInstances, readGlbInstances, readXktInstances, type ReadResult } from './readers';
import { buildSoup, soupBounds, type Vec3 } from './soup';
import { compareSurfaces } from './surface';

/**
 * fidelity run  --list artifacts.json --root <artifact root> --out <dir> [--families M01,M02] [--samples n]
 * fidelity pair --reference a.glb --candidate b --condition id [--samples n]   (one comparison, JSON on stdout)
 * fidelity csv  --list artifacts.json --out <dir>
 * Each pair runs in its own process so a failed or very large model cannot affect the next one. Finished receipts are reused only when
 * both hashes, the sample count and the tool source match.
 */
type Artifact = { familyId: string; condition: string; path: string; sha256: string };
type Receipt = {
	schema: 'sibambo-fidelity-v1'; familyId: string; condition: string; status: 'PASS' | 'NOT_RUN'; reason: string | null;
	reference: Artifact | null; candidate: Artifact; samples: number; toolSha256: string; result: PairResult | null;
};
type PairResult = Awaited<ReturnType<typeof pair>>;

const REFERENCE = 'glb-standard';
/** AABB matching needs the glTF material names and primitive partition; XKT and BOMC store neither in a comparable form. */
const AABB_CONDITIONS = new Set(['glb-meshopt', 'glb-meshopt-gt', 'glb-draco']);
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
/** Identity of this tool: its source files, independent of line endings. */
const toolSha256 = createHash('sha256').update(readdirSync(import.meta.dir).sort().map((name) => `${name}\n${readFileSync(join(import.meta.dir, name), 'utf8').replaceAll('\r\n', '\n')}`).join('\n')).digest('hex');

function read(condition: string, bytes: Uint8Array): Promise<ReadResult> | ReadResult {
	if (condition.startsWith('glb-')) return readGlbInstances(bytes);
	if (condition === 'xkt') return readXktInstances(bytes);
	if (condition.startsWith('bomc-')) return readBomcInstances(bytes);
	throw new Error(`No reader for condition ${condition}.`);
}

async function pair(referencePath: string, candidatePath: string, condition: string, samples: number) {
	const started = performance.now();
	const referenceBytes = readFileSync(referencePath), candidateBytes = readFileSync(candidatePath);
	const hashes = { reference: sha256(referenceBytes), candidate: sha256(candidateBytes) };
	const reference = await readGlbInstances(referenceBytes);
	const candidate = await read(condition, candidateBytes);
	const aabb = AABB_CONDITIONS.has(condition) ? compareAabbs(reference.instances, candidate.instances) : null;
	const images = reference.imageHashes && candidate.imageHashes ? compareImages(reference.imageHashes, candidate.imageHashes) : null;
	const { min, max } = soupBounds(buildSoup(reference.instances, [0, 0, 0]));
	const origin = [0, 1, 2].map((a) => (min[a] + max[a]) / 2) as Vec3;
	const a = buildSoup(reference.instances, origin);
	reference.instances.length = 0;
	const b = buildSoup(candidate.instances, origin);
	candidate.instances.length = 0;
	const surface = compareSurfaces(a, b, samples);
	return {
		hashes, aabb, images, surface, bounds: { reference: { min, max }, candidate: soupBounds(b) },
		triangles: { reference: a.count, candidate: b.count }, skippedNonFinite: { reference: a.skippedNonFinite, candidate: b.skippedNonFinite },
		nonTrianglePrimitives: { reference: reference.nonTrianglePrimitives, candidate: candidate.nonTrianglePrimitives }, notes: { reference: reference.notes, candidate: candidate.notes },
		/** Coordinates are rounded to Float32 around the scene centre, so differences below this are not meaningful. */
		resolution: Math.max(...max.map((v, i) => (v - min[i]) / 2)) * 2 ** -24, durationMs: performance.now() - started, peakRssBytes: process.resourceUsage().maxRSS * 1024
	};
}

const args = process.argv.slice(2);
const option = (name: string, fallback?: string) => { const i = args.indexOf(`--${name}`); const v = i >= 0 ? args[i + 1] : fallback; if (v === undefined) throw new Error(`Missing --${name}.`); return v; };
const receiptPath = (out: string, item: Artifact) => join(out, 'receipts', `${item.familyId}-${item.condition}.json`);
const load = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

async function run() {
	const list = load(option('list')) as Artifact[], root = option('root'), out = option('out'), samples = Number(option('samples', '1000000'));
	const families = option('families', '').split(',').filter(Boolean);
	mkdirSync(join(out, 'receipts'), { recursive: true });
	for (const candidate of list) {
		if (candidate.condition === REFERENCE || (families.length && !families.includes(candidate.familyId))) continue;
		const reference = list.find((item) => item.familyId === candidate.familyId && item.condition === REFERENCE) ?? null;
		const path = receiptPath(out, candidate);
		if (existsSync(path)) {
			const old = load(path) as Receipt;
			if (old.status === 'PASS' && old.samples === samples && old.toolSha256 === toolSha256 && old.candidate.sha256 === candidate.sha256 && old.reference?.sha256 === reference?.sha256) continue;
		}
		const receipt: Receipt = { schema: 'sibambo-fidelity-v1', familyId: candidate.familyId, condition: candidate.condition, status: 'NOT_RUN', reason: null, reference, candidate, samples, toolSha256, result: null };
		if (!reference) receipt.reason = 'No glb-standard reference.';
		else {
			const child = Bun.spawnSync([process.execPath, import.meta.path, 'pair', '--reference', join(root, reference.path), '--candidate', join(root, candidate.path), '--condition', candidate.condition, '--samples', String(samples)], { stdout: 'pipe', stderr: 'pipe' });
			if (child.exitCode !== 0) receipt.reason = `Exit ${child.exitCode ?? child.signalCode}: ${child.stderr.toString().trim().slice(-600)}`;
			else {
				const result = JSON.parse(child.stdout.toString()) as PairResult;
				if (result.hashes.reference !== reference.sha256 || result.hashes.candidate !== candidate.sha256) receipt.reason = 'Artifact hash does not match the list.';
				else { receipt.status = 'PASS'; receipt.result = result; }
			}
		}
		writeFileSync(`${path}.tmp`, JSON.stringify(receipt, null, 1));
		renameSync(`${path}.tmp`, path);
		const s = receipt.result?.surface;
		console.log(new Date().toISOString(), candidate.familyId, candidate.condition, receipt.status, s ? `hausdorff=${s.hausdorff.toExponential(2)} chamfer=${s.chamfer.toExponential(2)} ${Math.round((receipt.result!.durationMs) / 1000)}s rss=${Math.round(receipt.result!.peakRssBytes / 2 ** 20)}MiB` : receipt.reason);
	}
}

function csv() {
	const list = load(option('list')) as Artifact[], out = option('out');
	const header = ['family', 'condition', 'status', 'reason', 'reference_triangles', 'candidate_triangles', 'diagonal_m', 'hausdorff_m', 'chamfer_m', 'hausdorff_rel', 'chamfer_rel', 'c2r_mean_m', 'c2r_p99_m', 'c2r_max_m', 'r2c_mean_m', 'r2c_p99_m', 'r2c_max_m', 'c2r_within_1mm', 'r2c_within_1mm', 'reference_area_m2', 'candidate_area_m2', 'aabb_status', 'aabb_matched', 'aabb_unmatched', 'aabb_median_m', 'aabb_p99_m', 'aabb_max_m', 'aabb_median_rel', 'aabb_p99_rel', 'aabb_max_rel', 'global_bounds_diff_m', 'images_reference', 'images_candidate', 'images_identical', 'notes'];
	const rows = list.filter((item) => item.condition !== REFERENCE).map((item) => {
		const path = receiptPath(out, item);
		const receipt = existsSync(path) ? (load(path) as Receipt) : null;
		const r = receipt?.result, s = r?.surface, a = r?.aabb;
		return [item.familyId, item.condition, receipt?.status ?? 'NOT_RUN', receipt ? receipt.reason ?? '' : 'No receipt.', r?.triangles.reference, r?.triangles.candidate, s?.referenceDiagonal, s?.hausdorff, s?.chamfer, s?.hausdorffRelative, s?.chamferRelative,
			s?.candidateToReference.mean, s?.candidateToReference.p99, s?.candidateToReference.max, s?.referenceToCandidate.mean, s?.referenceToCandidate.p99, s?.referenceToCandidate.max, s?.candidateToReference.within1mm, s?.referenceToCandidate.within1mm, s?.referenceArea, s?.candidateArea,
			a ? 'PASS' : AABB_CONDITIONS.has(item.condition) ? 'NOT_RUN' : 'NOT_RUN: no comparable material names or primitive partition', a?.matched, a?.unmatched, a?.absolute?.median, a?.absolute?.p99, a?.absolute?.max, a?.relativeToExtent?.median, a?.relativeToExtent?.p99, a?.relativeToExtent?.max, a?.globalBoundsMaxDifference, r?.images?.reference, r?.images?.candidate, r?.images?.identical, r ? [...r.notes.reference.map((note) => `reference ${note}`), ...r.notes.candidate].join(' | ') : ''];
	});
	const cell = (value: unknown) => { const text = value === undefined || value === null ? '' : String(value); return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text; };
	writeFileSync(join(out, 'fidelity.csv'), [header, ...rows].map((row) => row.map(cell).join(',')).join('\n') + '\n');
	console.log(`fidelity.csv: ${rows.length} rows, ${rows.filter((row) => row[2] === 'PASS').length} PASS`);
}

if (args[0] === 'pair') process.stdout.write(JSON.stringify(await pair(option('reference'), option('candidate'), option('condition'), Number(option('samples', '1000000')))));
else if (args[0] === 'run') await run();
else if (args[0] === 'csv') csv();
else throw new Error('Usage: cli.ts run|pair|csv');
