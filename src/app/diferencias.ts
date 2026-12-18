// Spec 006 FR-002 · Diferencia de inventario: solo los productos que no cuadran, con la mecánica de la compra.
// Se elige el producto, se ve cuánto dice el sistema, se escribe cuánto hay de verdad y se agrega a la lista.
import { productosSede } from './catalogo';
import { el } from './kit';
import { leerCantidad } from '../ui/planilla';

export function capturaDiferencias(registrado: Map<string, number>) {
  const productos = productosSede();
  const lineas = new Map<string, number>();
  let filtro = '';
  let recien: string | null = null;
  const chips = el('div', { clase: 'chips desliza' });
  const select = el('select', { clase: 'texto', atributos: { 'aria-label': 'Producto que no cuadra' } });
  const pintarSelect = () => {
    const visibles = productos.filter((p) => (!filtro || p.categoria === filtro) && !lineas.has(p.id));
    const grupos = [...new Set(visibles.map((p) => p.categoria))];
    select.replaceChildren(el('option', { atributos: { value: '' } }, 'Elige el producto…'),
      ...grupos.map((g) => {
        const og = el('optgroup', { atributos: { label: g } });
        og.append(...visibles.filter((p) => p.categoria === g).map((p) => el('option', { atributos: { value: p.id } }, p.nombre)));
        return og;
      }));
  };
  const pintarChips = () => {
    const cats = [...new Set(productos.map((p) => p.categoria))];
    chips.replaceChildren(...['', ...cats].map((ct) => el('button', { clase: `chip ${filtro === ct ? 'activo' : ''}`, atributos: { type: 'button' },
      al: { click: () => { filtro = ct; pintarChips(); pintarSelect(); } } }, ct || 'Todos')));
  };
  const titulo = el('h3', { clase: 'titulo-captura' });
  const sistema = el('p', { clase: 'ayuda' });
  const real = el('input', { clase: 'texto grande-num', atributos: { type: 'text', inputmode: 'numeric', 'aria-label': 'Hay de verdad' } });
  const previa = el('p', { clase: 'ayuda' });
  const error = el('p', { clase: 'aviso-error', atributos: { role: 'alert', hidden: '' } });
  const captura = el('div', { clase: 'captura', atributos: { hidden: '' } });
  const valorReal = () => leerCantidad(real.value);
  const vista = () => {
    const r = valorReal();
    const s = registrado.get(select.value) ?? 0;
    previa.textContent = r === null ? '' : r === s ? 'Cuadra: no hace falta agregarlo.' : `${r > s ? 'Sobran' : 'Faltan'} ${Math.abs(r - s)}`;
  };
  const ajustar = (n: number) => { real.value = String(Math.max(0, (valorReal() ?? 0) + n)); vista(); };
  const botones = el('div', { clase: 'paquetes' }, ...[-1, 1].map((n) => el('button', { clase: 'paquete-btn', atributos: { type: 'button', 'aria-label': n < 0 ? 'Quitar 1' : 'Sumar 1' },
    al: { click: () => ajustar(n) } }, n < 0 ? '−1' : '+1')));
  real.addEventListener('input', () => { const v = leerCantidad(real.value); real.value = v === null ? '' : String(v); vista(); });
  real.addEventListener('focus', () => real.select());
  select.addEventListener('change', () => {
    error.hidden = true;
    if (!select.value) { captura.hidden = true; return; }
    const s = registrado.get(select.value) ?? 0;
    titulo.textContent = productos.find((p) => p.id === select.value)?.nombre ?? '';
    sistema.textContent = `Según el sistema hay ${s}.`;
    real.value = String(s);
    captura.hidden = false;
    vista();
    real.focus();
  });
  const lista = el('div', { clase: 'ticket' });
  const cab = el('p', { clase: 'etiqueta' });
  const pintarLista = () => {
    cab.textContent = lineas.size ? `${lineas.size} producto${lineas.size > 1 ? 's' : ''} que no cuadra${lineas.size > 1 ? 'n' : ''}` : 'Todavía no agregas ninguno.';
    lista.replaceChildren(...[...lineas].map(([id, r]) => {
      const nombre = productos.find((p) => p.id === id)?.nombre ?? '';
      const s = registrado.get(id) ?? 0;
      const quitar = el('button', { clase: 'quitar', atributos: { type: 'button', 'aria-label': `Quitar ${nombre}` } }, '✕');
      quitar.addEventListener('click', (e) => { e.stopPropagation(); lineas.delete(id); pintarLista(); pintarSelect(); });
      const fila = el('div', { clase: `fila-ticket ${recien === id ? 'recien' : ''}`, atributos: { role: 'button', tabindex: '0', 'aria-label': `Editar ${nombre}` } },
        el('span', { clase: 'info' }, el('strong', {}, nombre), el('small', {}, `sistema ${s} → hay ${r}`)),
        el('span', { clase: 'num' }, `${r > s ? '+' : '−'}${Math.abs(r - s)}`), quitar);
      fila.addEventListener('click', () => {
        lineas.delete(id); filtro = ''; pintarChips(); pintarSelect(); pintarLista();
        select.value = id; select.dispatchEvent(new Event('change')); real.value = String(r); vista();
      });
      return fila;
    }));
  };
  const agregar = el('button', { clase: 'boton', atributos: { type: 'button' } }, '➕ Agregar a la lista');
  agregar.addEventListener('click', () => {
    error.hidden = true;
    const r = valorReal();
    if (!select.value) { error.textContent = 'Elige el producto.'; error.hidden = false; return; }
    if (r === null) { error.textContent = 'Escribe cuánto hay de verdad.'; error.hidden = false; return; }
    if (r === (registrado.get(select.value) ?? 0)) { error.textContent = 'Ese producto sí cuadra: no hace falta agregarlo.'; error.hidden = false; return; }
    lineas.set(select.value, r);
    recien = select.value;
    navigator.vibrate?.(30);
    captura.hidden = true;
    pintarSelect();
    pintarLista();
    setTimeout(() => { recien = null; }, 3000);
  });
  captura.append(titulo, sistema, el('div', { clase: 'campo' }, el('label', {}, 'Hay de verdad'), real), botones, previa, error, agregar);
  pintarChips();
  pintarSelect();
  pintarLista();
  return {
    raiz: el('div', { clase: 'zona-diferencias' }, cab, lista, el('div', { clase: 'zona-agregar' }, chips, select, captura)),
    lineas: () => [...lineas].map(([producto, r]) => ({ producto, real: r })),
    aMedias: () => !captura.hidden && !!select.value,
    cantidad: () => lineas.size,
  };
}
