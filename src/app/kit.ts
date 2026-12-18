// Piezas de pantalla reutilizables (todas con createElement/textContent, A5).
import { formatoPesos } from '../core/dinero';
import { avisoError, type Aviso } from '../ui/aviso';
import { el, nuevoId, type Hijo } from '../ui/dom';
import { campoMonto, type CampoMonto } from '../ui/monto';
import { mensajeError } from './errores';

export { el, formatoPesos, campoMonto, avisoError };
export type { Aviso, CampoMonto, Hijo };

export function titulo(texto: string, atras?: () => void, extra?: Hijo): HTMLElement {
  return el('header', { clase: 'cabecera' },
    atras ? el('button', { clase: 'atras', atributos: { type: 'button', 'aria-label': 'Volver' }, al: { click: atras } }, '‹') : null,
    el('h1', {}, texto), extra ?? null);
}

export function boton(texto: string, accion: () => void | Promise<void>, clase = 'boton'): HTMLButtonElement {
  const b = el('button', { clase, atributos: { type: 'button' } }, texto);
  b.addEventListener('click', async () => {
    if (b.disabled) return;
    b.disabled = true;
    try { await accion(); } finally { b.disabled = false; }
  });
  return b;
}

/** Botón que muestra el error encima de sí mismo (revisión de usabilidad). */
export function botonConAviso(texto: string, accion: () => Promise<void>, clase = 'boton'): { raiz: HTMLElement; aviso: Aviso; boton: HTMLButtonElement } {
  const aviso = avisoError();
  const original = texto;
  const b = boton(texto, async () => {
    aviso.mostrar(null);
    b.textContent = 'Guardando…';
    try {
      await accion();
    } catch (e) {
      aviso.mostrar(mensajeError(e));
    } finally {
      b.textContent = original;
    }
  }, clase);
  return { raiz: el('div', { clase: 'pie-accion' }, aviso.raiz, b), aviso, boton: b };
}

export function campo(etiqueta: string, op: { tipo?: string; valor?: string; placeholder?: string; modo?: string; auto?: string; max?: number } = {}): { raiz: HTMLElement; input: HTMLInputElement; valor(): string } {
  const id = nuevoId('campo');
  const input = el('input', { clase: 'texto', atributos: { id, type: op.tipo ?? 'text', autocomplete: op.auto ?? 'off', placeholder: op.placeholder ?? '' } });
  if (op.modo) input.inputMode = op.modo;
  if (op.max) input.maxLength = op.max;
  if (op.valor) input.value = op.valor;
  return { raiz: el('div', { clase: 'campo' }, el('label', { atributos: { for: id } }, etiqueta), input), input, valor: () => input.value.trim() };
}

export function areaTexto(etiqueta: string, placeholder = ''): { raiz: HTMLElement; valor(): string; input: HTMLTextAreaElement } {
  const id = nuevoId('area');
  const input = el('textarea', { clase: 'texto', atributos: { id, rows: '2', placeholder } });
  return { raiz: el('div', { clase: 'campo' }, el('label', { atributos: { for: id } }, etiqueta), input), valor: () => input.value.trim(), input };
}

export interface Opcion { valor: string; texto: string; detalle?: string }

export function selector(etiqueta: string, opciones: Opcion[], valor?: string): { raiz: HTMLElement; select: HTMLSelectElement; valor(): string } {
  const id = nuevoId('sel');
  const select = el('select', { clase: 'texto', atributos: { id } },
    el('option', { atributos: { value: '' } }, 'Elige…'),
    ...opciones.map((o) => el('option', { atributos: { value: o.valor } }, o.detalle ? `${o.texto} · ${o.detalle}` : o.texto)));
  if (valor) select.value = valor;
  return { raiz: el('div', { clase: 'campo' }, el('label', { atributos: { for: id } }, etiqueta), select), select, valor: () => select.value };
}

/** Campo que abre una hoja con buscador (categorías, productos…) y muestra arriba los más usados (ronda 10). */
export function campoBuscable(etiqueta: string, opciones: Opcion[], op: { frecuentes?: string[]; alElegir?: (o: Opcion) => void; textoVacio?: string } = {}) {
  let elegido: Opcion | null = null;
  const id = nuevoId('busc');
  const disparador = el('button', { clase: 'texto buscable', atributos: { type: 'button', id, 'aria-haspopup': 'dialog' } }, op.textoVacio ?? 'Elige…');
  const elegir = (o: Opcion) => {
    elegido = o;
    disparador.textContent = o.texto;
    disparador.classList.add('lleno');
    dialogo.close();
    op.alElegir?.(o);
  };
  const buscador = el('input', { clase: 'texto', atributos: { type: 'search', placeholder: 'Buscar…', 'aria-label': 'Buscar' } });
  const lista = el('div', { clase: 'lista-opciones' });
  const pintar = () => {
    const q = buscador.value.trim().toLowerCase();
    lista.replaceChildren(...opciones
      .filter((o) => !q || `${o.texto} ${o.detalle ?? ''}`.toLowerCase().includes(q))
      .map((o) => el('button', { clase: 'opcion', atributos: { type: 'button' }, al: { click: () => elegir(o) } }, o.texto, o.detalle ? el('small', {}, o.detalle) : null)));
  };
  buscador.addEventListener('input', pintar);
  const dialogo = el('dialog', { clase: 'hoja' },
    el('div', { clase: 'hoja-cab' }, el('strong', {}, etiqueta), el('button', { clase: 'enlace', atributos: { type: 'button' }, al: { click: () => dialogo.close() } }, 'Cerrar')),
    buscador, lista);
  disparador.addEventListener('click', () => {
    buscador.value = '';
    pintar();
    dialogo.showModal();
    buscador.focus();
  });
  const frecuentes = (op.frecuentes ?? []).map((v) => opciones.find((o) => o.valor === v)).filter((o): o is Opcion => !!o).slice(0, 4);
  const chips = frecuentes.length
    ? el('div', { clase: 'chips' }, ...frecuentes.map((o) => el('button', { clase: 'chip', atributos: { type: 'button' }, al: { click: () => elegir(o) } }, o.texto)))
    : null;
  return {
    raiz: el('div', { clase: 'campo' }, el('label', { atributos: { for: id } }, etiqueta), chips, disparador, dialogo),
    valor: () => elegido?.valor ?? '',
    elegido: () => elegido,
    fijar: (v: string) => { const o = opciones.find((x) => x.valor === v); if (o) { elegido = o; disparador.textContent = o.texto; disparador.classList.add('lleno'); } },
  };
}

export function interruptor(etiqueta: string, valor = false, alCambiar?: (v: boolean) => void): { raiz: HTMLElement; valor(): boolean } {
  const id = nuevoId('sw');
  const input = el('input', { atributos: { id, type: 'checkbox', role: 'switch' } });
  input.checked = valor;
  input.addEventListener('change', () => alCambiar?.(input.checked));
  return { raiz: el('label', { clase: 'interruptor', atributos: { for: id } }, input, el('span', {}, etiqueta)), valor: () => input.checked };
}

export function tarjeta(...hijos: Hijo[]): HTMLElement {
  return el('section', { clase: 'tarjeta' }, ...hijos);
}

export function fila(izq: Hijo, der: Hijo, clase = 'fila'): HTMLElement {
  return el('div', { clase }, el('span', {}, izq), el('span', { clase: 'num' }, der));
}

export function vacio(texto: string): HTMLElement {
  return el('p', { clase: 'vacio' }, texto);
}

export function cargando(): HTMLElement {
  return el('p', { clase: 'cargando', atributos: { role: 'status' } }, 'Cargando…');
}

export function hora(iso: string): string {
  return new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
}
export function fecha(iso: string): string {
  return new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
}
export const pesos = (n: number | string | null | undefined) => formatoPesos(Math.round(Number(n ?? 0)));

export function uuid(): string {
  return crypto.randomUUID();
}

export function aviso(texto: string, tipo: 'ok' | 'info' | 'alerta' = 'info'): HTMLElement {
  return el('div', { clase: `nota nota-${tipo}`, atributos: { role: 'status' } }, texto);
}

/** Pide un motivo dentro de la misma tarjeta (sin ventanas emergentes). */
export function pedirMotivo(dentro: HTMLElement, etiqueta: string): Promise<string | null> {
  return new Promise((ok) => {
    const area = areaTexto(etiqueta);
    const caja = el('div', { clase: 'pedir-motivo' }, area.raiz,
      el('div', { clase: 'botones-par' },
        boton('Confirmar', () => { if (!area.valor()) return; caja.remove(); ok(area.valor()); }),
        boton('Cancelar', () => { caja.remove(); ok(null); }, 'boton secundario')));
    dentro.append(caja);
    area.input.focus();
  });
}
