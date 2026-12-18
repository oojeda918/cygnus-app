// Tabla tipo planilla con totales (conteo de cierre, compras, fiados).
// Las cantidades siempre se pueden escribir (ronda 10), con teclado numérico.
import { formatoPesos } from '../core/dinero';
import { el } from './dom';

export interface FilaPlanilla {
  id: string;
  nombre: string;
  precio: number;
  cantidad?: number | null;
}

/** Lee una cantidad escrita: entero ≥ 0, o null si está vacía. */
export function leerCantidad(texto: string): number | null {
  const d = texto.replace(/\D/g, '');
  return d === '' ? null : Math.min(Number(d), 99_999);
}

export function totalPlanilla(filas: FilaPlanilla[], cantidades: Map<string, number | null>): number {
  return filas.reduce((s, f) => s + (cantidades.get(f.id) ?? 0) * f.precio, 0);
}

export function planilla(op: { titulo: string; filas: FilaPlanilla[]; alCambiar?: (cantidades: Map<string, number | null>, total: number) => void }) {
  const cantidades = new Map<string, number | null>(op.filas.map((f) => [f.id, f.cantidad ?? null]));
  const total = el('strong', { atributos: { 'data-total': '' } });
  const pintarTotal = () => {
    const t = totalPlanilla(op.filas, cantidades);
    total.textContent = formatoPesos(t);
    op.alCambiar?.(cantidades, t);
  };
  const cuerpo = el('tbody');
  for (const f of op.filas) {
    const valor = el('td', { clase: 'num' });
    const pintarValor = () => { valor.textContent = formatoPesos((cantidades.get(f.id) ?? 0) * f.precio); };
    const campo = el('input', {
      clase: 'cantidad',
      atributos: { type: 'text', inputmode: 'numeric', autocomplete: 'off', 'aria-label': `Cantidad de ${f.nombre}` },
    });
    campo.value = f.cantidad == null ? '' : String(f.cantidad);
    campo.addEventListener('input', () => {
      const c = leerCantidad(campo.value);
      campo.value = c === null ? '' : String(c);
      cantidades.set(f.id, c);
      pintarValor();
      pintarTotal();
    });
    pintarValor();
    cuerpo.append(el('tr', {},
      el('th', { atributos: { scope: 'row' } }, f.nombre, el('small', {}, formatoPesos(f.precio))),
      el('td', {}, campo),
      valor));
  }
  const tabla = el('table', { clase: 'planilla' },
    el('caption', {}, op.titulo),
    el('thead', {}, el('tr', {}, el('th', { atributos: { scope: 'col' } }, 'Producto'), el('th', { atributos: { scope: 'col' } }, 'Cant.'), el('th', { atributos: { scope: 'col' }, clase: 'num' }, 'Valor'))),
    cuerpo,
    el('tfoot', {}, el('tr', {}, el('th', { atributos: { scope: 'row', colspan: '2' } }, 'Total'), el('td', { clase: 'num' }, total))));
  pintarTotal();
  return { raiz: tabla, cantidades: () => new Map(cantidades) };
}
