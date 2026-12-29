import { expect, test } from './fixtures';
import { addFriend, parseText, tab } from './helpers';

// WebKit can bypass Playwright routing once the service worker takes control.
// Keep API requests observable here; pwa.spec.ts exercises the real worker.
test.use({ serviceWorkers: 'block' });

test('server history protects shared contacts and reports payment errors', async ({ page }) => {
  await page.goto('/');
  await parseText(page, 'Pizza 12.00');
  await addFriend(page, 'Sam');
  await page.getByRole('button', { name: /Split equally with me/ }).click();
  await page.getByRole('button', { name: 'New bill' }).click();
  await tab(page, 'History').click();
  await expect(page.getByRole('button', { name: 'Refresh history' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Clear all data' })).toHaveCount(0);
  await expect(page.getByLabel('Import file')).toHaveCount(0);
  await page.locator('.history .meal').click();
  const paid = page.getByRole('checkbox', { name: 'Paid', exact: true });
  await page.route('**/people/*', (r) => r.abort());
  const failedPayment = page.waitForEvent('requestfailed', (r) => r.method() === 'PATCH');
  await paid.click();
  await failedPayment;
  await expect(page.getByText(/Could not confirm payment/)).toBeVisible();
  await expect(paid).not.toBeChecked();
  await page.unroute('**/people/*');
  await paid.click();
  await expect(paid).toBeChecked();
  await page.getByRole('button', { name: '‹ History' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export' }).click(),
  ]);
  const data = JSON.parse(
    await (await import('node:fs/promises')).readFile(await download.path(), 'utf8'),
  );
  expect(data.meals[0].people[0].paidAt).toBeGreaterThan(0);
  await page.locator('.history .meal').click();
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Delete saved meal' }).click();
  await expect(page.locator('.history .meal')).toHaveCount(0);
  expect(await (await page.request.get('/api/contacts')).json()).toHaveLength(1);
});

test('loading server history never writes it back', async ({ page }) => {
  await page.goto('/');
  await parseText(page, 'Pizza 12.00');
  await page.getByRole('button', { name: 'New bill' }).click();
  await tab(page, 'History').click();
  await expect
    .poll(async () => (await (await page.request.get('/api/meals')).json()).length)
    .toBe(1);
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PUT') writes.push(r.url());
  });
  await page.reload();
  await expect(page.locator('.history .meal')).toHaveCount(1);
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
  expect(writes).toEqual([]);
});

test('a failed save survives a reload and retries without duplicates', async ({ page }) => {
  await page.route('**/api/meals/*', (r) => r.abort());
  await page.goto('/');
  await parseText(page, 'Lunch 5.00');
  await addFriend(page, 'Sam');
  const failedSave = page.waitForEvent(
    'requestfailed',
    (r) => r.method() === 'PUT' && r.url().includes('/api/meals/'),
  );
  await page.getByRole('button', { name: 'New bill' }).click();
  await failedSave;
  await tab(page, 'History').click();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await page.unroute('**/api/meals/*');
  await page.reload();
  await expect(page.locator('.history .meal')).toHaveCount(1);
  await expect(page.locator('.history .meal')).toContainText('Lunch');
  await page.reload();
  await expect(page.locator('.history .meal')).toHaveCount(1);
});
