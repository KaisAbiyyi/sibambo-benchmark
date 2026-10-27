import { expect, test } from '@playwright/test';
import { gzipSync, strToU8 } from 'fflate';
import { makeTinyBomc12 } from '../../../tooling/test-fixtures/tiny-bomc';
import { evolutionCanonicalFixture, evolutionE3Fixture, provenanceFor } from '../unit/helpers/research-fixtures';

test('active discovery exposes exactly E2/E3/E4 × Exact/Visual and keeps legacy opens explicit', async ({ page }) => {
  await page.goto('/#engine-workspaces');
  const choices = page.locator('#engine-workspaces a.engine');
  await expect(choices).toHaveCount(6);
  for (const engine of ['e2', 'e3', 'e4']) for (const profile of ['exact', 'visual']) {
    await expect(page.locator(`#engine-workspaces a[href="/compare/${engine}?profile=${profile}"]`)).toHaveCount(1);
  }
  await expect(page.locator('#engine-workspaces')).not.toContainText('E1');
  await expect(page.locator('#engine-workspaces')).not.toContainText('Research');
  await page.goto('/historical/e1');
  await expect(page.getByLabel('Historical engine').first()).toHaveValue('e1');
  await expect(page.getByText('Historical read-only · excluded from current native qualification.')).toBeVisible();
});

for (const engine of ['e2', 'e3', 'e4'] as const) test(`${engine} active profile selection excludes Research and rejects historical provenance`, async ({ page }) => {
  await page.goto(`/compare/${engine}?profile=visual`);
  await expect(page.getByLabel('Comparison profile')).toHaveValue('visual');
  await expect(page.getByLabel('Comparison profile').locator('option')).toHaveText(['Exact', 'Visual']);
  await expect(page.getByText('Current candidate comparison · matching provenance required.')).toBeVisible();
  const bytes = engine === 'e2' ? gzipSync(strToU8(JSON.stringify(evolutionCanonicalFixture('visual')))) : engine === 'e3' ? evolutionE3Fixture('visual') : makeTinyBomc12({ profile: 'visual' });
  const provenance = await provenanceFor(engine, bytes);
  provenance.producer = { label: 'Unknown synthetic source', sourceTreeSha256: 'f'.repeat(64) };
  provenance.artifact.profile = 'visual';
  await page.getByLabel(engine === 'e4' ? 'BOMC 1.2 file' : 'Artifact', { exact: true }).setInputFiles({ name: `synthetic.${engine === 'e2' ? 'json.gz' : engine === 'e3' ? 'cleanpkg' : 'bomc'}`, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
  await page.getByLabel('Provenance sidecar').setInputFiles({ name: 'synthetic.provenance.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
  await page.getByRole('button', { name: 'Open model file' }).click();
  await expect(page.getByRole('alert')).toContainText(/source tree|producer|candidate/i);
  await expect(page.locator('.run-bar')).toHaveCount(0);
});

test('retired engine and profile cannot be opened through active routes', async ({ page }) => {
  for (const route of ['/compare/e1', '/compare/e2?profile=research']) {
    await page.goto(route);
    await expect(page.getByRole('alert')).toContainText('Choose E2, E3, or E4 with Exact or Visual.');
    await expect(page.getByRole('button', { name: 'Open model file' })).toHaveCount(0);
  }
});

test('catalog discovery separates active and explicitly historical scopes', async ({ request }) => {
  await expect((await request.get('/api/research/catalog')).status()).toBe(200);
  await expect((await request.get('/api/research/catalog?scope=historical&engine=e1')).status()).toBe(200);
  await expect((await request.get('/api/research/catalog?scope=unknown')).status()).toBe(400);
});

const measuredCandidate = '72a9a4a851a9e927b0cbf0e352daf256cd7cdacf0326ae530fdcf7cf851c86a8';
async function candidateFixture(engine: 'e2' | 'e3' | 'e4', profile: 'exact' | 'visual') {
  let bytes: Uint8Array;
  if (engine === 'e2') {
    const graph = evolutionCanonicalFixture(profile);
    graph.evolution.source_tree_sha256 = measuredCandidate;
    bytes = gzipSync(strToU8(JSON.stringify(graph)));
  } else if (engine === 'e3') {
    const { unzipSync, zipSync } = await import('fflate');
    const entries = unzipSync(evolutionE3Fixture(profile));
    const manifest = JSON.parse(new TextDecoder().decode(entries['manifest.json']));
    manifest.evolution.source_tree_sha256 = measuredCandidate;
    entries['manifest.json'] = strToU8(JSON.stringify(manifest));
    bytes = zipSync(entries);
  } else bytes = makeTinyBomc12({ profile });
  const provenance = await provenanceFor(engine, bytes);
  provenance.producer = { label: 'SYNTHETIC ROUTE FIXTURE — NOT A NATIVE EXPORT', sourceTreeSha256: measuredCandidate };
  provenance.artifact.profile = profile;
  provenance.model.id = `synthetic-candidate-${engine}-${profile}`;
  return { bytes, provenance };
}

for (const engine of ['e2', 'e3', 'e4'] as const) for (const profile of ['exact', 'visual'] as const) {
  test(`${engine} ${profile} synthetic candidate renders, saves current evidence and preserves it on decoded profile rejection`, async ({ page }) => {
    const fixture = await candidateFixture(engine, profile);
    await page.goto(`/compare/${engine}?profile=${profile}`);
    const stage = async (bytes: Uint8Array, provenance: unknown) => {
      await page.getByLabel(engine === 'e4' ? 'BOMC 1.2 file' : 'Artifact', { exact: true }).setInputFiles({ name: `synthetic-candidate.${engine === 'e2' ? 'json.gz' : engine === 'e3' ? 'cleanpkg' : 'bomc'}`, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
      await page.getByLabel('Provenance sidecar').setInputFiles({ name: 'synthetic.provenance.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
      await page.getByRole('button', { name: 'Open model file' }).click();
    };
    await stage(fixture.bytes, fixture.provenance);
    await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 30000 });
    await expect(page.locator('.run-bar')).toContainText(`${profile.toUpperCase()} · ${engine.toUpperCase()}`);
    await expect(page.locator('.viewport canvas')).toBeVisible();
    await page.getByRole('button', { name: 'Capture and save' }).click();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sibambo-research-dataset-v1') ?? '{}').runs[0]);
    expect(saved.diagnostics.comparisonScope).toBe('dual-profile-v2');
    expect(saved.provenance.producer.sourceTreeSha256).toBe(measuredCandidate);
    expect(saved.profile).toBe(profile);
    expect(saved.measurements.fileBytes).toBe(fixture.bytes.byteLength);
    expect(saved.renderer.ready).toBe(true);

    const rejected = await candidateFixture(engine, profile === 'exact' ? 'visual' : 'exact');
    rejected.provenance.artifact.profile = profile;
    await stage(rejected.bytes, rejected.provenance);
    await expect(page.getByRole('alert')).toContainText(/profile/i);
    await expect(page.locator('.run-bar')).toContainText('Renderer ready');
    await expect(page.locator('.run-bar')).toContainText(`${profile.toUpperCase()} · ${engine.toUpperCase()}`);
    await expect(page.locator('.viewport canvas')).toBeVisible();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sibambo-research-dataset-v1') ?? '{}').runs[0].id)).toBe(saved.id);
  });
}
