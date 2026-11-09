import { expect, test } from '@playwright/test';
test('five browser loaders, failed lineage, history and exports',async({page})=>{
 test.setTimeout(180000);await page.goto('/five-way');await page.getByRole('button',{name:'Load public five-way demo'}).click();await expect(page.getByRole('status')).toContainText('Validation complete');
 for(const label of ['GLB Standard','GLB Meshopt','GLB Draco','BOMC Exact','BOMC Visual']){await page.getByRole('button',{name:label,exact:true}).click();await expect(page.getByRole('status')).toContainText('Ready:',{timeout:45000});await expect(page.locator('.viewport canvas')).toBeVisible();}
 await expect(page.locator('tbody tr')).toHaveCount(5);await expect(page.locator('tbody')).not.toContainText('FAIL');
 await page.getByLabel('Architect notes').fill('Synthetic inspection');await page.getByRole('button',{name:'Save review on latest trial'}).click();
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Export JSON + provenance'}).click();const artifact=await pending;const stream=await artifact.createReadStream();let text='';for await(const chunk of stream!)text+=chunk.toString();const data=JSON.parse(text);expect(data.trials).toHaveLength(5);expect(data.trials.every((t:any)=>t.synthetic&&t.status==='PASS'&&t.fullyReadyMs>0)).toBe(true);expect(data.trials[4].review.notes).toBe('Synthetic inspection');
 await page.getByLabel('Declared Standard parent SHA').first().fill('0'.repeat(64));await page.getByRole('button',{name:'GLB Meshopt',exact:true}).click();await expect(page.getByRole('alert')).toContainText('Derivative parent');await expect(page.locator('tbody tr')).toHaveCount(6);await expect(page.locator('tbody tr').last()).toContainText('FAIL');
 await page.reload();await expect(page.locator('tbody tr')).toHaveCount(6);const pendingCsv=page.waitForEvent('download');await page.getByRole('button',{name:'Export raw CSV'}).click();expect((await pendingCsv).suggestedFilename()).toContain('.csv');
});
