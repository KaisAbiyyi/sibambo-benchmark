import { expect, test } from '@playwright/test';

test('dark theme applies to Benchmark dataset, capture, and historical workspaces at desktop and mobile sizes', async ({ page }) => {
	await page.emulateMedia({ colorScheme: 'dark' });
	for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
		await page.setViewportSize(viewport);
		for (const route of ['/dataset', '/capture', '/historical/e2']) {
			await page.goto(route);
			await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
			if (route === '/dataset') {
				await expect(page.locator('.engine').first()).toHaveCSS('background-color', 'rgb(28, 33, 39)');
			} else {
				await expect(page.locator('.guided-panel').first()).toHaveCSS('background-color', 'rgb(28, 33, 39)');
			}
		}
	}
});
