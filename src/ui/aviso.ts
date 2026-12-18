// Avisos de error ENCIMA del botón (revisión de usabilidad): se leen antes de volver a tocar.
import { el } from './dom';

export interface Aviso {
  raiz: HTMLElement;
  mostrar(texto: string | null): void;
}

export function avisoError(): Aviso {
  const raiz = el('div', { clase: 'aviso-error', atributos: { role: 'alert', hidden: '' } });
  return {
    raiz,
    mostrar(texto) {
      raiz.textContent = texto ?? '';
      raiz.hidden = !texto;
    },
  };
}
