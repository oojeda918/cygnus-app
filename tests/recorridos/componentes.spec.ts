// T016 · Componentes base en tamaño celular, en el muestrario.
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/muestrario.html');
});

test('el monto se escribe con teclado numérico y se ve $4.000', async ({ page }) => {
  const monto = page.getByLabel('¿Cuánto pagaste?');
  await expect(monto).toHaveAttribute('inputmode', 'numeric');
  await monto.pressSequentially('4000');
  await expect(monto).toHaveValue('$4.000');
});

test('el error sale encima del botón y el estado pasa a guardado', async ({ page }) => {
  const boton = page.getByRole('button', { name: 'Guardar' });
  await boton.click();
  const aviso = page.getByRole('alert').filter({ hasText: 'Escribe cuánto pagaste.' });
  await expect(aviso).toBeVisible();
  const cajaAviso = await aviso.boundingBox();
  const cajaBoton = await boton.boundingBox();
  expect(cajaAviso!.y).toBeLessThan(cajaBoton!.y);
  await page.getByLabel('¿Cuánto pagaste?').fill('5000');
  await boton.click();
  await expect(aviso).toBeHidden();
  await expect(page.getByRole('status')).toHaveText('Todo guardado');
  await page.getByRole('button', { name: 'Simular sin señal' }).click();
  await expect(page.getByRole('status')).toContainText('Sin señal');
});

test('la planilla deja escribir cantidades y suma el total', async ({ page }) => {
  await page.getByLabel('Cantidad de Poker').fill('5');
  await page.getByLabel('Cantidad de Aguardiente media').fill('2');
  await expect(page.locator('[data-total]')).toHaveText('$110.000');
});

test('la cámara abre solo la cámara trasera y muestra la foto comprimida', async ({ page }) => {
  const entrada = page.locator('input[type=file]');
  await expect(entrada).toHaveAttribute('capture', 'environment');
  await expect(entrada).toHaveAttribute('accept', 'image/*');
  // una "foto" de 3000×2000 generada en el navegador
  const bytes = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 3000; c.height = 2000;
    const g = c.getContext('2d')!;
    g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, 3000, 2000);
    g.fillStyle = '#222'; g.font = '80px monospace'; g.fillText('RECIBO $4.000', 200, 300);
    const b = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), 'image/jpeg', 0.9));
    return Array.from(new Uint8Array(await b.arrayBuffer()));
  });
  await entrada.setInputFiles({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(bytes) });
  await expect(page.getByAltText('Foto tomada')).toBeVisible();
  await expect(page.locator('[data-foto]')).toContainText('Foto lista · 1600×1067');
  await expect(page.getByRole('button', { name: 'Repetir foto' })).toBeVisible();
});

test('nada se sale de la pantalla a 360 px', async ({ page }) => {
  const ancho = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(ancho).toBeLessThanOrEqual(360);
});
