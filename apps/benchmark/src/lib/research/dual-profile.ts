import type { EngineFormat, EngineId, ResearchProvenance } from '@sibambo/contracts';
import { validateProvenance } from '@sibambo/provenance';

export const ACTIVE_ENGINES = ['e2', 'e3', 'e4'] as const;
export const ACTIVE_PROFILES = ['exact', 'visual'] as const;
export type ActiveEngine = typeof ACTIVE_ENGINES[number];
export type ActiveProfile = typeof ACTIVE_PROFILES[number];
export const ACTIVE_FORMATS: Record<ActiveEngine, EngineFormat> = { e2: 'canonical-v3', e3: 'cleanpkg', e4: 'bomc-1.2' };
// Measured by F1J canonical EvolutionExporter.source_tree_sha256 on 2026-10-21.
// Source-only uncertified candidate: no RBZ/install/native acceptance is inferred.
// Historical identities remain restricted to their separate reader policies.
export const DUAL_PROFILE_SOURCE_TREES: readonly string[] = [
  '72a9a4a851a9e927b0cbf0e352daf256cd7cdacf0326ae530fdcf7cf851c86a8'
];
export type ActiveAdmission = { profile: ActiveProfile; sourceTrees?: readonly string[] };

export function activePolicy(engine: EngineId, selection: ActiveAdmission) {
  if (!ACTIVE_ENGINES.includes(engine as ActiveEngine)) throw new Error('E1 is historical read-only and cannot enter a new comparison.');
  if (!ACTIVE_PROFILES.includes(selection.profile)) throw new Error('Research is historical read-only; select Exact or Visual.');
  const sourceTrees = selection.sourceTrees ?? DUAL_PROFILE_SOURCE_TREES;
  if (!sourceTrees.length || sourceTrees.some((hash) => !/^[a-f0-9]{64}$/.test(hash))) throw new Error('No verified dual-profile candidate producer source tree is configured.');
  return { engine, format: ACTIVE_FORMATS[engine as ActiveEngine], profiles: [selection.profile], producer: { sourceTreeSha256: sourceTrees } };
}

export function validateActiveProvenance(value: unknown, engine: EngineId, selection: ActiveAdmission): ResearchProvenance {
  return validateProvenance(value, activePolicy(engine, selection));
}

export function isCurrentProvenance(value: unknown, sourceTrees = DUAL_PROFILE_SOURCE_TREES): boolean {
  try {
    const p = value as ResearchProvenance;
    validateActiveProvenance(p, p.engine, { profile: p.artifact.profile as ActiveProfile, sourceTrees });
    return true;
  } catch { return false; }
}

/** Decoded metadata must agree with the selected profile and bound sidecar, before replacing a loaded session. */
export function assertActiveDecoded(provenance: ResearchProvenance | null, profile: unknown, sourceTreeSha256?: string) {
  if (!provenance || profile !== provenance.artifact.profile) throw new Error('Decoded artifact profile does not match the active comparison.');
  if (provenance.engine !== 'e4' && sourceTreeSha256 !== provenance.producer.sourceTreeSha256) throw new Error('Decoded artifact producer source tree does not match the provenance record.');
}

export function comparisonEra(run: { engine: EngineId; profile: string; provenance: ResearchProvenance | null; diagnostics?: Record<string, unknown> }) {
  return run.diagnostics?.comparisonScope === 'dual-profile-v2' && isCurrentProvenance(run.provenance) && run.engine === run.provenance?.engine && run.profile === run.provenance?.artifact.profile
    ? 'Current candidate' : 'Historical / unqualified';
}
