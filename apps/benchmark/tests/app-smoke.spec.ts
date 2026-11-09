import { expect, test } from '@playwright/test';

test('serves an app-specific build identity', async ({ page }) => {
	await page.goto('/dataset');
	await expect(page.locator('[data-app="benchmark"]')).toBeVisible();
	await expect(page.getByRole('heading', { level: 1, name: 'Choose a Benchmark task' })).toBeVisible();
	await expect(page.getByTestId('build-fingerprint')).toHaveText(/^[a-f0-9]{64}$/);
	const response = await page.request.get('/__build.json');
	expect(response.ok()).toBeTruthy();
	expect(await response.json()).toMatchObject({ app: 'benchmark', fingerprintScheme: 'sibambo-app-closure-sha256-v1' });
	const catalog = await page.request.get('/api/research/catalog?engine=e4');
	expect(catalog.ok()).toBeTruthy();
	const captures = await catalog.json() as Array<{ id: string; url: string; provenance: { engine: string } }>;
	expect(captures.every((capture) => capture.provenance.engine === 'e4' && capture.url.startsWith('/api/research/artifacts/'))).toBeTruthy();
	expect(JSON.stringify(captures)).not.toMatch(/skps[\\/]/i);
});

test('the front door is the benchmark form; saved results live at /dataset', async ({ page }) => {
	await page.goto('/');
	await expect(page).toHaveURL(/\/benchmark$/);
	await expect(page.getByRole('heading', { level: 1, name: 'New benchmark' })).toBeVisible();
	await expect(page.getByLabel('Format', { exact: true })).toBeVisible();
	await page.getByRole('link', { name: 'Saved results', exact: true }).first().click();
	await expect(page).toHaveURL(/\/dataset$/);
});
