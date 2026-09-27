import { expect, test } from '@playwright/test';

test('serves an app-specific build identity', async ({ page }) => {
	await page.goto('/');
	await expect(page.locator('[data-app="benchmark"]')).toBeVisible();
	await expect(page.getByRole('heading', { level: 1, name: /Benchmark runs and visual review/ })).toBeVisible();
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
