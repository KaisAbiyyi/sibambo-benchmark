import { describe, expect, test } from 'bun:test';
import { unzipSync } from 'fflate';
import { sha256 } from '@sibambo/provenance';
import { makeTinyBomc12 } from '../../../tooling/test-fixtures/tiny-bomc';
import { buildResearchEvidencePackage } from '../src/lib/research/research-package';
import type { BenchmarkRun } from '../src/lib/research/types';

async function digest(bytes: Uint8Array) {
  return sha256(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
}

function provenance(modelId: string, sourceBytes: Uint8Array, artifactBytes: Uint8Array, sourceSha256: string, artifactSha256: string) {
  return {
    schema: 'sibambo-research-provenance-v1',
    engine: 'e4',
    artifact: { sha256: artifactSha256, bytes: artifactBytes.byteLength, format: 'bomc-1.2', profile: 'exact' },
    producer: { label: 'Synthetic test fixture', sourceTreeSha256: 'a'.repeat(64), commitSha: 'b'.repeat(40) },
    model: { id: modelId, sourceSha256, sourceBytes: sourceBytes.byteLength },
    capture: { id: 'synthetic-capture', exportedAt: '2026-11-03T00:00:00.000Z', evidence: 'Synthetic unit fixture only', method: 'operator-attested' }
  };
}

describe('Research 01 evidence package', () => {
  test('packages exact browser-selected bytes, computed hashes, measurements and NOT_RUN fidelity slots', async () => {
    const source = new TextEncoder().encode('synthetic SKP fixture');
    const artifact = makeTinyBomc12();
    const sourceSha256 = await digest(source);
    const artifactSha256 = await digest(artifact);
    const sidecar = provenance('house-fixture', source, artifact, sourceSha256, artifactSha256);
    const matchingRun = {
      id: 'exact-run-house',
      engine: 'e4',
      modelId: 'house-fixture',
      profile: 'exact',
      fileName: 'house-exact.bomc',
      artifactSha256,
      createdAt: '2026-11-03T00:00:00.000Z',
      status: 'ready',
      provenance: sidecar,
      consumer: { commitSha: 'b'.repeat(40), sourceTreeSha256: 'c'.repeat(64), dirty: false, version: 'consumer-test' },
      environment: { userAgent: 'test-agent', platform: 'test-os' },
      measurements: {},
      diagnostics: { sceneId: 'scene-house' },
      renderer: { ready: true, capturedAt: '2026-11-03T00:00:00.000Z', backend: 'webgl2', camera: {}, viewport: {}, appearance: {} },
      warnings: [],
      error: null,
      screenshot: 'data:image/png;base64,c2FtcGxl'
    } as unknown as BenchmarkRun;
    const result = await buildResearchEvidencePackage({
      sourceFile: new File([source], 'house.skp'),
      bomcFile: new File([artifact], 'house-exact.bomc'),
      modelId: 'house-fixture',
      provenanceFile: new File([JSON.stringify(sidecar)], 'provenance.json'),
      benchmarkRuns: [matchingRun],
      producerSourceTreeSha256: 'a'.repeat(64),
      producerCommitSha: 'b'.repeat(40),
      packageSha256: 'c'.repeat(64),
      loadedRuntimeIdentity: 'Synthetic runtime identity',
      hostEnvironment: 'Synthetic test host',
      captureMethod: 'Synthetic fixture'
    }, new Date('2026-11-03T00:00:00.000Z'));

    const entries = unzipSync(result.archive);
    const manifest = JSON.parse(new TextDecoder().decode(entries['manifest.json'])) as Record<string, any>;
    expect(manifest.model.sourceSha256).toBe(sourceSha256);
    expect(manifest.artifact.sha256).toBe(artifactSha256);
    expect(manifest.comparison.savedBytes).toBe(source.byteLength - artifact.byteLength);
    expect(manifest.provenance.status).toBe('MATCHED');
    expect(manifest.benchmarkRun.status).toBe('MATCHED');
    expect(manifest.benchmarkRun.id).toBe('exact-run-house');
    expect(manifest.benchmarkRun.screenshotIncluded).toBe(true);
    expect(entries['benchmark/exact-run.json']).toBeDefined();
    expect(manifest.fidelity.overall).toBe('NOT_RUN');
    expect(manifest.fidelity.certified).toBe(false);
    expect(Object.values(manifest.fidelity.checks).every((value) => value === 'NOT_RUN')).toBe(true);
    expect(entries['artifacts/source/house.skp']).toEqual(source);
    expect(entries['artifacts/bomc-exact/house-exact.bomc']).toEqual(artifact);
    expect(entries['measurements.csv']).toBeDefined();
    expect(entries['README.md']).toBeDefined();
    expect(result.filename).toContain('sibambo-research-01-house-fixture-');
  });

  test('rejects sidecar artifact mismatch instead of downgrading a mismatched receipt', async () => {
    const source = new TextEncoder().encode('source');
    const artifact = makeTinyBomc12();
    const sourceSha256 = await digest(source);
    const artifactSha256 = await digest(artifact);
    const sidecar = provenance('house', source, artifact, sourceSha256, artifactSha256);
    sidecar.artifact.sha256 = 'd'.repeat(64);
    await expect(buildResearchEvidencePackage({
      sourceFile: new File([source], 'house.skp'),
      bomcFile: new File([artifact], 'house.bomc'),
      modelId: 'house',
      provenanceFile: new File([JSON.stringify(sidecar)], 'provenance.json')
    })).rejects.toThrow(/BOMC provenance/);
  });

  test('rejects non-SKP and non-BOMC inputs', async () => {
    await expect(buildResearchEvidencePackage({
      sourceFile: new File(['not an SKP'], 'source.txt'),
      bomcFile: new File(['not BOMC'], 'output.bomc'),
      modelId: 'house'
    })).rejects.toThrow(/SketchUp source/);
  });

  test('allows a byte-verified package without a provenance sidecar but marks provenance NOT_PROVIDED', async () => {
    const source = new TextEncoder().encode('source');
    const artifact = makeTinyBomc12();
    const result = await buildResearchEvidencePackage({
      sourceFile: new File([source], 'house.skp'),
      bomcFile: new File([artifact], 'house.bomc'),
      modelId: 'house'
    });
    const entries = unzipSync(result.archive);
    const manifest = JSON.parse(new TextDecoder().decode(entries['manifest.json'])) as Record<string, any>;
    expect(manifest.provenance.status).toBe('NOT_PROVIDED');
    expect(manifest.benchmarkRun.status).toBe('NOT_LINKED');
    expect(manifest.model.sourceSha256).toBe(await digest(source));
    expect(manifest.artifact.sha256).toBe(await digest(artifact));
  });
});
