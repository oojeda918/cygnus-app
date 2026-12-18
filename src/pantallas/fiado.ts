// Fiado como una venta (ronda 11) con la mecánica de la compra (spec 006 FR-001): categoría → producto →
// cantidad (+1, +6…) → "Agregar a la cuenta" → lista plana con ✕; la pantalla no salta.
// El valor sale de los precios del turno (F4). Al guardar SIEMPRE se ofrece el recibo por WhatsApp al cliente.
import { catalogo, productosSede } from '../app/catalogo';
import { enviar } from '../app/envio';
import { botonConAviso, campo, campoBuscable, campoMonto, el, pesos, tarjeta, titulo, uuid } from '../app/kit';
import { ir } from '../app/rutas';
import { conexion } from '../datos/cliente';
import { leerCantidad } from '../ui/planilla';
import { pantallaRecibo } from './movimientos';

interface LineaFiado { clave: string; producto?: string; concepto?: string; nombre: string; cantidad: number; precio: number }

export async function pantallaFiado(cont: HTMLElement, params: URLSearchParams): Promise<void> {
  const turno = params.get('turno')!;
  const volver = () => ir('turno');
  const c = catalogo();
  const { data } = await conexion().from('turno_existencias').select('producto_id,precio').eq('turno_id', turno);
  const precios = new Map(((data ?? []) as { producto_id: string; precio: number }[]).map((x) => [x.producto_id, x.precio]));
  const productos = productosSede().filter((p) => precios.has(p.id));
  const lineas: LineaFiado[] = [];
  const id = uuid();

  // ── Cliente ──
  const cliente = campoBuscable('Cliente', c.clientes.filter((x) => x.activo).map((x) => ({ valor: x.id, texto: x.nombre, detalle: x.celular ?? undefined })), {
    textoVacio: 'Escribe el nombre del cliente',
    textoCrear: 'Cliente nuevo',
    crear: async (nombre) => {
      const nuevo = uuid();
      await enviar('crear_cliente', { p_id: nuevo, p_nombre: nombre, p_celular: null }, 'Cliente nuevo');
      c.clientes.push({ id: nuevo, nombre, celular: null, cupo: null, activo: true, plazo_dias: null });
      return { valor: nuevo, texto: nombre, detalle: 'Nuevo' };
    },
  });

  // ── Captura de un producto ──
  let filtro = '';
  const chipsCat = el('div', { clase: 'chips desliza' });
  const select = el('select', { clase: 'texto', atributos: { id: 'fiado-producto', 'aria-label': 'Producto' } });
  const pintarSelect = () => {
    const visibles = productos.filter((p) => !filtro || p.categoria === filtro);
    const grupos = [...new Set(visibles.map((p) => p.categoria))];
    select.replaceChildren(el('option', { atributos: { value: '' } }, 'Elige el producto…'),
      ...grupos.map((g) => {
        const og = el('optgroup', { atributos: { label: g } });
        og.append(...visibles.filter((p) => p.categoria === g).map((p) => el('option', { atributos: { value: p.id } }, `${p.nombre} · ${pesos(precios.get(p.id)!)}`)));
        return og;
      }),
      el('option', { atributos: { value: '__otro' } }, '+ Otro (no está en la lista)'));
  };
  const pintarChips = () => {
    const cats = [...new Set(productos.map((p) => p.categoria))];
    chipsCat.replaceChildren(...['', ...cats].map((ct) => el('button', { clase: `chip ${filtro === ct ? 'activo' : ''}`, atributos: { type: 'button' },
      al: { click: () => { filtro = ct; pintarChips(); pintarSelect(); } } }, ct || 'Todos')));
  };
  const cantidad = el('input', { clase: 'texto grande-num', atributos: { id: 'fiado-cantidad', type: 'text', inputmode: 'numeric', placeholder: '0' } });
  const unidades = () => leerCantidad(cantidad.value) ?? 0;
  const previa = el('p', { clase: 'ayuda' });
  const tituloCaptura = el('h3', { clase: 'titulo-captura' });
  const paquetes = el('div', { clase: 'paquetes' });
  const otroConcepto = campo('¿Qué es?');
  const otroPrecio = campoMonto({ etiqueta: 'Precio de cada uno', alCambiar: () => vistaPrevia() });
  const zonaOtro = el('div', { atributos: { hidden: '' } }, otroConcepto.raiz, otroPrecio.raiz);
  const precioActual = () => (select.value === '__otro' ? otroPrecio.valor() ?? 0 : precios.get(select.value) ?? 0);
  function vistaPrevia() {
    const u = unidades();
    previa.textContent = u > 0 && precioActual() > 0 ? `${u} × ${pesos(precioActual())} = ${pesos(u * precioActual())}` : `${pesos(precioActual())} c/u`;
  }
  const sumar = (n: number) => { cantidad.value = String(Math.max(0, unidades() + n)); vistaPrevia(); };
  paquetes.replaceChildren(...[-1, 1, 2, 6].map((n) => el('button', { clase: 'paquete-btn', atributos: { type: 'button', 'aria-label': n < 0 ? 'Quitar 1' : `Sumar ${n}` },
    al: { click: () => sumar(n) } }, n < 0 ? '−1' : `+${n}`, el('small', {}, n === 6 ? 'Six-pack' : n < 0 ? 'Quitar' : 'Unidad'))));
  cantidad.addEventListener('input', () => { const u = leerCantidad(cantidad.value); cantidad.value = u === null ? '' : String(u); vistaPrevia(); });
  cantidad.addEventListener('focus', () => cantidad.select());
  const captura = el('div', { clase: 'captura', atributos: { hidden: '' } });
  select.addEventListener('change', () => {
    if (!select.value) { captura.hidden = true; return; }
    const otro = select.value === '__otro';
    zonaOtro.hidden = !otro;
    tituloCaptura.textContent = otro ? 'Otro producto' : productos.find((p) => p.id === select.value)?.nombre ?? '';
    cantidad.value = '1';
    captura.hidden = false;
    vistaPrevia();
  });
  const avisoLinea = el('p', { clase: 'aviso-error', atributos: { role: 'alert', hidden: '' } });
  const confirmacion = el('p', { clase: 'nota nota-ok confirmacion', atributos: { role: 'status', hidden: '' } });
  let recien: string | null = null;
  let temporizador = 0;
  const agregar = el('button', { clase: 'boton', atributos: { type: 'button' } }, '➕ Agregar a la cuenta');
  agregar.addEventListener('click', () => {
    avisoLinea.hidden = true;
    const u = unidades();
    const otro = select.value === '__otro';
    const fallo = (t: string) => { avisoLinea.textContent = t; avisoLinea.hidden = false; };
    if (!select.value) return fallo('Elige el producto.');
    if (u <= 0) return fallo('Escribe cuántos se lleva (o usa +1).');
    if (otro && !otroConcepto.valor()) return fallo('Escribe qué es.');
    if (otro && !otroPrecio.valor()) return fallo('Escribe el precio.');
    const clave = otro ? `otro:${otroConcepto.valor().toLowerCase()}:${otroPrecio.valor()}` : select.value;
    const nombre = otro ? otroConcepto.valor() : productos.find((p) => p.id === select.value)?.nombre ?? '';
    const ya = lineas.find((l) => l.clave === clave);
    if (ya) ya.cantidad += u;
    else lineas.push(otro ? { clave, concepto: nombre, nombre, cantidad: u, precio: otroPrecio.valor()! } : { clave, producto: select.value, nombre, cantidad: u, precio: precios.get(select.value)! });
    recien = clave;
    confirmacion.textContent = ya ? `✓ Se sumaron ${u} a ${nombre} (ahora ${ya.cantidad})` : `✓ ${u} ${nombre} agregado a la cuenta`;
    confirmacion.hidden = false;
    clearTimeout(temporizador);
    temporizador = window.setTimeout(() => { confirmacion.hidden = true; recien = null; pintarCuenta(); }, 4000);
    navigator.vibrate?.(30);
    select.value = '';
    cantidad.value = '';
    otroConcepto.input.value = '';
    otroPrecio.fijar(null);
    captura.hidden = true;
    pintarCuenta();
    // Igual que la compra (ronda 17): el selector queda a media altura, con la cuenta visible arriba.
    const r = select.getBoundingClientRect();
    window.scrollBy(0, r.top + r.height / 2 - window.innerHeight * 0.55);
  });
  captura.append(tituloCaptura, zonaOtro, paquetes,
    el('div', { clase: 'campo' }, el('label', { atributos: { for: 'fiado-cantidad' } }, 'Cantidad'), cantidad), previa, avisoLinea, agregar);

  // ── Cuenta: lista plana con ✕; tocar una fila la vuelve a editar ──
  const cuenta = el('div', { clase: 'ticket' });
  const cab = el('p', { clase: 'etiqueta' });
  const total = el('strong', { clase: 'num' });
  const suma = () => lineas.reduce((s, l) => s + l.precio * l.cantidad, 0);
  function pintarCuenta() {
    cab.textContent = lineas.length ? `Cuenta · ${lineas.length} producto${lineas.length > 1 ? 's' : ''}` : 'La cuenta está vacía: agrega lo que se lleva.';
    cuenta.replaceChildren(...lineas.map((l) => {
      const quitar = el('button', { clase: 'quitar', atributos: { type: 'button', 'aria-label': `Quitar ${l.nombre}` } }, '✕');
      quitar.addEventListener('click', (e) => { e.stopPropagation(); lineas.splice(lineas.indexOf(l), 1); pintarCuenta(); });
      const fila = el('div', { clase: `fila-ticket ${recien === l.clave ? 'recien' : ''}`, atributos: { role: 'button', tabindex: '0', 'aria-label': `Editar ${l.nombre}` } },
        el('span', { clase: 'info' }, el('strong', {}, l.nombre), el('small', {}, `${l.cantidad} × ${pesos(l.precio)}`)),
        el('span', { clase: 'num' }, pesos(l.precio * l.cantidad)), quitar);
      fila.addEventListener('click', () => {
        lineas.splice(lineas.indexOf(l), 1);
        filtro = '';
        pintarChips();
        pintarSelect();
        if (l.producto) select.value = l.producto;
        else { select.value = '__otro'; otroConcepto.input.value = l.concepto ?? ''; otroPrecio.fijar(l.precio); }
        select.dispatchEvent(new Event('change'));
        cantidad.value = String(l.cantidad);
        vistaPrevia();
        pintarCuenta();
        select.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
      return fila;
    }));
    total.textContent = pesos(suma());
  }

  const guardar = botonConAviso('Guardar fiado', async () => {
    const cli = cliente.valor();
    if (!cli) throw new Error('FALTA_CLIENTE');
    if (!lineas.length) throw new Error('SIN_LINEAS');
    if (!captura.hidden && select.value) throw new Error('Tienes un producto a medio cargar: agrégalo a la cuenta o bórralo.');
    const r = await enviar<{ valor: number }>('registrar_fiado', { p: { id, turno, cliente: cli,
      lineas: lineas.map((l) => l.producto ? { producto: l.producto, cantidad: l.cantidad } : { concepto: l.concepto, cantidad: l.cantidad, precio: l.precio }) } },
      `Fiado ${pesos(suma())}`);
    const cl = c.clientes.find((x) => x.id === cli)!;
    pantallaRecibo(cont, { tipo: 'fiado', cliente: true, movimiento: id, enviado: r.estado === 'enviado',
      persona: { id: cl.id, nombre: cl.nombre, celular: cl.celular }, valor: r.estado === 'enviado' ? r.datos.valor : suma(), medios: '',
      detalle: lineas.map((l) => `${l.cantidad} ${l.nombre}`).join(', ') });
  });

  pintarChips();
  pintarSelect();
  pintarCuenta();
  cont.replaceChildren(titulo('Fiado', volver),
    tarjeta(cliente.raiz),
    tarjeta(el('h2', {}, 'Lo que se lleva'), cab, cuenta, el('div', { clase: 'fila total' }, el('span', {}, 'Total'), total),
      el('div', { clase: 'zona-agregar' }, confirmacion, el('p', { clase: 'etiqueta' }, 'Agregar producto'), chipsCat, select, captura)),
    guardar.raiz,
    el('div', { clase: 'espacio-pulgar', atributos: { 'aria-hidden': 'true' } }));
}
