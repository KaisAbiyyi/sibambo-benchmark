import type { EngineFormat, EngineId, ResearchProvenance } from '@sibambo/contracts';
import type { ProducerProfile } from './producer-profile';
export type { EngineFormat, EngineId, ResearchProvenance } from '@sibambo/contracts';
export type RendererEvidence = {
  capturedAt: string;
  firstFrameAfterBuildMs: number | null;
  firstFrameAtMs: number | null;
  readyAtMs: number | null;
  texturesSettledAfterBuildMs: number | null;
  ready: boolean;
  backend: string;
  camera: unknown;
  viewport: { width: number; height: number; pixelRatio: number };
  scene: unknown;
  renderer: unknown;
  resources: unknown;
  appearance: unknown;
  frame: unknown;
};
export type BenchmarkRun = {
  schemaVersion: 1;
  id: string;
  /** Stable lineage for multiple immutable camera observations from one model load. */
  loadAttemptId?: string;
  engine: EngineId;
  modelId: string;
  profile: string;
  /** Embedded fidelity declaration, separate from legacy loader/provenance labels. */
  producerProfile?: ProducerProfile;
  fileName: string;
  artifactSha256: string | null;
  /** Explicit evidence label for new portable records; omitted only in legacy datasets. */
  evidenceLevel?: 'file-only' | 'provenance-matched';
  createdAt: string;
  status: 'loading' | 'ready' | 'failed' | 'cancelled';
  provenance: ResearchProvenance | null;
  consumer: { commitSha: string; sourceTreeSha256: string; dirty: boolean; version: string };
  environment: Record<string, unknown>;
  measurements: Record<string, number | string | boolean | null>;
  diagnostics: Record<string, unknown>;
  renderer: RendererEvidence | null;
  warnings: string[];
  error: string | null;
  screenshot: string | null;
};
export const VISUAL_CRITERIA = [
  { id: 'geometry', label: 'Geometry / surface completeness' },
  { id: 'similarity', label: 'Similarity to original model' },
  { id: 'materials', label: 'Material and texture accuracy' },
  { id: 'color', label: 'Color accuracy' },
  { id: 'detail', label: 'Detail preservation' },
  { id: 'artifacts', label: 'Absence of visual artifacts' },
  { id: 'overall', label: 'Overall rendering quality' }
] as const;
export type VisualCriterion = typeof VISUAL_CRITERIA[number]['id'];
export type VisualEvaluation = {
  schemaVersion: 1;
  id: string;
  runId: string;
  evaluatorId: string;
  sessionId: string;
  referenceId: string;
  referenceNote: string;
  createdAt: string;
  ratings: Record<VisualCriterion, number | null>;
  notes: string;
};
export type ResearchDataset = { schema: 'sibambo-research-dataset-v1'; exportedAt: string; runs: BenchmarkRun[]; evaluations: VisualEvaluation[] };
