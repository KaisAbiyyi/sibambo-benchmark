import { expect, test } from '@playwright/test';

test('opens the Research 01 paper-readiness workspace', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Prepare paper evidence/ }).click();
  await expect(page.getByRole('heading', { name: 'Evidence package and architect study' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Build a reproducible Exact size package' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Architect evaluation: Exact versus Visual' })).toBeVisible();
  await expect(page.getByText('No eligible Exact/Visual pair is available yet.')).toBeVisible();
  await expect(page.getByText('The selected binaries are not uploaded to GitHub, Vercel or a server.')).toBeVisible();
});

test('builds and downloads a browser-local source-to-BOMC package', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Prepare paper evidence/ }).click();
  await page.getByLabel('Model ID').fill('house-test');
  await page.getByLabel('Original SketchUp source (.skp)').setInputFiles({
    name: 'house.skp',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('synthetic source bytes')
  });
  const bomc = Buffer.alloc(32);
  Buffer.from([0x42, 0x4f, 0x4d, 0x43, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bomc);
  bomc.writeUInt16LE(1, 8);
  bomc.writeUInt16LE(2, 10);
  await page.getByLabel('BOMC 1.2 Exact output (.bomc)').setInputFiles({
    name: 'house-exact.bomc',
    mimeType: 'application/octet-stream',
    buffer: bomc
  });
  await page.getByRole('button', { name: 'Build evidence ZIP' }).click();
  await expect(page.getByText(/Evidence ZIP prepared/)).toBeVisible();
  await expect(page.getByText('NOT_RUN', { exact: true }).first()).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Download sibambo-research-01-house-test-/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^sibambo-research-01-house-test-.*\.zip$/);
});
