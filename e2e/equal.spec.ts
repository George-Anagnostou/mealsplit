import { expect, test } from './fixtures';
import { addFriend, tab } from './helpers';

test('plain receipt jumps directly to people and equal split', async ({ page }) => {
  await page.goto('/');
  await addFriend(page, 'Casey');
  await tab(page, 'Receipt').click();
  await page.getByLabel('Receipt text').fill('2x Lunch 10\nTax 2');
  await page.getByRole('button', { name: 'Parse & choose people' }).click();
  await page.getByRole('button', { name: /Split equally with me/ }).click();
  const card = page.locator('.pcard', { hasText: 'Casey' });
  await expect(card.locator('.big')).toHaveText('$11.00');
  await expect(card.getByRole('button', { name: 'Copy message' })).toBeVisible();
});
