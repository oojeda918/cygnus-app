// Campo de monto: escribe 4000 y se ve $4.000. Teclado numérico del celular.
import { formatoPesos } from '../core/dinero';
import { el, nuevoId } from './dom';

export const MONTO_MAXIMO = 999_999_999;

/** Lee lo que escribió la persona: solo dígitos. Vacío = null. */
export function leerMonto(texto: string): number | null {
  const digitos = texto.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (digitos === '') return null;
  return Math.min(Number(digitos), MONTO_MAXIMO);
}

export function mostrarMonto(valor: number | null): string {
  return valor === null ? '' : formatoPesos(valor);
}

export interface CampoMonto {
  raiz: HTMLElement;
  campo: HTMLInputElement;
  valor(): number | null;
  fijar(valor: number | null): void;
}

export function campoMonto(op: { etiqueta: string; alCambiar?: (v: number | null) => void; valor?: number | null }): CampoMonto {
  const id = nuevoId('monto');
  const campo = el('input', {
    clase: 'monto',
    atributos: { id, type: 'text', inputmode: 'numeric', autocomplete: 'off', enterkeyhint: 'done', placeholder: '$0' },
  });
  let actual: number | null = op.valor ?? null;
  campo.value = mostrarMonto(actual);
  campo.addEventListener('input', () => {
    actual = leerMonto(campo.value);
    campo.value = mostrarMonto(actual);
    op.alCambiar?.(actual);
  });
  const raiz = el('div', { clase: 'campo' }, el('label', { atributos: { for: id } }, op.etiqueta), campo);
  return {
    raiz, campo,
    valor: () => actual,
    fijar: (v) => { actual = v; campo.value = mostrarMonto(v); },
  };
}
