import { expect, test } from '@playwright/test';

test('la página abre en tamaño celular', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'Cygnus' })).toBeVisible();
});
