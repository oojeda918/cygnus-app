// Ronda 18 · Firma con el dedo de quien recibe un pago en efectivo. Se guarda como imagen (sin GPS)
// en la misma cola de fotos, así sube sola cuando haya señal.
import { rutaFoto } from '../datos/cola-fotos';
import { el } from '../ui/dom';
import { colaFotos, reintentar } from './envio';
import { sedeActiva } from './catalogo';
import { exigirYo } from './sesion';

export function campoFirma(etiqueta: string) {
  const lienzo = el('canvas', { clase: 'lienzo-firma', atributos: { 'aria-label': etiqueta, role: 'img' } });
  const ayuda = el('p', { clase: 'ayuda' }, 'Firma con el dedo dentro del recuadro.');
  let trazos = 0;
  let dibujando = false;
  const ctx = () => lienzo.getContext('2d')!;
  const preparar = () => {
    const escala = window.devicePixelRatio || 1;
    const ancho = lienzo.clientWidth || 300;
    const alto = lienzo.clientHeight || 180;
    lienzo.width = Math.round(ancho * escala);
    lienzo.height = Math.round(alto * escala);
    const c = ctx();
    c.setTransform(escala, 0, 0, escala, 0, 0);
    c.fillStyle = '#fff';
    c.fillRect(0, 0, ancho, alto);
    c.lineWidth = 2.5;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.strokeStyle = '#14161A';
    trazos = 0;
  };
  const punto = (e: PointerEvent) => {
    const r = lienzo.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  lienzo.addEventListener('pointerdown', (e) => {
    if (!trazos && lienzo.width === 0) preparar();
    dibujando = true;
    lienzo.setPointerCapture(e.pointerId);
    const p = punto(e);
    ctx().beginPath();
    ctx().moveTo(p.x, p.y);
    e.preventDefault();
  });
  lienzo.addEventListener('pointermove', (e) => {
    if (!dibujando) return;
    const p = punto(e);
    ctx().lineTo(p.x, p.y);
    ctx().stroke();
    trazos += 1;
    e.preventDefault();
  });
  const soltar = () => { dibujando = false; };
  lienzo.addEventListener('pointerup', soltar);
  lienzo.addEventListener('pointercancel', soltar);
  const borrar = el('button', { clase: 'enlace mini', atributos: { type: 'button' }, al: { click: () => preparar() } }, 'Borrar firma');
  // El tamaño real solo se conoce cuando está en pantalla
  requestAnimationFrame(() => requestAnimationFrame(preparar));

  return {
    raiz: el('div', { clase: 'campo firma' }, el('label', {}, etiqueta), lienzo, el('div', { clase: 'mov-cab' }, ayuda, borrar)),
    firmado: () => trazos > 5,
    /** Guarda la firma en la cola de fotos y devuelve su ruta en Storage. */
    async guardar(): Promise<string> {
      const blob = await new Promise<Blob>((ok, mal) => lienzo.toBlob((b) => (b ? ok(b) : mal(new Error('No se pudo guardar la firma.'))), 'image/webp', 0.8));
      const tipo = blob.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
      const final = tipo === 'image/webp' ? blob
        : await new Promise<Blob>((ok, mal) => lienzo.toBlob((b) => (b ? ok(b) : mal(new Error('No se pudo guardar la firma.'))), 'image/jpeg', 0.85));
      const ruta = rutaFoto(exigirYo().negocio, sedeActiva(), new Date(), crypto.randomUUID(), tipo);
      await colaFotos.encolar(ruta, final, tipo);
      void reintentar();
      return ruta;
    },
  };
}
