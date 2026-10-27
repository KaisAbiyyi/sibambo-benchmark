import { describe, expect, test } from 'bun:test';
import { makeTinyBomc12 } from '../../../tooling/test-fixtures/tiny-bomc';
import { BomcLoader } from '@sibambo/e4-import';
import { assertActiveDecoded } from '../src/lib/research/dual-profile';
import { gzipSync, strToU8 } from 'fflate';
import { admitHistoricalFile } from '../src/lib/research/historical-admission';
import { importHistoricalModel } from '../src/lib/research/historical-import';
import { admitE4File } from '../src/lib/research/e4-admission';
import { bytesFor, provenanceFor, evolutionCanonicalFixture, evolutionE3Fixture, CURRENT_EVOLUTION_SOURCE_TREE_SHA256 } from './helpers/research-fixtures';

// Explicit synthetic policy injection is not a production allow-list entry or a native capture.
const sourceTrees = [CURRENT_EVOLUTION_SOURCE_TREE_SHA256];
const file = (bytes: Uint8Array) => new File([Uint8Array.from(bytes).buffer], 'synthetic-artifact');
const bytesForActive = (engine: 'e2' | 'e3' | 'e4', profile: 'exact' | 'visual') => engine === 'e2'
  ? gzipSync(strToU8(JSON.stringify(evolutionCanonicalFixture(profile))))
  : engine === 'e3' ? evolutionE3Fixture(profile) : makeTinyBomc12({ profile });
async function fixture(engine: 'e2' | 'e3' | 'e4', profile: 'exact' | 'visual') {
  const bytes = bytesForActive(engine, profile);
  const provenance = await provenanceFor(engine, bytes);
  provenance.producer = { label: 'SYNTHETIC ONLY', sourceTreeSha256: sourceTrees[0] };
  provenance.artifact.profile = profile;
  return { bytes, provenance };
}
const admit = (engine: 'e2' | 'e3' | 'e4', bytes: Uint8Array, sidecar: unknown, profile: 'exact' | 'visual', trees = sourceTrees) => engine === 'e4'
  ? admitE4File(file(bytes), sidecar, { profile, sourceTrees: trees })
  : admitHistoricalFile(file(bytes), engine, sidecar, { profile, sourceTrees: trees });

describe('active dual-profile admission (synthetic policy only)', () => {
  for (const engine of ['e2', 'e3', 'e4'] as const) for (const profile of ['exact', 'visual'] as const) {
    test(`${engine} ${profile} requires matching provenance instead of falling back to file-only`, async () => {
      const { bytes, provenance } = await fixture(engine, profile);
      await expect(admit(engine, bytes, undefined, profile)).rejects.toThrow(/provenance/i);
      const admitted = await admit(engine, bytes, provenance, profile);
      expect(admitted.provenance?.artifact.profile).toBe(profile);
      expect(admitted.provenance?.producer.sourceTreeSha256).toBe(sourceTrees[0]);
      expect(admitted.artifactSha256).toBe(provenance.artifact.sha256);
      if (engine === 'e4') {
        const decoded = await new BomcLoader().load(admitted.buffer, 'synthetic');
        expect(decoded.encodingContract?.profile).toBe(profile);
        expect(decoded.preparedRuntimeScene.groups.length).toBeGreaterThan(0);
        expect(() => assertActiveDecoded(admitted.provenance, decoded.encodingContract?.profile)).not.toThrow();
        expect(() => assertActiveDecoded(admitted.provenance, profile === 'exact' ? 'visual' : 'exact')).toThrow(/profile/);
      }
    });
    test(`${engine} ${profile} rejects wrong source, profile, format, engine, bytes and digest`, async () => {
      const { bytes, provenance } = await fixture(engine, profile);
      for (const mutate of [
        (p: typeof provenance) => p.producer.sourceTreeSha256 = 'f'.repeat(64),
        (p: typeof provenance) => p.artifact.profile = 'research',
        (p: typeof provenance) => p.artifact.profile = profile === 'exact' ? 'visual' : 'exact',
        (p: typeof provenance) => p.artifact.format = 'tiered-json',
        (p: typeof provenance) => p.engine = 'e1',
        (p: typeof provenance) => p.artifact.bytes++,
        (p: typeof provenance) => p.artifact.sha256 = '0'.repeat(64),
      ]) {
        const changed = structuredClone(provenance); mutate(changed);
        await expect(admit(engine, bytes, changed, profile)).rejects.toThrow();
      }
      await expect(admit(engine, bytes, provenance, profile, [])).rejects.toThrow(/source|candidate/i);
    });
  }
  test('active E2 requires gzip rather than raw JSON or a renamed BOMC', async () => {
    for (const bytes of [strToU8(JSON.stringify(evolutionCanonicalFixture('exact'))), bytesFor('e4')]) {
      const provenance = await provenanceFor('e2', bytes);
      provenance.producer = { label: 'Synthetic', sourceTreeSha256: sourceTrees[0] };
      provenance.artifact.profile = 'exact';
      await expect(admit('e2', bytes, provenance, 'exact')).rejects.toThrow(/gzip/);
    }
  });
  test('historical E1 preserves its 256 MiB guard before any file allocation', async () => {
    const tooLarge = { size: 268435457, arrayBuffer() { throw new Error('must not allocate'); } } as File;
    await expect(admitHistoricalFile(tooLarge, 'e1')).rejects.toThrow(/256 MiB/);
  });
  test('E1 and Research remain readable historically and rejected as current', async () => {
    const bytes = bytesFor('e1');
    expect((await admitHistoricalFile(file(bytes), 'e1')).provenance).toBeNull();
    const e4 = bytesFor('e4'); const research = await provenanceFor('e4', e4);
    expect((await admitE4File(file(e4), research)).provenance?.artifact.profile).toBe('research');
    await expect(admit('e4', e4, research, 'exact')).rejects.toThrow();
  });
});

describe('decoded active format identity', () => {
  for (const engine of ['e2', 'e3'] as const) for (const profile of ['exact', 'visual'] as const) {
    test(`${engine} ${profile} exposes embedded producer identity after the real independent decoder`, async () => {
      const imported = await importHistoricalModel(engine, bytesForActive(engine, profile), 'synthetic', profile);
      expect(imported.diagnostics.sourceTreeSha256).toBe(sourceTrees[0]);
      expect(imported.diagnostics.sourceProfile).toBe(profile);
      expect(imported.appearance.assets.length).toBeGreaterThan(0);
      expect(imported.preparedRuntimeScene.groups.length).toBeGreaterThan(0);
    });
  }
});

describe('current versus historical comparison evidence', () => {
  test('decoded profile and embedded source cannot contradict the matched record', async () => {
    const { assertActiveDecoded } = await import('../src/lib/research/dual-profile');
    const { provenance } = await fixture('e2', 'exact');
    expect(() => assertActiveDecoded(provenance, 'visual', sourceTrees[0])).toThrow(/profile/);
    expect(() => assertActiveDecoded(provenance, 'exact', 'f'.repeat(64))).toThrow(/source tree/);
    expect(() => assertActiveDecoded(provenance, 'exact')).toThrow(/source tree/);
    expect(() => assertActiveDecoded(provenance, 'exact', sourceTrees[0])).not.toThrow();
  });
  test('historical producer IDs and ready runs never count as current qualification', async () => {
    const { comparisonEra, isCurrentProvenance, DUAL_PROFILE_SOURCE_TREES } = await import('../src/lib/research/dual-profile');
    const { provenance } = await fixture('e2', 'exact');
    expect(isCurrentProvenance(provenance, sourceTrees)).toBe(true);
    expect(isCurrentProvenance({ ...provenance, engine: 'e1' }, sourceTrees)).toBe(false);
    expect(comparisonEra({ engine: 'e2', profile: 'exact', provenance })).toBe('Historical / unqualified');
    expect(DUAL_PROFILE_SOURCE_TREES).not.toContain(sourceTrees[0]);
  });
});

// Measured by the F1J coordinator; a source candidate, not an installed-runtime qualification.
const measuredCandidate = '72a9a4a851a9e927b0cbf0e352daf256cd7cdacf0326ae530fdcf7cf851c86a8';
describe('explicit measured candidate policy', () => {
  for (const engine of ['e2', 'e3', 'e4'] as const) for (const profile of ['exact', 'visual'] as const) {
    test(`${engine} ${profile} admits only the measured new candidate under production policy`, async () => {
      const { bytes, provenance } = await fixture(engine, profile);
      const legacy = structuredClone(provenance);
      provenance.producer.sourceTreeSha256 = measuredCandidate;
      const admitProduction = (sidecar: unknown) => engine === 'e4' ? admitE4File(file(bytes), sidecar, { profile }) : admitHistoricalFile(file(bytes), engine, sidecar, { profile });
      await expect(admitProduction(legacy)).rejects.toThrow(/producer|source|candidate/i);
      expect((await admitProduction(provenance)).provenance?.producer.sourceTreeSha256).toBe(measuredCandidate);
    });
  }
});
