import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import type { EngineId, EngineFormat } from '@sibambo/contracts';
import { bytesFor } from '../../../tests/research-fixtures';
import { delayViewportMount, releaseViewportAdapter, viewportAdapterRequestCount, waitForViewportMount } from './helpers/delayed-viewport-mount';

const historical: Record<'e1' | 'e2' | 'e3', { format: EngineFormat; profile: string; producerCommit: string; fileName: string }> = {
	e1: { format: 'tiered-json', profile: 'standard', producerCommit: 'abdc70bbfd176c481be4a6a3e71f4a9944d4faee', fileName: 'synthetic-e1.json' },
	e2: { format: 'canonical-v3', profile: 'canonical', producerCommit: '657d8671a66a78d643935d891e5c8b07154b8948', fileName: 'synthetic-e2.json' },
	e3: { format: 'cleanpkg', profile: 'cleanpkg', producerCommit: 'd245b6873a992c87f7647c6b816c13e6ab7815e0', fileName: 'synthetic-e3.cleanpkg' }
};

type ExportedHistoricalRun = {
	screenshot: string | null;
	measurements: Record<string, number | string | boolean | null>;
	diagnostics: { instrumentManifest?: Record<string, unknown> };
};

async function downloadObservation(page: Page): Promise<ExportedHistoricalRun> {
	const pending = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Download JSON' }).click();
	const download = await pending;
	return JSON.parse(await readFile((await download.path())!, 'utf8')) as ExportedHistoricalRun;
}

function expectPortableBuildIdentity(identity?: Record<string, unknown>) {
	expect(identity).toMatchObject({
		schema: 'sibambo-app-build-identity-v2', app: 'benchmark', version: expect.any(String),
		commit: expect.stringMatching(/^[a-f0-9]{40}$/), dirty: expect.any(Boolean),
		fingerprintScheme: 'sibambo-app-closure-sha256-v1',
		sourceSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		buildConfigSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		lockfileSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		policySha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		dataManifestSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
		packageClosure: expect.arrayContaining([
			expect.objectContaining({ name: '@sibambo/contracts', version: expect.any(String), manifestSha256: expect.stringMatching(/^[a-f0-9]{64}$/) })
		]),
		capturedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/)
	});
}

for (const engine of ['e1', 'e2', 'e3'] as const) {
	test(`${engine.toUpperCase()} synthetic adapter imports, renders, and saves an app-owned observation`, async ({ page }) => {
		const bytes = Buffer.from(bytesFor(engine));
		const config = historical[engine];
		const provenance = {
			schema: 'sibambo-research-provenance-v1', engine: engine as EngineId,
			artifact: { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength, format: config.format, profile: config.profile },
			producer: { label: 'Synthetic adapter fixture — not an exporter capture', commitSha: config.producerCommit },
			model: { id: `synthetic-${engine}-browser` },
			capture: { id: `synthetic-${engine}-browser`, exportedAt: '2026-09-26T00:00:00Z', evidence: 'Generated structural fixture. It is not an exporter capture.', method: 'operator-attested' }
		};

		await page.goto(`/historical/${engine}`);
		await expect(page.locator('.empty h1')).toContainText(engine === 'e1' ? 'Tiered JSON 2.0' : engine === 'e2' ? 'Canonical JSON v3' : 'CleanPKG 1.0');
		await page.getByLabel('Artifact').setInputFiles({ name: config.fileName, mimeType: 'application/octet-stream', buffer: bytes });
		await page.getByLabel('Provenance sidecar').setInputFiles({ name: `${engine}.provenance.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
		await page.getByRole('button', { name: 'Verify and load' }).click();
		await expect(page.locator('.run-bar')).toContainText(`synthetic-${engine}-browser`, { timeout: 30000 });
		await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 30000 });
		await expect(page.getByRole('alert')).toHaveCount(0);
		await page.getByRole('button', { name: 'Capture and save' }).click();
		await expect(page.locator('.notice')).toContainText(`Saved ${engine.toUpperCase()} observation`);
		const observation = await downloadObservation(page);
		expect(observation.screenshot).toMatch(/^data:image\/png;base64,/);
		expectPortableBuildIdentity(observation.diagnostics.instrumentManifest);
		if (engine === 'e1') {
			expect(observation.measurements.entities).toBeNull();
			expect(observation.measurements.instances).toBeNull();
		}
	});
}

test('cancelling delayed historical viewport initialization clears the result and permits another load', async ({ page }) => {
	await delayViewportMount(page);
	const engine = 'e1';
	const config = historical[engine];
	const bytes = Buffer.from(bytesFor(engine));
	const modelId = 'delayed-e1-cancel-test';
	const provenance = {
		schema: 'sibambo-research-provenance-v1', engine: engine as EngineId,
		artifact: { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength, format: config.format, profile: config.profile },
		producer: { label: 'Synthetic delayed-mount fixture', commitSha: config.producerCommit },
		model: { id: modelId },
		capture: { id: `${modelId}-capture`, exportedAt: '2026-09-27T00:00:00Z', evidence: 'Generated structural fixture. It is not an exporter capture.', method: 'operator-attested' }
	};

	await page.goto(`/historical/${engine}?renderer=webgpu`);
	await page.getByLabel('Artifact').setInputFiles({ name: config.fileName, mimeType: 'application/octet-stream', buffer: bytes });
	await page.getByLabel('Provenance sidecar').setInputFiles({ name: `${engine}.provenance.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(provenance)) });
	await page.getByRole('button', { name: 'Verify and load' }).click();
	await waitForViewportMount(page);
	await expect(page.locator('.run-bar strong')).toHaveText(modelId);
	await expect(page.locator('.run-bar')).toContainText('Preparing viewport');

	await page.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByRole('alert')).toContainText('Model load cancelled.');
	await expect(page.locator('.run-bar')).toHaveCount(0);
	await expect(page.locator('.workspace')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Capture and save' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Verify and load' })).toBeEnabled();

	await page.getByRole('button', { name: 'Verify and load' }).click();
	await expect(page.locator('.run-bar strong')).toHaveText(modelId);
	await expect(page.locator('.run-bar')).toContainText('Preparing viewport');
	await expect.poll(() => viewportAdapterRequestCount(page)).toBe(1);
	await releaseViewportAdapter(page, 0);
	await expect.poll(() => viewportAdapterRequestCount(page)).toBe(2);
	await expect(page.locator('.viewport canvas')).toHaveCount(0);
	await releaseViewportAdapter(page, 1);
	await expect(page.locator('.run-bar')).toContainText('Renderer ready', { timeout: 30000 });
	await expect(page.locator('.viewport canvas')).toHaveCount(1);
});
