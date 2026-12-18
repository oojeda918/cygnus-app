// Compra (002 FR-005, rondas 10-14): proveedor (o crearlo ahí mismo); productos como en el MVP de Google
// (ronda 14): se elige el producto, se suman paquetes (+30, +24, +6, +1), cantidad y subtotal de la factura
// con el costo por unidad en vivo, "Agregar a la factura", y abajo el ticket plano con ✕.
// Pago "todo / una parte / nada", factura electrónica obligatoria y foto. Envases: fuera por ahora (ronda 17).
import { cargarCatalogo, catalogo, productosSede } from '../app/catalogo';
import { consultar, enviar } from '../app/envio';
import { fotos } from '../app/fotos';
import {
  boton, botonConAviso, campo, campoBuscable, campoMonto, el, pesos, selector, tarjeta, titulo, uuid,
} from '../app/kit';
import { avisarAlVolver, ir } from '../app/rutas';
import { conexion } from '../datos/cliente';
import { leerCantidad } from '../ui/planilla';
import { pagosMixtos } from './movimientos';

interface Linea { producto: string; nombre: string; unidades: number; subtotal: number }

async function ultimoCosto(producto: string): Promise<number | null> {
  const { data } = await conexion().from('compra_lineas').select('costo_unitario').eq('producto_id', producto).order('id', { ascending: false }).limit(1);
  return ((data ?? [])[0] as { costo_unitario: number } | undefined)?.costo_unitario ?? null;
}


export function pantallaCompra(cont: HTMLElement, params: URLSearchParams): void {
  const turno = params.get('turno')!;
  const c = catalogo();
  const volver = () => ir('turno');
  const id = uuid();
  const lineas: Linea[] = [];

  // ── Proveedor: se busca y, si no está, se crea ahí mismo (R13-7) ──
  const proveedor = campoBuscable('Proveedor', c.proveedores.filter((p) => p.activo).map((p) => ({ valor: p.id, texto: p.nombre,
    detalle: p.dias_credito ? `${p.dias_credito} días de crédito` : 'De contado' })), {
    textoVacio: 'Escribe el nombre del proveedor',
    textoCrear: 'Proveedor nuevo',
    crear: async (nombre) => {
      const nuevo = uuid();
      await enviar('crear_proveedor', { p_id: nuevo, p_nombre: nombre, p_celular: null, p_dias_credito: 0 }, 'Proveedor nuevo');
      c.proveedores.push({ id: nuevo, nombre, celular: null, dias_credito: 0, activo: true, nit: null });
      return { valor: nuevo, texto: nombre, detalle: 'Nuevo · de contado' };
    },
  });
  const numero = campo('Número de factura (opcional)');

  // ── Total y pago (R13-5) ──
  const totalTxt = el('strong', { clase: 'num' }, pesos(0));
  const total = () => lineas.reduce((s, l) => s + l.subtotal, 0);
  let modoPago: 'todo' | 'parte' | 'nada' = 'todo';
  const pagos = pagosMixtos('¿De dónde salió la plata?');
  const pagado = campoMonto({ etiqueta: 'Valor que pagaste', alCambiar: () => recalcular() });
  const debe = el('p', { clase: 'nota nota-alerta', atributos: { hidden: '' } });
  const botonesPago = el('div', { clase: 'opciones-pago', atributos: { role: 'radiogroup', 'aria-label': '¿Cuánto pagaste?' } });
  const pintarPago = () => {
    botonesPago.replaceChildren(...([['todo', 'Pagué todo'], ['parte', 'Pagué una parte'], ['nada', 'No pagué nada (crédito)']] as const).map(([m, t]) =>
      el('button', { clase: `opcion-pago ${modoPago === m ? 'activo' : ''}`, atributos: { type: 'button', role: 'radio', 'aria-checked': String(modoPago === m) },
        al: { click: () => { modoPago = m; pintarPago(); recalcular(); } } }, t)));
    pagado.raiz.hidden = modoPago !== 'parte';
    pagos.raiz.hidden = modoPago === 'nada';
  };
  function recalcular() {
    const t = total();
    totalTxt.textContent = pesos(t);
    const pago = modoPago === 'todo' ? t : modoPago === 'parte' ? Math.min(pagado.valor() ?? 0, t) : 0;
    pagos.fijarTotal(pago);
    debe.hidden = t === 0 || pago >= t;
    debe.textContent = `Queda debiendo ${pesos(t - pago)} al proveedor. Al dueño le llega el aviso.`;
    return t;
  }

  // ── Productos (ronda 14, como el MVP de Google): zona de captura + ticket plano ──
  let productos = productosSede();
  const precioVenta = (idp: string) => productos.find((p) => p.id === idp)?.precio ?? null;
  let filtro = '';
  const chipsCat = el('div', { clase: 'chips desliza' });
  const select = el('select', { clase: 'texto', atributos: { id: 'compra-producto', 'aria-label': 'Producto' } });
  const pintarSelect = () => {
    const visibles = productos.filter((p) => !filtro || p.categoria === filtro);
    const grupos = [...new Set(visibles.map((p) => p.categoria))];
    select.replaceChildren(el('option', { atributos: { value: '' } }, 'Elige el producto…'),
      ...grupos.map((g) => {
        const og = el('optgroup', { atributos: { label: g } });
        og.append(...visibles.filter((p) => p.categoria === g).map((p) => el('option', { atributos: { value: p.id } }, p.nombre)));
        return og;
      }),
      el('option', { atributos: { value: '__nuevo' } }, '+ Producto nuevo (no está en la lista)'));
  };
  const pintarChips = () => {
    const cats = [...new Set(productos.map((p) => p.categoria))];
    chipsCat.replaceChildren(...['', ...cats].map((ct) => el('button', { clase: `chip ${filtro === ct ? 'activo' : ''}`, atributos: { type: 'button' },
      al: { click: () => { filtro = ct; pintarChips(); pintarSelect(); } } }, ct || 'Todos')));
  };

  /** Hace un cambio sin que el selector de productos se mueva en la pantalla (el pulgar queda en su sitio). */
  const sinMover = (cambio: () => void) => {
    const antes = select.getBoundingClientRect().top;
    cambio();
    const despues = select.getBoundingClientRect().top;
    if (antes !== despues) window.scrollBy(0, despues - antes);
  };

  // Zona de captura de una línea
  const cantidad = el('input', { clase: 'texto grande-num', atributos: { id: 'compra-cantidad', type: 'text', inputmode: 'numeric', placeholder: '0' } });
  const subtotal = campoMonto({ etiqueta: 'Subtotal en la factura', alCambiar: () => vistaPrevia() });
  const paquetes = el('div', { clase: 'paquetes' });
  const previa = el('p', { clase: 'ayuda' });
  const sensatez = el('p', { clase: 'nota nota-alerta', atributos: { hidden: '' } });
  const captura = el('div', { clase: 'captura', atributos: { hidden: '' } });
  let ultimo: number | null = null;
  const unidades = () => leerCantidad(cantidad.value) ?? 0;
  function vistaPrevia() {
    const u = unidades();
    const v = subtotal.valor() ?? 0;
    const unit = u > 0 && v > 0 ? Math.round(v / u) : null;
    const partes = [unit ? `${pesos(unit)} c/u` : '$0 c/u'];
    if (unit && ultimo) partes.push(unit > ultimo ? `subió (antes ${pesos(ultimo)})` : unit < ultimo ? `bajó (antes ${pesos(ultimo)})` : 'igual que la última vez');
    else if (ultimo) partes.push(`la última vez ${pesos(ultimo)} c/u`);
    previa.textContent = partes.join(' · ');
    previa.className = `ayuda ${unit && ultimo && unit > ultimo ? 'sube' : ''}`;
    const venta = precioVenta(select.value);
    sensatez.hidden = !(unit && venta && unit > venta);
    sensatez.textContent = `Cada unidad sale a ${pesos(unit)} y se vende a ${pesos(venta)}. ¿Escribiste el valor del paquete en Cantidad o el de una unidad en Subtotal?`;
  }
  cantidad.addEventListener('input', () => { const u = leerCantidad(cantidad.value); cantidad.value = u === null ? '' : String(u); vistaPrevia(); });
  cantidad.addEventListener('focus', () => cantidad.select());
  const sumar = (n: number) => { cantidad.value = String(unidades() + n); vistaPrevia(); };
  const prepararCaptura = (idp: string) => {
    const paq = c.presentaciones.filter((p) => p.producto_id === idp && p.activa && p.estado === 'aprobada')
      .map((p) => p.unidades).filter((n, k, a) => a.indexOf(n) === k).sort((a, b) => b - a);
    paquetes.replaceChildren(
      ...[...paq, 1].map((n) => el('button', { clase: 'paquete-btn', atributos: { type: 'button', 'aria-label': `Sumar ${n}` }, al: { click: () => sumar(n) } },
        `+${n}`, el('small', {}, n === 30 ? 'Canasta' : n === 24 ? 'Paca' : n === 6 ? 'Six-pack' : n === 1 ? 'Unidad' : 'Paquete'))),
      el('button', { clase: 'enlace mini reinicio', atributos: { type: 'button' }, al: { click: () => { cantidad.value = ''; vistaPrevia(); } } }, '✕ Borrar cantidad'));
    ultimo = null;
    void ultimoCosto(idp).then((u) => { if (select.value === idp) { ultimo = u; vistaPrevia(); } });
    tituloCaptura.textContent = productos.find((p) => p.id === idp)?.nombre ?? '';
    captura.hidden = false;
    vistaPrevia();
  };
  select.addEventListener('change', () => {
    if (select.value === '__nuevo') { select.value = ''; captura.hidden = true; abrirNuevo(''); return; }
    if (!select.value) { captura.hidden = true; return; }
    cantidad.value = '';
    subtotal.fijar(null);
    prepararCaptura(select.value);
  });
  const avisoLinea = el('p', { clase: 'aviso-error', atributos: { role: 'alert', hidden: '' } });
  const agregarBtn = el('button', { clase: 'boton', atributos: { type: 'button' } }, '➕ Agregar este producto a la factura');
  const tituloCaptura = el('h3', { clase: 'titulo-captura' });
  const confirmacion = el('p', { clase: 'nota nota-ok confirmacion', atributos: { role: 'status', hidden: '' } });
  let recien: string | null = null;
  let temporizador = 0;
  agregarBtn.addEventListener('click', () => {
    const idp = select.value;
    const u = unidades();
    const v = subtotal.valor() ?? 0;
    avisoLinea.hidden = true;
    if (!idp) { avisoLinea.textContent = 'Elige el producto.'; avisoLinea.hidden = false; return; }
    if (u <= 0) { avisoLinea.textContent = 'Escribe cuántas unidades llegaron (o usa +30, +24…).'; avisoLinea.hidden = false; return; }
    if (v <= 0) { avisoLinea.textContent = 'Escribe el subtotal que dice la factura para este producto.'; avisoLinea.hidden = false; return; }
    const ya = lineas.find((l) => l.producto === idp);
    const nombre = productos.find((p) => p.id === idp)?.nombre ?? '';
    if (ya) { ya.unidades += u; ya.subtotal += v; }
    else lineas.push({ producto: idp, nombre, unidades: u, subtotal: v });
    recien = idp;
    confirmacion.textContent = ya ? `✓ Se sumaron ${u} und a ${nombre} (ahora ${ya.unidades} und)` : `✓ ${nombre} · ${u} und · ${pesos(v)} agregado a la factura`;
    clearTimeout(temporizador);
    temporizador = window.setTimeout(() => sinMover(() => { confirmacion.hidden = true; recien = null; pintarTicket(); }), 4000);
    navigator.vibrate?.(30);
    // Ronda 17: el formulario se cierra y la pantalla deja el selector a media altura (donde está el pulgar),
    // con lo último de la factura visible arriba; nunca queda la pantalla en blanco.
    confirmacion.hidden = false;
    select.value = '';
    cantidad.value = '';
    subtotal.fijar(null);
    captura.hidden = true;
    pintarTicket();
    recalcular();
    const r = select.getBoundingClientRect();
    window.scrollBy(0, r.top + r.height / 2 - window.innerHeight * 0.55);
  });
  captura.append(tituloCaptura, paquetes,
    el('div', { clase: 'dos-campos' },
      el('div', { clase: 'campo' }, el('label', { atributos: { for: 'compra-cantidad' } }, 'Cantidad (unidades)'), cantidad),
      subtotal.raiz),
    previa, sensatez, avisoLinea, agregarBtn);

  // Ticket plano (como el MVP de Google): una fila por producto con ✕; tocar la fila la vuelve a editar.
  const ticket = el('div', { clase: 'ticket' });
  const cabTicket = el('p', { clase: 'etiqueta' });
  function pintarTicket() {
    cabTicket.textContent = lineas.length ? `Factura · ${lineas.length} producto${lineas.length > 1 ? 's' : ''}` : 'La factura está vacía: agrega los productos que llegaron.';
    ticket.replaceChildren(...lineas.map((l) => {
      const quitar = el('button', { clase: 'quitar', atributos: { type: 'button', 'aria-label': `Quitar ${l.nombre}` } }, '✕');
      quitar.addEventListener('click', (e) => { e.stopPropagation(); lineas.splice(lineas.indexOf(l), 1); pintarTicket(); recalcular(); });
      const fila = el('div', { clase: `fila-ticket ${recien === l.producto ? 'recien' : ''}`, atributos: { role: 'button', tabindex: '0', 'aria-label': `Editar ${l.nombre}` } },
        el('span', { clase: 'info' }, el('strong', {}, l.nombre), el('small', {}, `${l.unidades} und · ${pesos(Math.round(l.subtotal / l.unidades))} c/u`)),
        el('span', { clase: 'num' }, pesos(l.subtotal)), quitar);
      const editar = () => {
        lineas.splice(lineas.indexOf(l), 1);
        filtro = '';
        pintarChips();
        pintarSelect();
        select.value = l.producto;
        prepararCaptura(l.producto);
        cantidad.value = String(l.unidades);
        subtotal.fijar(l.subtotal);
        vistaPrevia();
        pintarTicket();
        recalcular();
        captura.scrollIntoView({ block: 'center', behavior: 'smooth' });
      };
      fila.addEventListener('click', editar);
      fila.addEventListener('keydown', (e) => { if (e.key === 'Enter') editar(); });
      return fila;
    }));
  }

  // Producto nuevo desde la compra (R13-6): nombre, categoría y precio de venta; el dueño recibe alerta.
  const formNuevo = el('div', { clase: 'nuevo-producto', atributos: { hidden: '' } });
  const abrirNuevo = (nombre: string) => {
    const n = campo('Nombre del producto', { valor: nombre });
    const cats = c.categoriasProducto.filter((x) => x.activa).sort((a, b) => a.orden - b.orden);
    const cat = selector('Categoría', cats.map((x) => ({ valor: x.id, texto: x.nombre })));
    const precio = campoMonto({ etiqueta: 'Precio de venta' });
    const crear = botonConAviso('Crear producto', async () => {
      if (!n.valor()) throw new Error('Escribe el nombre.');
      if (!cat.valor()) throw new Error('Elige la categoría.');
      if (!precio.valor()) throw new Error('Escribe el precio de venta.');
      const nuevo = await consultar<string>('crear_producto', { p_id: uuid(), p_nombre: n.valor(), p_categoria: cat.valor(), p_precio: precio.valor() });
      await cargarCatalogo();
      productos = productosSede();
      formNuevo.hidden = true;
      filtro = '';
      pintarChips();
      pintarSelect();
      select.value = nuevo;
      cantidad.value = '';
      subtotal.fijar(null);
      prepararCaptura(nuevo);
    });
    formNuevo.replaceChildren(el('h3', {}, 'Producto nuevo'),
      el('p', { clase: 'ayuda' }, 'El dueño recibe un aviso para revisarlo.'), n.raiz, cat.raiz, precio.raiz, crear.raiz,
      boton('Cancelar', () => { formNuevo.hidden = true; }, 'enlace'));
    formNuevo.hidden = false;
    n.input.focus();
  };
  pintarChips();
  pintarSelect();
  pintarTicket();

  // ── Más datos (opcional, R13-9) ──
  // Factura electrónica obligatoria (ronda 15): el dueño necesita saber quién le debe factura electrónica.
  let feRecibida: boolean | null = null;
  const botonesFe = el('div', { clase: 'opciones-pago', atributos: { role: 'radiogroup', 'aria-label': '¿Llegó la factura electrónica?' } });
  const pintarFe = () => botonesFe.replaceChildren(...([[true, 'Sí, ya llegó'], [false, 'No, la quedaron debiendo']] as const).map(([v, t]) =>
    el('button', { clase: `opcion-pago ${feRecibida === v ? 'activo' : ''}`, atributos: { type: 'button', role: 'radio', 'aria-checked': String(feRecibida === v) },
      al: { click: () => { feRecibida = v; pintarFe(); } } }, t)));
  pintarFe();
  const foto = fotos('Foto de la factura', { minimo: 1 });

  const guardar = botonConAviso('Guardar compra', async () => {
    if (!proveedor.valor()) throw new Error('FALTA_PROVEEDOR');
    if (!lineas.length) throw new Error('SIN_LINEAS');
    if (modoPago === 'parte' && !pagado.valor()) throw new Error('Escribe cuánto pagaste.');
    if (feRecibida === null) throw new Error('Responde si llegó la factura electrónica.');
    foto.validar();
    const t = recalcular();
    const u = foto.ubicacion();
    const r = await enviar<{ pendiente: number }>('registrar_compra', { p: {
      id, turno, proveedor: proveedor.valor(), numero: numero.valor() || null, total: t,
      lineas: lineas.map((l) => ({ producto: l.producto, unidades: l.unidades, costo_linea: l.subtotal })),
      pagos: modoPago === 'nada' ? [] : pagos.pagos(), fe_recibida: feRecibida, envases_devueltos: 0, fotos: foto.rutas(),
      lat: u?.lat, lon: u?.lon, precision: u?.precision } }, `Compra ${pesos(t)}`);
    avisarAlVolver(r.estado === 'enviado' && r.datos.pendiente > 0
      ? `✓ Compra guardada. Quedan ${pesos(r.datos.pendiente)} por pagar al proveedor; el dueño ya fue avisado.`
      : r.estado === 'enviado' ? '✓ Compra guardada.' : '✓ Compra guardada. Quedó en el celular y se envía solo cuando haya señal.', id);
    volver();
  });

  pintarPago();
  // Ronda 16: primero se agregan productos; el pago aparece al tocar "Terminé de agregar, ir al pago".
  const zonaAgregar = el('div', { clase: 'zona-agregar' }, confirmacion, el('p', { clase: 'etiqueta' }, 'Agregar producto'), chipsCat, select, formNuevo, captura);
  const avisoTerminar = el('p', { clase: 'aviso-error', atributos: { role: 'alert', hidden: '' } });
  const terminar = el('button', { clase: 'boton secundario', atributos: { type: 'button' } }, 'Terminé de agregar, ir al pago ›');
  const volverAgregar = el('button', { clase: 'enlace', atributos: { type: 'button', hidden: '' } }, '‹ Agregar más productos');
  // Espacio al final mientras se agregan productos: deja margen para que la pantalla no salte.
  const espacio = el('div', { clase: 'espacio-pulgar', atributos: { 'aria-hidden': 'true' } });
  const seccionPago = el('div', { clase: 'seccion-pago', atributos: { hidden: '' } },
    tarjeta(el('h2', {}, '¿Cuánto pagaste?'), botonesPago, pagado.raiz, debe, pagos.raiz),
    tarjeta(el('h2', {}, '¿Llegó la factura electrónica?'), el('p', { clase: 'ayuda' }, 'Si no llegó, queda en tu lista de facturas electrónicas por cobrar al proveedor.'), botonesFe),
    tarjeta(foto.raiz),
    guardar.raiz);
  terminar.addEventListener('click', () => {
    avisoTerminar.hidden = true;
    if (!lineas.length) { avisoTerminar.textContent = 'Agrega al menos un producto.'; avisoTerminar.hidden = false; return; }
    if (!captura.hidden && select.value) { avisoTerminar.textContent = 'Tienes un producto a medio cargar: agrégalo a la factura o bórralo.'; avisoTerminar.hidden = false; return; }
    zonaAgregar.hidden = true;
    terminar.hidden = true;
    volverAgregar.hidden = false;
    seccionPago.hidden = false;
    espacio.hidden = true;
    seccionPago.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
  volverAgregar.addEventListener('click', () => {
    zonaAgregar.hidden = false;
    terminar.hidden = false;
    volverAgregar.hidden = true;
    seccionPago.hidden = true;
    espacio.hidden = false;
    select.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
  cont.replaceChildren(titulo('Compra', volver),
    tarjeta(proveedor.raiz, numero.raiz),
    tarjeta(el('h2', {}, 'Productos que llegaron'), cabTicket, ticket, el('div', { clase: 'fila total' }, el('span', {}, 'Total factura'), totalTxt),
      zonaAgregar, avisoTerminar, terminar, volverAgregar),
    seccionPago, espacio);
}
