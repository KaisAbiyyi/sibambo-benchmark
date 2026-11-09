import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { makeTinyBomc12 } from '../../../tooling/test-fixtures/tiny-bomc';

// The ONE core journey: Format → Files → Load 3D → automatic performance → optional comment → Save Benchmark.
const LOADED = 'Loaded. Performance was measured automatically.';
const SAVED = 'Benchmark saved on this browser.';
const status = (page: Page) => page.getByTestId('benchmark-status');
const sha256 = (bytes: Buffer | Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function demoFile(page: Page, id: 'glb-standard' | 'glb-meshopt' | 'glb-draco') {
	const dataset = await (await page.request.get('/five-way-demo/dataset.json')).json() as Record<string, { file: string }>;
	const response = await page.request.get('/five-way-demo/' + dataset[id].file);
	expect(response.ok()).toBe(true);
	return { name: dataset[id].file, mimeType: 'model/gltf-binary', buffer: await response.body() };
}

test('the form offers every existing representation in one selector', async ({ page }) => {
	await page.goto('/benchmark');
	const select = page.getByLabel('Format', { exact: true });
	await expect(select).toBeEnabled();
	const labels = await select.locator('option').allTextContents();
	for (const expected of ['BOMC 1.2 · Exact', 'BOMC 1.2 · Visual', 'BOMC 1.2 · Research', 'GLB · Standard', 'GLB · Meshopt', 'GLB · Draco',
		'CleanPKG ZIP · Exact', 'CleanPKG ZIP · Visual', 'Canonical JSON v3 · Exact', 'Canonical JSON v3 · Visual']) {
		expect(labels, expected).toContain(expected);
	}
	// The default view is only: format, two file pickers and one action. Everything else is secondary or unlocks later.
	await expect(page.getByRole('button', { name: 'Load 3D' })).toBeDisabled();
	await expect(page.getByRole('button', { name: 'Save Benchmark' })).toBeDisabled();
	await expect(page.getByText('Your model will appear here.')).toBeVisible();
});

test('BOMC: choose files → Load 3D → automatic measurements → comment → Save Benchmark', async ({ page }) => {
	await page.goto('/benchmark');
	const artifact = Buffer.from(makeTinyBomc12({ profile: 'exact' }));
	await page.getByLabel('Exported model file').setInputFiles({ name: 'tiny.bomc', mimeType: 'application/octet-stream', buffer: artifact });
	await page.getByRole('button', { name: 'Load 3D' }).click();
	await expect(status(page)).toHaveText(LOADED);
	await expect(page.getByTestId('load-state')).toHaveText('Loaded');
	await expect(page.getByTestId('benchmark-viewport').locator('canvas')).toBeVisible();
	const stats = page.getByLabel('Automatically captured performance').locator('dl > div');
	await expect(stats).toHaveCount(5);
	for (const label of ['File size', 'First picture', 'Fully ready', 'Triangles', 'Draw calls']) await expect(page.getByLabel('Automatically captured performance')).toContainText(label);
	await expect(page.getByLabel('Automatically captured performance').locator('.bm-evidence')).toHaveText('File-only');
	// Unverifiable evidence is stated plainly, never hidden.
	await page.getByText('All measurements and evidence status').click();
	await expect(page.getByLabel('Automatically captured performance')).toContainText('not independently verified');
	await expect(page.getByLabel('Automatically captured performance')).toContainText('NOT_RUN');
	await page.getByLabel('Visual comment').fill('Edges look right.');
	await page.getByRole('button', { name: 'Save Benchmark' }).click();
	await expect(status(page)).toHaveText(SAVED);
	await expect(page.getByRole('button', { name: 'Save Benchmark' })).toBeDisabled();
	await expect(page.getByText('Benchmark saved.')).toBeVisible();
	await page.getByRole('button', { name: 'View saved benchmark' }).click();
	await expect(page.getByRole('article', { name: 'Saved benchmark' })).toContainText('Edges look right.');
	await expect(page.getByRole('article', { name: 'Saved benchmark' })).toContainText(sha256(artifact));
	await page.getByRole('button', { name: 'Start another' }).click();
	await expect(page.getByRole('button', { name: 'Load 3D' })).toBeDisabled();
	await expect(page.getByLabel('Visual comment')).toHaveValue('');
});

for (const [id, option, codec] of [['glb-standard', 'GLB · Standard', 'Standard'], ['glb-meshopt', 'GLB · Meshopt', 'Meshopt'], ['glb-draco', 'GLB · Draco', 'Draco']] as const) {
	test(`${option}: loads through the GLB pipeline, measures automatically and saves honest evidence`, async ({ page }) => {
		test.setTimeout(90_000);
		const file = await demoFile(page, id);
		await page.goto('/benchmark');
		await page.getByLabel('Format', { exact: true }).selectOption(id);
		await page.getByLabel('Exported model file').setInputFiles(file);
		await page.getByRole('button', { name: 'Load 3D' }).click();
		await expect(status(page)).toHaveText(LOADED, { timeout: 45_000 });
		await expect(page.getByTestId('benchmark-viewport').locator('canvas')).toBeVisible();
		await expect(page.getByLabel('Automatically captured performance')).toContainText('First picture');
		await page.getByText('All measurements and evidence status').click();
		const evidence = page.getByLabel('Automatically captured performance');
		await expect(evidence).toContainText('exporter name, version and options were not supplied');
		if (id !== 'glb-standard') await expect(evidence).toContainText('compression lineage is not verified');
		await page.getByLabel('Visual comment').fill(`${codec} looks fine`);
		await page.getByRole('button', { name: 'Save Benchmark' }).click();
		await expect(status(page)).toHaveText(SAVED);
		await page.locator('details#saved > summary').click();
		const pending = page.waitForEvent('download');
		await page.getByRole('button', { name: 'Export GLB JSON' }).click();
		const exported = JSON.parse(await readFile((await (await pending).path())!, 'utf8'));
		expect(exported.trials).toHaveLength(1);
		expect(exported.trials[0]).toMatchObject({
			variant: id, status: 'PASS', semantics: 'NOT_RUN', synthetic: false,
			review: { notes: `${codec} looks fine` },
			artifact: { name: file.name, bytes: file.buffer.length, sha256: sha256(file.buffer) }
		});
		expect(exported.trials[0].fullyReadyMs).toBeGreaterThan(0);
		expect(exported.trials[0].artifact.issues.join(' ')).toContain('not supplied'); // provenance is never fabricated
		// The saved record is the same one the Five-way research page reads.
		await page.goto('/five-way');
		await expect(page.locator('tbody tr')).toHaveCount(1);
	});
}

test('a GLB that does not match the selected codec is refused with a clear message', async ({ page }) => {
	const meshopt = await demoFile(page, 'glb-meshopt');
	await page.goto('/benchmark');
	await page.getByLabel('Format', { exact: true }).selectOption('glb-draco');
	await page.getByLabel('Exported model file').setInputFiles(meshopt);
	await page.getByRole('button', { name: 'Load 3D' }).click();
	await expect(page.getByRole('alert')).toContainText('Draco extension missing or mixed codec');
	await expect(page.getByRole('button', { name: 'Save Benchmark' })).toBeDisabled();
});

test('390 px: the whole journey fits without sideways scrolling', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/benchmark');
	await page.getByLabel('Exported model file').setInputFiles({ name: 'tiny.bomc', mimeType: 'application/octet-stream', buffer: Buffer.from(makeTinyBomc12({ profile: 'exact' })) });
	await page.getByRole('button', { name: 'Load 3D' }).click();
	await expect(status(page)).toHaveText(LOADED);
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(1);
	for (const name of ['Load 3D', 'Save Benchmark']) {
		const box = await page.getByRole('button', { name }).boundingBox();
		expect(box!.height).toBeGreaterThanOrEqual(44);
	}
});
