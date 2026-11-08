import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { E4_PROVENANCE_POLICY_V1 } from '@sibambo/provenance/policies/e4-v1';
import { makeTinyBomc12 } from '../../../tooling/test-fixtures/tiny-bomc';

type Profile = 'visual' | 'research' | 'exact';
type HistoricalEngine = 'e1' | 'e2' | 'e3';
type FixtureRow = { engine: HistoricalEngine; profile: Profile; file: string; bytes: number; sha256: string; sourceTreeSha256: string };

const fixtureRoot = fileURLToPath(new URL('../unit/fixtures/evolution-profile-parity/', import.meta.url));
const fixtureManifest = JSON.parse(readFileSync(new URL('../unit/fixtures/evolution-profile-parity/manifest.json', import.meta.url), 'utf8')) as { rows: FixtureRow[] };

async function downloadRun(page: Page) {
	const pending = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Download JSON' }).click();
	const download = await pending;
	const path = await download.path();
	if (!path) throw new Error('Download path unavailable');
	return JSON.parse(await readFile(path, 'utf8'));
}

for (const row of fixtureManifest.rows) {
	test(`${row.engine.toUpperCase()} ${row.profile} Ruby artifact renders with texture, scene and clip evidence`, async ({ page }) => {
		test.setTimeout(60_000);
		const bytes = Buffer.from(readFileSync(join(fixtureRoot, row.file)));
		const format = row.engine === 'e1' ? 'tiered-json' : row.engine === 'e2' ? 'canonical-v3' : 'cleanpkg';
		const provenance = {
			schema: 'sibambo-research-provenance-v1', engine: row.engine,
			artifact: { sha256: row.sha256, bytes: row.bytes, format, profile: row.profile },
			producer: { label: 'Ruby Evolution browser fixture', sourceTreeSha256: row.sourceTreeSha256 },
			model: { id: `ruby-${row.engine}-${row.profile}` },
			capture: { id: `ruby-${row.engine}-${row.profile}`, exportedAt: '2026-10-15T00:00:00Z', evidence: 'Synthetic Ruby writer fixture', method: 'exporter-capture' }
		};

		await page.goto(`/historical/${row.engine}`);
		await page.getByLabel('Artifact').setInputFiles({ name: row.file, mimeType: 'application/octet-stream', buffer: bytes });
		await page.getByLabel('Provenance sidecar').setInputFiles({ name: `${row.file}.provenance.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
		await page.getByRole('button', { name: 'Open model file' }).click();
		await expect(page.locator('.run-bar')).toContainText(`${row.profile.toUpperCase()} · ${row.engine.toUpperCase()}`, { timeout: 30_000 });
		await expect(page.locator('.evidence-label')).toHaveText('Provenance matched');
		await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 30_000 });
		await expect(page.locator('.viewport canvas')).toBeVisible();
		await expect(page.locator('aside')).toContainText('1 assets');
		const scene = page.getByLabel('Scene');
		await expect(scene).toHaveCount(1);
		await expect(scene.locator('option')).toHaveCount(2);
		await scene.selectOption('scene:two');
		await expect(page.getByRole('alert')).toHaveCount(0);
		expect((await page.locator('.viewport canvas').screenshot()).byteLength).toBeGreaterThan(100);

		await page.getByRole('button', { name: 'Capture and save' }).click();
		const run = await downloadRun(page) as { profile: string; measurements: { textures: number; sceneCount: number; clipPlaneCount: number }; renderer: { ready: boolean } | null; screenshot: string | null };
		expect(run.profile).toBe(row.profile);
		expect(run.measurements.textures).toBe(1);
		expect(run.measurements.sceneCount).toBe(2);
		expect(run.measurements.clipPlaneCount).toBe(1);
		expect(run.renderer?.ready).toBe(true);
		expect(run.screenshot).toMatch(/^data:image\/png;base64,/);
	});
}

for (const profile of ['visual', 'research', 'exact'] as const) {
	test(`E4 ${profile} reference profile renders through the same Benchmark evidence flow`, async ({ page }) => {
		const bytes = Buffer.from(makeTinyBomc12({ profile }));
		const sha256 = createHash('sha256').update(bytes).digest('hex');
		const provenance = {
			schema: 'sibambo-research-provenance-v1', engine: 'e4',
			artifact: { sha256, bytes: bytes.byteLength, format: 'bomc-1.2', profile },
			producer: { label: 'Synthetic E4 parity fixture', sourceTreeSha256: E4_PROVENANCE_POLICY_V1.producer.sourceTreeSha256![0] },
			model: { id: `e4-${profile}-parity` },
			capture: { id: `e4-${profile}-parity`, exportedAt: '2026-10-15T00:00:00Z', evidence: 'Synthetic E4 profile fixture', method: 'operator-attested' }
		};
		await page.goto('/capture');
		await page.getByLabel('BOMC 1.2 file').setInputFiles({ name: `e4-${profile}.bomc`, mimeType: 'application/octet-stream', buffer: bytes });
		await page.getByLabel('Provenance sidecar').setInputFiles({ name: `e4-${profile}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
		await page.getByRole('button', { name: 'Open model file' }).click();
		await expect(page.locator('.run-bar')).toContainText(`${profile.toUpperCase()} · E4`, { timeout: 30_000 });
		await expect(page.locator('.evidence-label')).toHaveText('Provenance matched');
		await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 30_000 });
		await expect(page.locator('.viewport canvas')).toBeVisible();
	});
}
