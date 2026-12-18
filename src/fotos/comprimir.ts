// T015 · Compresión de fotos en el celular antes de subirlas (research.md, data-model "Fotos M2").
// - Lado mayor 1600 px (baja hasta 1280 px solo si hace falta), nunca agranda.
// - WebP; si el navegador no sabe codificar WebP (algunos iPhone), JPEG.
// - Calidad adaptable hasta quedar en ~200 KB; nunca más de 400 KB (límite del bucket).
// - Volver a dibujar la imagen borra el EXIF completo: sin GPS, sin modelo de celular.
//   La ubicación, si se pide, se guarda aparte en columnas del movimiento.
// Este archivo no importa nada: así lo prueba tests/fotos tal cual en un navegador real.

export const FOTO = {
  ladoMax: 1600,
  ladoMin: 1280,
  objetivoBytes: 200 * 1024,
  maxBytes: 400 * 1024,
  calidadInicial: 0.8,
  calidadMin: 0.4,
} as const;

export type TipoFoto = 'image/webp' | 'image/jpeg';

export interface FotoComprimida {
  blob: Blob;
  tipo: TipoFoto;
  ancho: number;
  alto: number;
}

export class FotoMuyPesada extends Error {
  constructor() {
    super('La foto quedó muy pesada. Tómala otra vez, más cerca y con buena luz.');
    this.name = 'FotoMuyPesada';
  }
}

/** Medidas finales conservando la proporción; nunca agranda. */
export function medidas(ancho: number, alto: number, ladoMax: number): { ancho: number; alto: number } {
  const mayor = Math.max(ancho, alto);
  if (mayor <= ladoMax) return { ancho, alto };
  const f = ladoMax / mayor;
  return { ancho: Math.round(ancho * f), alto: Math.round(alto * f) };
}

/** Lados a intentar, de mayor a menor: 1600, 1440, 1280 (o el tamaño original si es menor). */
export function ladosAIntentar(mayorOriginal: number): number[] {
  const lados = [FOTO.ladoMax, 1440, FOTO.ladoMin].filter((l) => l < mayorOriginal);
  return lados.length > 0 ? lados : [mayorOriginal];
}

function codificar(lienzo: HTMLCanvasElement, tipo: TipoFoto, calidad: number): Promise<Blob | null> {
  return new Promise((r) => lienzo.toBlob(r, tipo, calidad));
}

export async function comprimirFoto(archivo: Blob): Promise<FotoComprimida> {
  // 'from-image' respeta la orientación de la cámara antes de perder el EXIF
  const imagen = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
  try {
    let tipo: TipoFoto = 'image/webp';
    let mejor: FotoComprimida | null = null;

    for (const lado of ladosAIntentar(Math.max(imagen.width, imagen.height))) {
      const m = medidas(imagen.width, imagen.height, lado);
      const lienzo = document.createElement('canvas');
      lienzo.width = m.ancho;
      lienzo.height = m.alto;
      const g = lienzo.getContext('2d');
      if (!g) throw new Error('Este celular no permite procesar la foto.');
      g.imageSmoothingQuality = 'high';
      g.drawImage(imagen, 0, 0, m.ancho, m.alto);

      for (let calidad: number = FOTO.calidadInicial; calidad >= FOTO.calidadMin - 1e-9; calidad -= 0.1) {
        let blob = await codificar(lienzo, tipo, calidad);
        // Si el navegador no codifica WebP devuelve PNG: pasar a JPEG
        if (blob && blob.type !== tipo && tipo === 'image/webp') {
          tipo = 'image/jpeg';
          blob = await codificar(lienzo, tipo, calidad);
        }
        if (!blob) continue;
        const actual: FotoComprimida = { blob, tipo, ancho: m.ancho, alto: m.alto };
        if (!mejor || blob.size < mejor.blob.size) mejor = actual;
        if (blob.size <= FOTO.objetivoBytes) return actual;
      }
    }

    if (mejor && mejor.blob.size <= FOTO.maxBytes) return mejor;
    throw new FotoMuyPesada();
  } finally {
    imagen.close();
  }
}
