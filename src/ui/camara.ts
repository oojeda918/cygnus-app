// Botón de cámara con vista previa. Solo cámara, nunca galería (ronda 9): capture="environment".
// La foto se comprime en el celular antes de guardarse (src/fotos).
import { comprimirFoto, type FotoComprimida } from '../fotos/comprimir';
import { avisoError } from './aviso';
import { el } from './dom';

export function botonCamara(op: { etiqueta: string; alTomar: (foto: FotoComprimida) => void }) {
  const entrada = el('input', {
    clase: 'oculto',
    atributos: { type: 'file', accept: 'image/*', capture: 'environment', 'aria-hidden': 'true', tabindex: '-1' },
  });
  const aviso = avisoError();
  const vista = el('div', { clase: 'vista-foto', atributos: { hidden: '' } });
  const boton = el('button', { clase: 'boton-camara', atributos: { type: 'button' }, al: { click: () => entrada.click() } }, op.etiqueta);
  let url: string | null = null;

  entrada.addEventListener('change', async () => {
    const archivo = entrada.files?.[0];
    entrada.value = '';
    if (!archivo) return;
    aviso.mostrar(null);
    boton.disabled = true;
    boton.textContent = 'Procesando foto…';
    try {
      const foto = await comprimirFoto(archivo);
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(foto.blob);
      const img = el('img', { atributos: { src: url, alt: 'Foto tomada' } });
      vista.replaceChildren(img, el('button', { clase: 'enlace', atributos: { type: 'button' }, al: { click: () => entrada.click() } }, 'Repetir foto'));
      vista.hidden = false;
      boton.hidden = true;
      op.alTomar(foto);
    } catch (e) {
      aviso.mostrar(e instanceof Error ? e.message : 'No se pudo procesar la foto. Intenta otra vez.');
    } finally {
      boton.disabled = false;
      boton.textContent = op.etiqueta;
    }
  });

  return { raiz: el('div', { clase: 'camara' }, aviso.raiz, vista, boton, entrada) };
}
