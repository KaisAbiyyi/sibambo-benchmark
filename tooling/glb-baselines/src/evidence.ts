import { toCsv } from './csv';
import { sha256Hex } from './hash';
import { CONDITION_IDS, GATE_IDS, MIN_TRIALS_PER_MODE, type Condition, type ConditionId, type GateId, type Manifest, type Status, type Trial } from './manifest';
import type { FileCheck } from './verify';

export const EVIDENCE_SCHEMA = 'sibambo-glb-baselines-evidence-v1';
type Summary = { n: number; median: number; min: number; max: number };
const summarize = (values: number[]): Summary | null => {
	if (!values.length) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	return { n: sorted.length, median: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2, min: sorted[0], max: sorted[sorted.length - 1] };
};

export type EvidenceRow = {
	familyId: string; condition: ConditionId | 'xkt' | 'sketchup-web'; format: string; profile: string; status: Status; reason: string | null;
	fileName: string | null; bytes: number | null; sha256: string | null;
	ratioToStandard: number | null; ratioToSourceSkp: number | null; extensionsObserved: string[] | null; effectiveOperations: string[] | null;
	gates: Record<GateId, Status>; gateReasons: Record<GateId, string | null>;
	loading: { coldTrials: number; warmTrials: number; meetsMinimumTrials: boolean; cold: Record<string, Summary | null>; warm: Record<string, Summary | null> };
	fileCheck: Status; fileCheckReason: string;
	fiveWayStatus: Status;
};
export type FamilyEvidence = { familyId: string; modelLabel: string; permission: string; source: Status; scene: Status; fiveWay: { status: Status; reason: string; passConditions: number; missing: ConditionId[] } };
export type Evidence = {
	schema: typeof EVIDENCE_SCHEMA; manifestSha256: string; corpusId: string; provisional: true;
	summary: { families: number; qualifiedFiveWay: number; qualifiedExtended?: number; conditionStatus: Record<Status, number>; gateStatus: Record<GateId, Record<Status, number>> };
	families: FamilyEvidence[]; rows: EvidenceRow[];
};

const zero = (): Record<Status, number> => ({ PASS: 0, FAIL: 0, NOT_RUN: 0 });

export function buildEvidence(manifest: Manifest, fileChecks: FileCheck[] = []): Evidence {
	const rows: EvidenceRow[] = [];
	const families: FamilyEvidence[] = [];
	const conditionStatus = zero();
	const gateStatus = Object.fromEntries(GATE_IDS.map((id) => [id, zero()])) as Record<GateId, Record<Status, number>>;
	let qualifiedExtended = 0;
	let haveComparators = false;
	for (const family of manifest.families) {
		const missing = CONDITION_IDS.filter((id) => family.conditions[id].status !== 'PASS');
		const failed = CONDITION_IDS.some((id) => family.conditions[id].status === 'FAIL');
		const synthetic = family.permission.status === 'public-synthetic';
		const fiveWay: FamilyEvidence['fiveWay'] = synthetic
			? { status: 'NOT_RUN', reason: 'Public synthetic fixture: validates the toolchain only and cannot qualify as a five-way corpus row.', passConditions: 5 - missing.length, missing }
			: family.source.status !== 'PASS' || family.scene.status !== 'PASS'
				? { status: failed ? 'FAIL' : 'NOT_RUN', reason: 'Source SKP identity and controlled scene must both be PASS.', passConditions: 5 - missing.length, missing }
				: missing.length
					? { status: failed ? 'FAIL' : 'NOT_RUN', reason: `Partial set: ${missing.join(', ')} not PASS.`, passConditions: 5 - missing.length, missing }
					: { status: 'PASS', reason: 'All five conditions have PASS artifacts bound to one source SKP and one scene.', passConditions: 5, missing: [] };
		families.push({ familyId: family.familyId, modelLabel: family.modelLabel, permission: family.permission.status, source: family.source.status, scene: family.scene.status, fiveWay });
		const standard = family.conditions['glb-standard'];
		type RowCondition = Pick<Condition, 'status' | 'reason' | 'artifact' | 'compression' | 'gates'> & { format: string; profile: string };
		const comparators = family.externalComparators;
		const conditions: Array<[EvidenceRow['condition'], RowCondition]> = CONDITION_IDS.map((id) => [id, family.conditions[id]]);
		if (comparators?.xkt) {
			conditions.push(['xkt', comparators.xkt]);
			if (fiveWay.status === 'PASS' && comparators.xkt.status === 'PASS') qualifiedExtended += 1;
		}
		if (comparators?.sketchupWeb) {
			const { status, reason, trials } = comparators.sketchupWeb;
			const gates = Object.fromEntries(GATE_IDS.map((id) => [id, { status: 'NOT_RUN', reason: 'No equivalent standalone comparator gate.' }])) as Condition['gates'];
			gates.loading = { status, reason, trials };
			conditions.push(['sketchup-web', { status, reason, format: 'sketchup-web', profile: 'product-native', artifact: null, compression: null, gates }]);
		}
		if (comparators) haveComparators = true;
		for (const [id, condition] of conditions) {
			conditionStatus[condition.status] += 1;
			for (const gate of GATE_IDS) gateStatus[gate][condition.gates[gate].status] += 1;
			const trials: Trial[] = condition.gates.loading.trials ?? [];
			const side = (mode: 'cold' | 'warm') => {
				const subset = trials.filter((trial) => trial.mode === mode);
				return { firstMeaningfulFrameMs: summarize(subset.map((trial) => trial.firstMeaningfulFrameMs)), fullyReadyMs: summarize(subset.map((trial) => trial.fullyReadyMs)) };
			};
			const cold = trials.filter((trial) => trial.mode === 'cold').length;
			const warm = trials.filter((trial) => trial.mode === 'warm').length;
			const check = fileChecks.find((item) => item.familyId === family.familyId && item.condition === id);
			rows.push({
				familyId: family.familyId, condition: id, format: condition.format, profile: condition.profile, status: condition.status, reason: condition.reason,
				fileName: condition.artifact?.fileName ?? null, bytes: condition.artifact?.bytes ?? null, sha256: condition.artifact?.sha256 ?? null,
				ratioToStandard: condition.artifact && standard.artifact ? condition.artifact.bytes / standard.artifact.bytes : null,
				ratioToSourceSkp: condition.artifact && family.source.skp ? condition.artifact.bytes / family.source.skp.bytes : null,
				extensionsObserved: condition.compression?.extensionsObserved ?? null, effectiveOperations: condition.compression?.effectiveOperations ?? null,
				gates: Object.fromEntries(GATE_IDS.map((gate) => [gate, condition.gates[gate].status])) as Record<GateId, Status>,
				gateReasons: Object.fromEntries(GATE_IDS.map((gate) => [gate, condition.gates[gate].reason])) as Record<GateId, string | null>,
				loading: { coldTrials: cold, warmTrials: warm, meetsMinimumTrials: cold >= MIN_TRIALS_PER_MODE && warm >= MIN_TRIALS_PER_MODE, cold: side('cold'), warm: side('warm') },
				fileCheck: check?.status ?? 'NOT_RUN', fileCheckReason: check?.reason ?? 'Files were not checked.', fiveWayStatus: fiveWay.status
			});
		}
	}
	return {
		schema: EVIDENCE_SCHEMA, manifestSha256: sha256Hex(JSON.stringify(manifest)), corpusId: manifest.corpus.id, provisional: true,
		summary: {
			families: manifest.families.length, qualifiedFiveWay: families.filter((item) => item.fiveWay.status === 'PASS').length,
			...(haveComparators ? { qualifiedExtended } : {}), conditionStatus, gateStatus
		},
		families, rows
	};
}

const median = (summary: Summary | null) => summary?.median ?? null;
export const EVIDENCE_CSV_HEADERS = [
	'familyId', 'condition', 'format', 'profile', 'status', 'reason', 'fileName', 'bytes', 'sha256', 'ratioToStandard', 'ratioToSourceSkp', 'extensionsObserved',
	...GATE_IDS, 'coldTrials', 'warmTrials', 'meetsMinimumTrials', 'coldMedianFirstMeaningfulFrameMs', 'coldMedianFullyReadyMs', 'warmMedianFirstMeaningfulFrameMs', 'warmMedianFullyReadyMs',
	'fileCheck', 'fileCheckReason', 'fiveWayStatus'
] as const;

export function evidenceCsv(evidence: Evidence): string {
	return toCsv(EVIDENCE_CSV_HEADERS, evidence.rows.map((row) => [
		row.familyId, row.condition, row.format, row.profile, row.status, row.reason, row.fileName, row.bytes, row.sha256, row.ratioToStandard, row.ratioToSourceSkp, row.extensionsObserved?.join(' '),
		...GATE_IDS.map((gate) => row.gates[gate]),
		row.loading.coldTrials, row.loading.warmTrials, row.loading.meetsMinimumTrials, median(row.loading.cold.firstMeaningfulFrameMs), median(row.loading.cold.fullyReadyMs),
		median(row.loading.warm.firstMeaningfulFrameMs), median(row.loading.warm.fullyReadyMs), row.fileCheck, row.fileCheckReason, row.fiveWayStatus
	]));
}
