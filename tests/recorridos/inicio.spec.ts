import { expect, test } from '@playwright/test';

test('la página abre en tamaño celular con la pantalla de ingreso', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByText('Cygnus', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await expect(page.getByLabel('Usuario')).toBeVisible();
  await expect(page.getByLabel('Contraseña')).toBeVisible();
});

test('una contraseña errada muestra el error sin salir del ingreso', async ({ page }) => {
  await page.route('**/auth/v1/token**', (r) => r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_grant', error_code: 'invalid_credentials', msg: 'Invalid login credentials' }) }));
  await page.goto('./');
  await page.getByLabel('Usuario').fill('nadie');
  await page.getByLabel('Contraseña').fill('equivocada123');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
});
