/**
 * SIB-R1-SIMPLE-UI-01 owner-acceptance matrix.
 *
 * Reads a Benchmark History JSON export (sibambo-research-dataset-v1) and reports, for each required
 * engine/profile cell, which automatically checkable gates PASS, FAIL or are NOT_RUN. It never infers
 * native-producer or architect acceptance: those come only from an explicit attestations file written by the owner.
 *
 *   bun tooling/research/acceptance-matrix.ts <export.json> [--attestations <file.json>] [--out <dir>]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type Status = 'PASS' | 'FAIL' | 'NOT_RUN';
export type Check = { status: Status; detail: string };
export type Attestation = { nativeProducer?: boolean; architectVerdict?: 'accepted' | 'rejected'; reviewer?: string };
export type Cell = { engine: 'e2' | 'e3' | 'e4'; profile: 'exact' | 'visual' };
export type CellReport = Cell & { key: string; runId: string | null; checks: Record<string, Check>; overall: Status };
export type AcceptanceReport = { schema: 'sibambo-simple-ui-acceptance-v1'; cells: CellReport[]; overall: Status };

export const REQUIRED_CELLS: Cell[] = (['e2', 'e3', 'e4'] as const).flatMap((engine) => (['exact', 'visual'] as const).map((profile) => ({ engine, profile })));
const CHECKS = ['rendererReady', 'provenanceMatched', 'sourceBound', 'visualNotes', 'exactVisualPair', 'materialV2', 'nativeProducer', 'architectVerdict'] as const;
const CAMERA_EPSILON = 1e-4;

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => value !== null && typeof value === 'object' && !Array.isArray(value);
const notRun = (detail: string): Check => ({ status: 'NOT_RUN', detail });
const pass = (detail: string): Check => ({ status: 'PASS', detail });
const fail = (detail: string): Check => ({ status: 'FAIL', detail });

function profileOf(run: Json): string {
	if (typeof run.producerProfile === 'string') return run.producerProfile;
	return run.engine === 'e4' && typeof run.profile === 'string' ? run.profile : 'UNKNOWN';
}

function evidence(run: Json): Json {
	const diagnostics = isRecord(run.diagnostics) ? run.diagnostics : {};
	return isRecord(diagnostics.simpleBenchmark) ? diagnostics.simpleBenchmark : {};
}

function sourceSha(run: Json): string | null {
	const original = evidence(run).original;
	if (isRecord(original) && evidence(run).sourceBinding !== 'NOT_RUN' && typeof original.sha256 === 'string') return original.sha256;
	const model = isRecord(run.provenance) && isRecord(run.provenance.model) ? run.provenance.model : null;
	return typeof model?.sourceSha256 === 'string' ? model.sourceSha256 : null;
}

function sceneId(run: Json): string | null {
	const diagnostics = isRecord(run.diagnostics) ? run.diagnostics : {};
	return typeof diagnostics.activeSceneId === 'string' ? diagnostics.activeSceneId : null;
}

function camera(run: Json): number[] | null {
	const value = isRecord(run.renderer) && isRecord(run.renderer.camera) ? run.renderer.camera : null;
	const position = isRecord(value?.position) ? value.position : null;
	const target = isRecord(value?.target) ? value.target : null;
	if (!position || !target) return null;
	const numbers = [position.x, position.y, position.z, target.x, target.y, target.z];
	return numbers.every((item) => typeof item === 'number' && Number.isFinite(item)) ? numbers as number[] : null;
}

function pairCheck(exact: Json | undefined, visual: Json | undefined): Check {
	if (!exact || !visual) return notRun('Both an Exact and a Visual run are required.');
	const a = sourceSha(exact);
	const b = sourceSha(visual);
	if (!a || !b) return notRun('A verified source SHA-256 is missing on at least one run.');
	if (a !== b) return fail('Exact and Visual runs are bound to different sources.');
	if (sceneId(exact) !== sceneId(visual)) return fail('Exact and Visual runs used different active scenes.');
	const first = camera(exact);
	const second = camera(visual);
	if (!first || !second) return notRun('Camera position and target were not recorded on both runs.');
	return first.every((value, index) => Math.abs(value - second[index]) <= CAMERA_EPSILON)
		? pass('Same source, scene and camera.') : fail('Camera position or target differs between the runs.');
}

function latest(runs: Json[]): Json | undefined {
	const ready = runs.filter((run) => run.status === 'ready' && isRecord(run.renderer) && run.renderer.ready === true);
	const pool = ready.length ? ready : runs;
	return [...pool].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
}

/** Best Exact/Visual pair for one engine: the first source-bound pair whose scene and camera agree; otherwise the latest of each. */
function bestPair(exact: Json[], visual: Json[]): [Json | undefined, Json | undefined] {
	for (const a of exact) for (const b of visual) if (pairCheck(a, b).status === 'PASS') return [a, b];
	return [latest(exact), latest(visual)];
}

export function evaluateAcceptance(input: unknown, attestations: Record<string, Attestation> = {}): AcceptanceReport {
	if (!isRecord(input) || input.schema !== 'sibambo-research-dataset-v1' || !Array.isArray(input.runs)) {
		throw new Error('Input is not a sibambo-research-dataset-v1 export.');
	}
	const runs = input.runs.filter(isRecord);
	const cells = REQUIRED_CELLS.map((cell): CellReport => {
		const key = `${cell.engine}:${cell.profile}`;
		const forCell = (profile: string) => runs.filter((run) => run.engine === cell.engine && profileOf(run) === profile);
		const [exactRun, visualRun] = bestPair(forCell('exact'), forCell('visual'));
		const run = cell.profile === 'exact' ? exactRun : visualRun;
		const attest = attestations[key];
		const checks: Record<string, Check> = {};
		if (!run) {
			for (const name of CHECKS) checks[name] = notRun('No saved run for this engine and profile.');
		} else {
			const ready = run.status === 'ready' && isRecord(run.renderer) && run.renderer.ready === true;
			checks.rendererReady = ready ? pass('Renderer reached the settled frame.') : fail('The run did not reach a ready renderer state.');
			checks.provenanceMatched = run.evidenceLevel === 'provenance-matched' && run.provenance !== null
				? pass('Hash-bound provenance matched.') : fail('File-only evidence is not producer provenance.');
			const binding = evidence(run).sourceBinding;
			const measurements = isRecord(run.measurements) ? run.measurements : {};
			checks.sourceBound = binding && binding !== 'NOT_RUN' && typeof measurements.sizeReductionPercent === 'number'
				? pass(`Original bound via ${String(binding)}; reduction computed.`) : fail('Original SKP is unbound; size reduction is NOT_RUN.');
			const review = isRecord(evidence(run).review) ? evidence(run).review as Json : {};
			checks.visualNotes = typeof review.notes === 'string' && review.notes.trim() ? pass('Visual notes recorded.') : notRun('No visual notes recorded.');
			checks.exactVisualPair = pairCheck(exactRun, visualRun);
			if (cell.engine === 'e4') {
				const diagnostics = isRecord(run.diagnostics) && isRecord(run.diagnostics.sourceFormat) ? run.diagnostics.sourceFormat : {};
				const section = isRecord(diagnostics.semanticMaterials) ? diagnostics.semanticMaterials.sectionVersion : undefined;
				checks.materialV2 = section === 2 ? pass('BOMC material section v2 was decoded.')
					: notRun('Material section v2 was not decoded by this build (v1-only reader or not recorded).');
			} else checks.materialV2 = notRun('Not applicable to this engine.');
			checks.nativeProducer = attest?.nativeProducer === true ? pass(`Owner attests a native producer export${attest.reviewer ? ` (${attest.reviewer})` : ''}.`)
				: attest?.nativeProducer === false ? fail('Owner attests the artifact is not a native producer export.') : notRun('No owner attestation.');
			checks.architectVerdict = attest?.architectVerdict === 'accepted' ? pass('Architect accepted the appearance.')
				: attest?.architectVerdict === 'rejected' ? fail('Architect rejected the appearance.') : notRun('No architect verdict attested.');
		}
		const statuses = Object.entries(checks).filter(([name]) => cell.engine === 'e4' || name !== 'materialV2').map(([, check]) => check.status);
		const overall: Status = statuses.includes('FAIL') ? 'FAIL' : statuses.includes('NOT_RUN') ? 'NOT_RUN' : 'PASS';
		return { ...cell, key, runId: typeof run?.id === 'string' ? run.id : null, checks, overall };
	});
	const overall: Status = cells.some((cell) => cell.overall === 'FAIL') ? 'FAIL' : cells.some((cell) => cell.overall === 'NOT_RUN') ? 'NOT_RUN' : 'PASS';
	return { schema: 'sibambo-simple-ui-acceptance-v1', cells, overall };
}

export function acceptanceCsv(report: AcceptanceReport): string {
	const cell = (value: string) => `"${(/^[\s\u0000-\u001f]*[=+\-@]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
	const rows = [['cell', 'runId', 'check', 'status', 'detail']];
	for (const item of report.cells) {
		rows.push([item.key, item.runId ?? 'NOT_RUN', 'overall', item.overall, '']);
		for (const [name, check] of Object.entries(item.checks)) rows.push([item.key, item.runId ?? 'NOT_RUN', name, check.status, check.detail]);
	}
	return rows.map((row) => row.map(cell).join(',')).join('\r\n');
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const take = (flag: string) => { const index = args.indexOf(flag); return index >= 0 ? args.splice(index, 2)[1] : undefined; };
	const attestationsPath = take('--attestations');
	const outDir = take('--out');
	const [exportPath] = args;
	if (!exportPath) { console.error('Usage: bun tooling/research/acceptance-matrix.ts <export.json> [--attestations <file>] [--out <dir>]'); process.exit(2); }
	const report = evaluateAcceptance(JSON.parse(readFileSync(exportPath, 'utf8')), attestationsPath ? JSON.parse(readFileSync(attestationsPath, 'utf8')) : {});
	for (const item of report.cells) console.log(`${item.overall.padEnd(7)} ${item.key}  run=${item.runId ?? 'NOT_RUN'}`);
	console.log(`OVERALL ${report.overall}`);
	if (outDir) {
		mkdirSync(outDir, { recursive: true });
		writeFileSync(join(outDir, 'acceptance-matrix.json'), JSON.stringify(report, null, 2));
		writeFileSync(join(outDir, 'acceptance-matrix.csv'), acceptanceCsv(report));
	}
	process.exit(report.overall === 'FAIL' ? 1 : 0);
}
