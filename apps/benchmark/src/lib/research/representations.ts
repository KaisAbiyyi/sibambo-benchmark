import type { ConditionId } from '$lib/fiveway/model';
import type { BenchmarkEngine } from './simple-benchmark';

/**
 * The one list the Benchmark form offers. Every entry maps onto an EXISTING loader:
 * BOMC / Canonical JSON / CleanPKG go through `loadBenchmark`, GLB goes through the five-way viewer.
 * No new format support is introduced here; this only presents the existing options as one choice.
 * Only the two profiles the producer still exports are offered (Exact, Visual). Research is retired from the form; the loaders keep reading older
 * artifacts (the Historical page and saved data are unchanged). E3/E2 keep "auto-detect" so legacy files with no embedded profile still open.
 */
export type Representation =
	| { id: string; kind: 'evolution'; group: string; label: string; short: string; engine: BenchmarkEngine; profile: string; accept: string; fileLabel: string }
	| { id: string; kind: 'glb'; group: string; label: string; short: string; condition: Extract<ConditionId, 'glb-standard' | 'glb-meshopt' | 'glb-draco'>; accept: string; fileLabel: string };

const profileLabel = (profile: string) => (profile === 'auto' ? 'auto-detect profile' : profile[0]!.toUpperCase() + profile.slice(1));

const e4 = (['exact', 'visual'] as const).map((profile): Representation => ({
	id: `e4-${profile}`, kind: 'evolution', group: 'BOMC (E4)', label: `BOMC 1.2 · ${profileLabel(profile)}`, short: `BOMC ${profileLabel(profile)}`,
	engine: 'e4', profile, accept: '.bomc', fileLabel: 'Exported BOMC file (.bomc)'
}));
const e3 = (['auto', 'exact', 'visual'] as const).map((profile): Representation => ({
	id: `e3-${profile}`, kind: 'evolution', group: 'CleanPKG (E3)', label: `CleanPKG ZIP · ${profileLabel(profile)}`, short: `E3 ${profileLabel(profile)}`,
	engine: 'e3', profile, accept: '.cleanpkg,.zip', fileLabel: 'Exported CleanPKG (.cleanpkg / .zip)'
}));
const e2 = (['auto', 'exact', 'visual'] as const).map((profile): Representation => ({
	id: `e2-${profile}`, kind: 'evolution', group: 'Canonical JSON (E2)', label: `Canonical JSON v3 · ${profileLabel(profile)}`, short: `E2 ${profileLabel(profile)}`,
	engine: 'e2', profile, accept: '.json,.gz', fileLabel: 'Exported Canonical JSON (.json / .gz)'
}));
const glb = ([
	['glb-standard', 'Standard'], ['glb-meshopt', 'Meshopt'], ['glb-draco', 'Draco']
] as const).map(([condition, name]): Representation => ({
	id: condition, kind: 'glb', group: 'GLB', label: `GLB · ${name}`, short: `GLB ${name}`, condition, accept: '.glb', fileLabel: 'Exported GLB file (.glb)'
}));

export const representations: readonly Representation[] = [...e4, ...glb, ...e3, ...e2];
export const representationGroups = ['BOMC (E4)', 'GLB', 'CleanPKG (E3)', 'Canonical JSON (E2)'] as const;
export const defaultRepresentation = 'e4-exact';
export const findRepresentation = (id: string) => representations.find((item) => item.id === id) ?? representations[0]!;
