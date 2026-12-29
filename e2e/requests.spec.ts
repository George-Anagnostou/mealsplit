import { expect, test } from './fixtures';
import { addFriend, tab } from './helpers';

test('paste named rows, review, and prepare a request without marking it sent', async ({
  page,
}) => {
  await page.goto('/');
  await addFriend(page, 'Sam', '@sam-1');
  await tab(page, 'Receipt').click();
  const input = page.getByLabel('Receipt text');
  await input.fill('Soup 10 | Sami');
  const review = page.getByRole('button', { name: 'Review requests' });
  await review.click();
  await expect(page.getByRole('alert')).toContainText('Sami');
  await input.fill('Soup 10 | Sam\nTip 3 | Me, @sam-1');
  await review.click();
  const request = page.getByRole('link', { name: 'Request on Venmo' });
  await expect(request).toHaveAttribute('href', /recipients=sam-1&amount=11.50/);
  // Do not navigate to a real payment provider.
  await request.evaluate((el) => el.addEventListener('click', (e) => e.preventDefault()));
  await request.click();
  await expect
    .poll(async () => (await (await page.request.get('/api/meals')).json())[0]?.people[0])
    .toMatchObject({ name: 'Sam', shareC: 1150, requestedAt: null });
  await tab(page, 'History').click();
  await page.locator('.meal').click();
  await page.getByRole('checkbox', { name: 'Paid', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Paid', exact: true })).toBeChecked();
  await expect(request).toHaveCount(0);
});
