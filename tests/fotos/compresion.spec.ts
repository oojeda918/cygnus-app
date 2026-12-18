// T008 · Compresión de fotos en un navegador real (Chromium en tamaño celular).
// Se generan 10 "recibos" del tamaño de una foto de celular (4032×3024, con grano y GPS en el EXIF);
// no se usan fotos reales (A4). El módulo src/fotos/comprimir.ts se carga tal cual, sin empaquetar.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import ts from 'typescript';

const fuente = readFileSync('src/fotos/comprimir.ts', 'utf8');
const js = ts.transpileModule(fuente, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;

interface Resultado {
  original: number; bytes: number; ancho: number; alto: number; tipo: string;
  entradaTieneGps: boolean; salidaTieneExif: boolean;
}

test('10 recibos quedan ≤ 200 KB en promedio, lado mayor ≥ 1280 px y sin GPS', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('about:blank');
  await page.addScriptTag({ type: 'module', content: `${js}\nwindow.comprimirFoto = comprimirFoto; window.listo = true;` });
  await page.waitForFunction(() => (window as unknown as { listo?: boolean }).listo === true);

  const resultados: Resultado[] = await page.evaluate(async () => {
    // EXIF mínimo con GPS (latitud 4°36' N) para comprobar que se elimina
    function exifConGps(): Uint8Array {
      const b: number[] = [];
      const u16 = (v: number) => b.push(v & 255, (v >> 8) & 255);
      const u32 = (v: number) => { u16(v & 0xffff); u16(v >>> 16); };
      b.push(0x49, 0x49); u16(42); u32(8);                  // TIFF little-endian, IFD0 en 8
      u16(1); u16(0x8825); u16(4); u32(1); u32(26); u32(0);   // IFD0: puntero al IFD de GPS (26)
      u16(2);                                                 // IFD de GPS: 2 entradas
      u16(1); u16(2); u32(2); b.push(78, 0, 0, 0);            // GPSLatitudeRef = "N"
      u16(2); u16(5); u32(3); u32(56);                        // GPSLatitude -> 3 racionales en 56
      u32(0);
      for (const [n, d] of [[4, 1], [36, 1], [0, 1]] as const) { u32(n); u32(d); }
      const tiff = new Uint8Array(b);
      const cab = new TextEncoder().encode('Exif\0\0');
      const largo = 2 + cab.length + tiff.length;
      const app1 = new Uint8Array(4 + cab.length + tiff.length);
      app1.set([0xff, 0xe1, largo >> 8, largo & 255]);
      app1.set(cab, 4);
      app1.set(tiff, 4 + cab.length);
      return app1;
    }
    function contiene(bytes: Uint8Array, texto: string): boolean {
      const t = new TextEncoder().encode(texto);
      afuera: for (let i = 0; i <= bytes.length - t.length; i++) {
        for (let j = 0; j < t.length; j++) if (bytes[i + j] !== t[j]) continue afuera;
        return true;
      }
      return false;
    }
    async function recibo(n: number): Promise<Blob> {
      const c = document.createElement('canvas');
      c.width = 4032; c.height = 3024;
      const g = c.getContext('2d')!;
      g.fillStyle = '#5a4a3a'; g.fillRect(0, 0, c.width, c.height);         // mesa
      g.save(); g.translate(2016, 1512); g.rotate((n - 5) * 0.02);
      g.fillStyle = '#f4f1ea'; g.fillRect(-900, -1400, 1800, 2800);         // papel
      g.fillStyle = '#222'; g.font = 'bold 64px monospace';
      g.fillText(`DISTRIBUIDORA ${n}`, -800, -1250);
      g.font = '48px monospace';
      for (let i = 0; i < 28; i++) {
        const linea = `${String(i + 1).padStart(2, '0')} Producto ${i * 7 + n}`.padEnd(26, '.');
        g.fillText(`${linea} $${(4000 + i * 1300 * n).toLocaleString('es-CO')}`, -820, -1120 + i * 82);
      }
      g.font = 'bold 72px monospace';
      g.fillText(`TOTAL $${(137000 * n).toLocaleString('es-CO')}`, -800, 1250);
      g.restore();
      // grano de cámara
      const img = g.getImageData(0, 0, c.width, c.height);
      let s = n * 9301 + 49297;
      for (let i = 0; i < img.data.length; i += 4) {
        s = (s * 9301 + 49297) % 233280;
        const ruido = (s / 233280 - 0.5) * 24;
        img.data[i] = img.data[i]! + ruido;
        img.data[i + 1] = img.data[i + 1]! + ruido;
        img.data[i + 2] = img.data[i + 2]! + ruido;
      }
      g.putImageData(img, 0, 0);
      const jpg = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.92));
      const bytes = new Uint8Array(await jpg.arrayBuffer());
      const exif = exifConGps();
      const conGps = new Uint8Array(bytes.length + exif.length);
      conGps.set(bytes.subarray(0, 2));
      conGps.set(exif, 2);
      conGps.set(bytes.subarray(2), 2 + exif.length);
      return new Blob([conGps], { type: 'image/jpeg' });
    }

    type Comprimir = (b: Blob) => Promise<{ blob: Blob; ancho: number; alto: number; tipo: string }>;
    const comprimir = (window as unknown as { comprimirFoto: Comprimir }).comprimirFoto;
    const salida = [];
    for (let n = 1; n <= 10; n++) {
      const original = await recibo(n);
      const entradaTieneGps = contiene(new Uint8Array(await original.arrayBuffer()), 'Exif');
      const f = await comprimir(original);
      const bytes = new Uint8Array(await f.blob.arrayBuffer());
      salida.push({
        original: original.size, bytes: f.blob.size, ancho: f.ancho, alto: f.alto, tipo: f.tipo,
        entradaTieneGps, salidaTieneExif: contiene(bytes, 'Exif') || contiene(bytes, 'EXIF'),
      });
    }
    return salida;
  });

  console.table(resultados);
  const promedio = resultados.reduce((s, r) => s + r.bytes, 0) / resultados.length;
  expect(promedio).toBeLessThanOrEqual(200 * 1024);
  for (const r of resultados) {
    expect(r.entradaTieneGps).toBe(true);
    expect(r.salidaTieneExif).toBe(false);
    expect(Math.max(r.ancho, r.alto)).toBeGreaterThanOrEqual(1280);
    expect(r.bytes).toBeLessThanOrEqual(400 * 1024); // límite del bucket
    expect(['image/webp', 'image/jpeg']).toContain(r.tipo);
  }
});
