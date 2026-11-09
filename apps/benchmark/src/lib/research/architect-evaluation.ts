import type { BenchmarkRun } from './types';

export const ARCHITECT_CRITERIA = [
  { id: 'geometryCompleteness', label: 'Geometry completeness' },
  { id: 'materialTextureAppearance', label: 'Material and texture appearance' },
  { id: 'detailPreservation', label: 'Detail preservation' },
  { id: 'overallVisualQuality', label: 'Overall visual quality' },
  { id: 'professionalSuitability', label: 'Suitability for architectural visualization' }
] as const;

export type ArchitectCriterion = typeof ARCHITECT_CRITERIA[number]['id'];
export type ArchitectSide = 'A' | 'B';
export type ArchitectPreference = ArchitectSide | 'TIE' | 'NA';
export type ExperienceBand = '0-2' | '3-5' | '6-10' | '11+';
export type ProfessionalRole = 'architect' | 'interior-designer' | 'architectural-visualizer' | 'academic' | 'other';
export type ArchitectRatings = Record<ArchitectCriterion, number | null>;

export type ArchitectPair = { exactRun: BenchmarkRun; visualRun: BenchmarkRun };
export type BlindAssignment = {
  assignmentId: string;
  exactSide: ArchitectSide;
  visualSide: ArchitectSide;
  assignedAt: string;
};

export const ARCHITECT_CONSENT_VERSION = 'SIB-R1-CONSENT-v1' as const;

export type ArchitectEvaluation = {
  schemaVersion: 1;
  consentVersion: typeof ARCHITECT_CONSENT_VERSION;
  id: string;
  protocolVersion: 'SIB-R1-ARCHITECT-AB-v1';
  exactRunId: string;
  visualRunId: string;
  modelId: string;
  sourceSha256: string;
  sceneId: string;
  evaluatorPseudonym: string;
  sessionId: string;
  professionalRole: ProfessionalRole;
  experienceBand: ExperienceBand;
  consentGranted: true;
  consentAt: string;
  createdAt: string;
  randomization: BlindAssignment;
  conditions: { sameDisplayConditions: true; sameAmbientLighting: true };
  ratingsA: ArchitectRatings;
  ratingsB: ArchitectRatings;
  preferences: Record<ArchitectCriterion, ArchitectPreference>;
  comments: string;
};

export type ArchitectEvaluationStorage = Pick<Storage, 'getItem' | 'setItem'>;
export const ARCHITECT_EVALUATION_STORAGE_KEY = 'sibambo-architect-evaluations-v1';
export const MAX_ARCHITECT_EVALUATION_STORAGE_BYTES = 4 * 1024 * 1024;

const stableEnvironmentKeys = ['userAgent', 'platform', 'hardwareConcurrency', 'deviceMemoryGiB', 'timezone'] as const;
const preferenceValues = new Set<ArchitectPreference>(['A', 'B', 'TIE', 'NA']);
const roleValues = new Set<ProfessionalRole>(['architect', 'interior-designer', 'architectural-visualizer', 'academic', 'other']);
const experienceValues = new Set<ExperienceBand>(['0-2', '3-5', '6-10', '11+']);

function equalJson(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function sourceHash(run: BenchmarkRun) {
  return run.provenance?.model.sourceSha256?.toLowerCase() ?? null;
}

function displayState(run: BenchmarkRun) {
  const appearance = run.renderer?.appearance;
  if (!appearance || typeof appearance !== 'object' || Array.isArray(appearance)) return null;
  const value = appearance as Record<string, unknown>;
  return { viewMode: value.viewMode ?? null, faceStyle: value.faceStyle ?? null, effects: value.effects ?? null };
}

export function architectPairEligibility(exactRun: BenchmarkRun, visualRun: BenchmarkRun) {
  const reasons: string[] = [];
  if (exactRun.id === visualRun.id) reasons.push('The pair must contain two distinct saved observations.');
  if (exactRun.engine !== 'e4' || visualRun.engine !== 'e4') reasons.push('Both observations must use the E4 BOMC consumer.');
  if (exactRun.profile.toLowerCase() !== 'exact' || visualRun.profile.toLowerCase() !== 'visual') reasons.push('The pair must contain one Exact and one Visual profile.');
  if (exactRun.status !== 'ready' || visualRun.status !== 'ready' || !exactRun.renderer?.ready || !visualRun.renderer?.ready) {
    reasons.push('Both observations must be saved with ready renderer evidence.');
  }
  const exactProvenance = exactRun.provenance;
  const visualProvenance = visualRun.provenance;
  const artifactIdentityMatches = (run: BenchmarkRun, profile: 'exact' | 'visual') =>
    run.provenance?.engine === 'e4' &&
    run.provenance.artifact.format === 'bomc-1.2' &&
    run.provenance.artifact.profile.toLowerCase() === profile &&
    typeof run.artifactSha256 === 'string' &&
    run.provenance.artifact.sha256.toLowerCase() === run.artifactSha256.toLowerCase() &&
    Number.isSafeInteger(run.provenance.artifact.bytes) &&
    run.provenance.artifact.bytes > 0 &&
    run.provenance.model.id === run.modelId;
  if (!artifactIdentityMatches(exactRun, 'exact') || !artifactIdentityMatches(visualRun, 'visual')) {
    reasons.push('Saved BOMC artifact hashes, profile provenance or model identity do not match the run records.');
  }
  if (exactRun.consumer.dirty || visualRun.consumer.dirty) reasons.push('A consumer build is dirty and cannot qualify for a controlled pair.');
  if (!exactRun.screenshot || !visualRun.screenshot) reasons.push('Both observations need a saved screenshot for blinded A/B presentation.');
  if (!exactRun.modelId || exactRun.modelId !== visualRun.modelId) reasons.push('Model IDs do not match.');
  const exactHash = sourceHash(exactRun);
  const visualHash = sourceHash(visualRun);
  if (!exactHash || !visualHash) reasons.push('A source SKP SHA-256 is missing from one or both provenance records.');
  else if (exactHash !== visualHash) reasons.push('Source SKP SHA-256 values differ.');
  const exactBytes = exactRun.provenance?.model.sourceBytes;
  const visualBytes = visualRun.provenance?.model.sourceBytes;
  if (exactBytes === undefined || visualBytes === undefined || exactBytes !== visualBytes) reasons.push('Source SKP byte counts are missing or differ.');
  if (exactRun.consumer.commitSha !== visualRun.consumer.commitSha ||
      exactRun.consumer.sourceTreeSha256 !== visualRun.consumer.sourceTreeSha256 ||
      exactRun.consumer.version !== visualRun.consumer.version) {
    reasons.push('Consumer build identity differs.');
  }
  const exactScene = exactRun.diagnostics.sceneId;
  const visualScene = visualRun.diagnostics.sceneId;
  if (typeof exactScene !== 'string' || !exactScene || exactScene !== visualScene) reasons.push('Active scene identity is missing or differs.');
  if (!exactRun.renderer?.camera || !visualRun.renderer?.camera || !equalJson(exactRun.renderer.camera, visualRun.renderer.camera)) {
    reasons.push('Camera/viewpoint settings are missing or differ.');
  }
  if (!exactRun.renderer?.viewport || !visualRun.renderer?.viewport || !equalJson(exactRun.renderer.viewport, visualRun.renderer.viewport)) {
    reasons.push('Viewport dimensions or pixel ratio differ.');
  }
  const exactDisplay = displayState(exactRun);
  const visualDisplay = displayState(visualRun);
  if (!exactDisplay || !visualDisplay || !exactDisplay.viewMode || !visualDisplay.viewMode || !exactDisplay.faceStyle || !visualDisplay.faceStyle || !exactDisplay.effects || !visualDisplay.effects || !equalJson(exactDisplay, visualDisplay)) {
    reasons.push('Renderer display settings or lighting/effect controls are missing or differ.');
  }
  if (exactRun.renderer?.backend !== visualRun.renderer?.backend) reasons.push('Renderer backends differ.');
  for (const key of stableEnvironmentKeys) {
    const left = exactRun.environment[key];
    const right = visualRun.environment[key];
    if (left === undefined || right === undefined) {
      if (key === 'userAgent' || key === 'platform') reasons.push('Required device/browser environment field is missing: ' + key + '.');
    } else if (!equalJson(left, right)) reasons.push('Device/browser environment differs: ' + key + '.');
  }
  return { eligible: reasons.length === 0, reasons, sourceSha256: exactHash, sceneId: typeof exactScene === 'string' ? exactScene : null };
}

export function findArchitectPairs(runs: readonly BenchmarkRun[]): ArchitectPair[] {
  const exactRuns = runs.filter((run) => run.engine === 'e4' && run.profile.toLowerCase() === 'exact');
  const visualRuns = runs.filter((run) => run.engine === 'e4' && run.profile.toLowerCase() === 'visual');
  const pairs: ArchitectPair[] = [];
  for (const exactRun of exactRuns) {
    for (const visualRun of visualRuns) {
      if (architectPairEligibility(exactRun, visualRun).eligible) pairs.push({ exactRun, visualRun });
    }
  }
  return pairs;
}

export function createBlindAssignment(exactRunId: string, visualRunId: string, randomBit?: 0 | 1, assignedAt = new Date().toISOString()): BlindAssignment {
  if (!exactRunId || !visualRunId || exactRunId === visualRunId) throw new Error('A blinded assignment requires two distinct run IDs.');
  const bit = randomBit ?? ((crypto.getRandomValues(new Uint8Array(1))[0] & 1) as 0 | 1);
  const exactSide: ArchitectSide = bit === 0 ? 'A' : 'B';
  return {
    assignmentId: crypto.randomUUID(),
    exactSide,
    visualSide: exactSide === 'A' ? 'B' : 'A',
    assignedAt
  };
}

function emptyRatings(): ArchitectRatings {
  return Object.fromEntries(ARCHITECT_CRITERIA.map(({ id }) => [id, null])) as ArchitectRatings;
}

export function createEmptyArchitectRatings(): ArchitectRatings {
  return emptyRatings();
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label + ' must be an object.');
  return value as Record<string, unknown>;
}

function requiredText(value: unknown, label: string, maxLength: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) throw new Error(label + ' is required and must be at most ' + maxLength + ' characters.');
}

function validateRatings(value: unknown, label: string) {
  const ratings = record(value, label);
  for (const { id } of ARCHITECT_CRITERIA) {
    const rating = ratings[id];
    if (rating !== null && (!Number.isInteger(rating) || Number(rating) < 1 || Number(rating) > 5)) {
      throw new Error(label + ' ' + id + ' must be 1–5 or N/A.');
    }
  }
}

export function validateArchitectEvaluation(value: unknown): asserts value is ArchitectEvaluation {
  const evaluation = record(value, 'Architect evaluation');
  if (evaluation.schemaVersion !== 1 || evaluation.protocolVersion !== 'SIB-R1-ARCHITECT-AB-v1' || evaluation.consentVersion !== ARCHITECT_CONSENT_VERSION) throw new Error('Architect evaluation schema, protocol or consent version is invalid.');
  requiredText(evaluation.id, 'Evaluation ID', 100);
  requiredText(evaluation.exactRunId, 'Exact run ID', 100);
  requiredText(evaluation.visualRunId, 'Visual run ID', 100);
  if (evaluation.exactRunId === evaluation.visualRunId) throw new Error('Exact and Visual run IDs must differ.');
  requiredText(evaluation.modelId, 'Model ID', 160);
  if (typeof evaluation.sourceSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(evaluation.sourceSha256)) throw new Error('Source model SHA-256 is invalid.');
  requiredText(evaluation.sceneId, 'Scene ID', 160);
  requiredText(evaluation.evaluatorPseudonym, 'Evaluator pseudonym', 80);
  requiredText(evaluation.sessionId, 'Session ID', 80);
  const pseudonymousToken = (token: unknown): token is string => typeof token === 'string' && /^[A-Za-z0-9._-]{2,80}$/.test(token);
  if (!pseudonymousToken(evaluation.evaluatorPseudonym) || !pseudonymousToken(evaluation.sessionId)) {
    throw new Error('Use a non-identifying pseudonym and session token with letters, numbers, dot, underscore or hyphen only; do not enter a real name or email.');
  }
  if (!roleValues.has(evaluation.professionalRole as ProfessionalRole)) throw new Error('Professional role is invalid.');
  if (!experienceValues.has(evaluation.experienceBand as ExperienceBand)) throw new Error('Experience band is invalid.');
  if (evaluation.consentGranted !== true) throw new Error('Explicit evaluator consent is required.');
  if (typeof evaluation.consentAt !== 'string' || !Number.isFinite(Date.parse(evaluation.consentAt))) throw new Error('Consent timestamp is invalid.');
  if (typeof evaluation.createdAt !== 'string' || !Number.isFinite(Date.parse(evaluation.createdAt))) throw new Error('Evaluation timestamp is invalid.');
  const assignment = record(evaluation.randomization, 'Randomization');
  requiredText(assignment.assignmentId, 'Randomization assignment ID', 100);
  if (!['A', 'B'].includes(String(assignment.exactSide)) || !['A', 'B'].includes(String(assignment.visualSide)) || assignment.exactSide === assignment.visualSide) {
    throw new Error('Randomization mapping is invalid.');
  }
  if (typeof assignment.assignedAt !== 'string' || !Number.isFinite(Date.parse(assignment.assignedAt))) throw new Error('Randomization timestamp is invalid.');
  const conditions = record(evaluation.conditions, 'Viewing conditions');
  if (conditions.sameDisplayConditions !== true || conditions.sameAmbientLighting !== true) throw new Error('The evaluator must confirm matched display and ambient-lighting conditions.');
  validateRatings(evaluation.ratingsA, 'Sample A ratings');
  validateRatings(evaluation.ratingsB, 'Sample B ratings');
  const preferences = record(evaluation.preferences, 'Pairwise preferences');
  for (const { id } of ARCHITECT_CRITERIA) {
    if (!preferenceValues.has(preferences[id] as ArchitectPreference)) throw new Error('Preference is invalid for ' + id + '.');
  }
  if (typeof evaluation.comments !== 'string' || evaluation.comments.length > 4000) throw new Error('Comments must be at most 4,000 characters.');
}

function defaultStorage(): ArchitectEvaluationStorage {
  if (typeof localStorage === 'undefined') throw new Error('Browser local storage is unavailable.');
  return localStorage;
}

function byteLength(value: string) {
  return new TextEncoder().encode(value).byteLength;
}

export function loadArchitectEvaluations(storage: ArchitectEvaluationStorage = defaultStorage()): ArchitectEvaluation[] {
  const raw = storage.getItem(ARCHITECT_EVALUATION_STORAGE_KEY);
  if (!raw) return [];
  if (byteLength(raw) > MAX_ARCHITECT_EVALUATION_STORAGE_BYTES) throw new Error('Saved architect evaluations exceed the 4 MiB browser-storage limit.');
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch (cause) { throw new Error('Saved architect evaluations are not valid JSON.', { cause }); }
  if (!Array.isArray(parsed)) throw new Error('Saved architect evaluations must be an array.');
  for (const item of parsed) validateArchitectEvaluation(item);
  return parsed;
}

export function saveArchitectEvaluation(evaluation: ArchitectEvaluation, storage: ArchitectEvaluationStorage = defaultStorage()): ArchitectEvaluation[] {
  validateArchitectEvaluation(evaluation);
  const current = loadArchitectEvaluations(storage);
  const existing = current.find((item) => item.id === evaluation.id);
  if (existing && !equalJson(existing, evaluation)) throw new Error('Evaluation ID already exists with different data.');
  const next = existing ? current : [...current, evaluation];
  const serialized = JSON.stringify(next);
  if (byteLength(serialized) > MAX_ARCHITECT_EVALUATION_STORAGE_BYTES) throw new Error('Architect evaluations exceed the 4 MiB browser-storage limit. Export and archive older responses.');
  storage.setItem(ARCHITECT_EVALUATION_STORAGE_KEY, serialized);
  return next;
}

export function exportArchitectEvaluationsJson(evaluations: readonly ArchitectEvaluation[]) {
  for (const evaluation of evaluations) validateArchitectEvaluation(evaluation);
  return JSON.stringify({ schema: 'sibambo-architect-evaluations-v1', exportedAt: new Date().toISOString(), evaluations }, null, 2);
}

function csvCell(value: unknown) {
  let text = value === null || value === undefined || value === '' ? 'N/A' : String(value);
  if (/^[\s\u0000-\u001f]*[=+\-@]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function exportArchitectEvaluationBundleJson(evaluations: readonly ArchitectEvaluation[], runs: readonly BenchmarkRun[]) {
  for (const evaluation of evaluations) validateArchitectEvaluation(evaluation);
  const requiredRunIds = [...new Set(evaluations.flatMap((item) => [item.exactRunId, item.visualRunId]))];
  const runById = new Map(runs.map((run) => [run.id, run]));
  const stimuli = requiredRunIds.flatMap((id) => {
    const run = runById.get(id);
    if (!run) return [];
    return [{
      id: run.id,
      engine: run.engine,
      profile: run.profile,
      modelId: run.modelId,
      fileName: run.fileName,
      artifactSha256: run.artifactSha256,
      createdAt: run.createdAt,
      status: run.status,
      provenance: run.provenance,
      consumer: run.consumer,
      environment: run.environment,
      sceneId: run.diagnostics.sceneId,
      renderer: run.renderer ? {
        capturedAt: run.renderer.capturedAt,
        ready: run.renderer.ready,
        backend: run.renderer.backend,
        camera: run.renderer.camera,
        viewport: run.renderer.viewport,
        appearance: run.renderer.appearance
      } : null,
      screenshot: run.screenshot ?? null
    }];
  });
  const missingRunIds = requiredRunIds.filter((id) => !runById.has(id) || !runById.get(id)?.screenshot);
  if (missingRunIds.length) throw new Error('Study bundle cannot preserve the actual viewed stimulus for run(s): ' + missingRunIds.join(', ') + '. Restore the saved Benchmark runs and screenshots before exporting.');
  const sampleMapping = evaluations.map((item) => ({
    evaluationId: item.id,
    sampleA: item.randomization.exactSide === 'A' ? item.exactRunId : item.visualRunId,
    sampleB: item.randomization.visualSide === 'B' ? item.visualRunId : item.exactRunId,
    exactSide: item.randomization.exactSide,
    visualSide: item.randomization.visualSide
  }));
  const bundle = JSON.stringify({
    schema: 'sibambo-architect-study-bundle-v1',
    exportedAt: new Date().toISOString(),
    protocolVersion: 'SIB-R1-ARCHITECT-AB-v1',
    evaluations,
    sampleMapping,
    stimuli,
    missingRunIds,
    note: 'Stimulus snapshots preserve the exact saved screenshots shown to evaluators plus their source/profile/consumer metadata. Binary SKP/BOMC files are not embedded in this response bundle; preserve the separate Research Evidence ZIP for binary size evidence.'
  }, null, 2);
  if (byteLength(bundle) > 128 * 1024 * 1024) throw new Error('Architect study bundle exceeds the 128 MiB export limit. Export fewer sessions or archive the dataset separately.');
  return bundle;
}

export function exportArchitectEvaluationsCsv(evaluations: readonly ArchitectEvaluation[]) {
  for (const evaluation of evaluations) validateArchitectEvaluation(evaluation);
  const headers = [
    'evaluationId', 'protocolVersion', 'exactRunId', 'visualRunId', 'modelId', 'sourceSha256', 'sceneId',
    'evaluatorPseudonym', 'sessionId', 'professionalRole', 'experienceBand', 'consentGranted', 'consentVersion', 'consentAt',
    'assignmentId', 'exactSide', 'visualSide', 'assignedAt', 'sameDisplayConditions', 'sameAmbientLighting',
    ...ARCHITECT_CRITERIA.flatMap(({ id }) => ['A_' + id, 'B_' + id, 'preference_' + id]), 'comments', 'createdAt'
  ];
  const rows = evaluations.map((item) => [
    item.id, item.protocolVersion, item.exactRunId, item.visualRunId, item.modelId, item.sourceSha256, item.sceneId,
    item.evaluatorPseudonym, item.sessionId, item.professionalRole, item.experienceBand, item.consentGranted, item.consentVersion, item.consentAt,
    item.randomization.assignmentId, item.randomization.exactSide, item.randomization.visualSide, item.randomization.assignedAt,
    item.conditions.sameDisplayConditions, item.conditions.sameAmbientLighting,
    ...ARCHITECT_CRITERIA.flatMap(({ id }) => [item.ratingsA[id], item.ratingsB[id], item.preferences[id]]),
    item.comments, item.createdAt
  ]);
  return [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
}
