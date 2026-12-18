// Fotos de los registros: solo cámara, comprimidas, sin GPS en el archivo; la ubicación va aparte (ronda 9).
import { conexion } from '../datos/cliente';
import { rutaFoto } from '../datos/cola-fotos';
import { comprimirFoto } from '../fotos/comprimir';
import { avisoError } from '../ui/aviso';
import { el } from '../ui/dom';
import { colaFotos, reintentar } from './envio';
import { sedeActiva } from './catalogo';
import { exigirYo } from './sesion';

export interface Ubicacion { lat: number; lon: number; precision: number }

export function pedirUbicacion(): Promise<Ubicacion | null> {
  if (!('geolocation' in navigator)) return Promise.resolve(null);
  return new Promise((ok) => {
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: Number(p.coords.latitude.toFixed(6)), lon: Number(p.coords.longitude.toFixed(6)), precision: Math.round(p.coords.accuracy) }),
      () => ok(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 60_000 });
  });
}

/** Botón de cámara que admite varias fotos (002 FR-017). Devuelve las rutas en Storage. */
export function fotos(etiqueta: string, op: { minimo?: number; sede?: string } = {}) {
  const rutas: string[] = [];
  let ubicacion: Ubicacion | null = null;
  const aviso = avisoError();
  const galeria = el('div', { clase: 'miniaturas' });
  const entrada = el('input', { clase: 'oculto', atributos: { type: 'file', accept: 'image/*', capture: 'environment', tabindex: '-1', 'aria-hidden': 'true' } });
  const boton = el('button', { clase: 'boton-camara', atributos: { type: 'button' }, al: { click: () => entrada.click() } }, `📷 ${etiqueta}`);
  entrada.addEventListener('change', async () => {
    const archivo = entrada.files?.[0];
    entrada.value = '';
    if (!archivo) return;
    aviso.mostrar(null);
    boton.disabled = true;
    boton.textContent = 'Procesando foto…';
    try {
      const [foto, ubic] = await Promise.all([comprimirFoto(archivo), ubicacion ? Promise.resolve(ubicacion) : pedirUbicacion()]);
      ubicacion = ubic;
      const yo = exigirYo();
      const ruta = rutaFoto(yo.negocio, op.sede ?? sedeActiva(), new Date(), crypto.randomUUID(), foto.tipo);
      await colaFotos.encolar(ruta, foto.blob, foto.tipo);
      rutas.push(ruta);
      const url = URL.createObjectURL(foto.blob);
      galeria.append(el('img', { atributos: { src: url, alt: `Foto ${rutas.length}` } }));
      void reintentar();
    } catch (e) {
      aviso.mostrar(e instanceof Error ? e.message : 'No se pudo procesar la foto.');
    } finally {
      boton.disabled = false;
      boton.textContent = rutas.length ? `📷 Otra foto (${rutas.length})` : `📷 ${etiqueta}`;
    }
  });
  return {
    raiz: el('div', { clase: 'camara' }, aviso.raiz, galeria, boton, entrada),
    rutas: () => [...rutas],
    ubicacion: () => ubicacion,
    validar: () => { if (rutas.length < (op.minimo ?? 0)) throw new Error('FALTA_FOTO'); },
  };
}

/** Muestra una foto guardada (dueño) con URL firmada de 5 minutos. */
export async function verFoto(ruta: string): Promise<HTMLElement> {
  const { data } = await conexion().storage.from('fotos').createSignedUrl(ruta, 300);
  if (!data?.signedUrl) return el('span', { clase: 'nota' }, 'Foto pendiente de subir');
  return el('a', { atributos: { href: data.signedUrl, target: '_blank', rel: 'noopener' } }, el('img', { clase: 'foto-guardada', atributos: { src: data.signedUrl, alt: 'Foto del registro', loading: 'lazy' } }));
}
