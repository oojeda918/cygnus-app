// Compra (002 FR-005, rondas 10-13): proveedor (o crearlo ahí mismo), productos con mosaicos como el fiado,
// cantidades con − / + y paquetes (+30, +24, +6), costo por línea = total del producto en la factura,
// pago "todo / una parte / nada" y más datos opcionales (factura electrónica, envases).
import { cargarCatalogo, catalogo, productosSede } from '../app/catalogo';
import { consultar, enviar } from '../app/envio';
import { fotos } from '../app/fotos';
import {
  boton, botonConAviso, campo, campoBuscable, campoMonto, el, interruptor, pesos, selector, tarjeta, titulo, uuid,
  type CampoMonto,
} from '../app/kit';
import { avisarAlVolver, ir } from '../app/rutas';
import { conexion } from '../datos/cliente';
import { leerCantidad } from '../ui/planilla';
import { pagosMixtos } from './movimientos';

interface Linea { producto: string; nombre: string; unidades: number; costo: CampoMonto; raiz: HTMLElement; pintar(): void }

async function ultimoCosto(producto: string): Promise<number | null> {
  const { data } = await conexion().from('compra_lineas').select('costo_unitario').eq('producto_id', producto).order('id', { ascending: false }).limit(1);
  return ((data ?? [])[0] as { costo_unitario: number } | undefined)?.costo_unitario ?? null;
}

const normalizar = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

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
    crear: async (nombre) => {
      const nuevo = uuid();
      await enviar('crear_proveedor', { p_id: nuevo, p_nombre: nombre, p_celular: null, p_dias_credito: 0 }, 'Proveedor nuevo');
      c.proveedores.push({ id: nuevo, nombre, celular: null, dias_credito: 0, activo: true });
      return { valor: nuevo, texto: nombre, detalle: 'Nuevo · de contado' };
    },
  });
  const numero = campo('Número de factura (opcional)');

  // ── Total y pago (R13-5) ──
  const totalTxt = el('strong', { clase: 'num' }, pesos(0));
  const total = () => lineas.reduce((s, l) => s + (l.costo.valor() ?? 0), 0);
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

  // ── Productos: mosaicos con buscador (R13-1) ──
  const lista = el('div', { clase: 'lineas-compra' });
  const vacia = el('p', { clase: 'ayuda' }, 'Toca los productos que llegaron.');
  const agregar = (prod: { id: string; nombre: string }) => {
    const ya = lineas.find((l) => l.producto === prod.id);
    if (ya) { ya.unidades += 1; ya.pintar(); ya.raiz.scrollIntoView({ block: 'nearest' }); return; }
    const cantidad = el('input', { clase: 'cantidad', atributos: { type: 'text', inputmode: 'numeric', 'aria-label': `Unidades de ${prod.nombre}` } });
    const pista = el('p', { clase: 'ayuda' });
    let ultimo: number | null = null;
    const costo = campoMonto({ etiqueta: 'Costo total de este producto', alCambiar: () => { linea.pintar(); recalcular(); } });
    const quitar = () => {
      const i = lineas.indexOf(linea);
      if (i >= 0) lineas.splice(i, 1);
      linea.raiz.remove();
      vacia.hidden = lineas.length > 0;
      recalcular();
    };
    const linea: Linea = {
      producto: prod.id, nombre: prod.nombre, unidades: 1, costo, raiz: el('div'),
      pintar() {
        if (linea.unidades <= 0) { quitar(); return; }
        cantidad.value = String(linea.unidades);
        const v = costo.valor();
        const unit = v ? Math.round(v / linea.unidades) : null;
        const partes = [unit ? `${pesos(unit)} c/u` : 'Escribe el valor que dice la factura para este producto'];
        if (unit && ultimo) partes.push(unit > ultimo ? `subió de ${pesos(ultimo)}` : unit < ultimo ? `bajó de ${pesos(ultimo)}` : 'igual que la última vez');
        else if (ultimo) partes.push(`la última vez: ${pesos(ultimo)} c/u`);
        pista.textContent = partes.join(' · ');
        pista.className = `ayuda ${unit && ultimo && unit > ultimo ? 'sube' : ''}`;
      },
    };
    cantidad.addEventListener('change', () => { linea.unidades = leerCantidad(cantidad.value) ?? 0; linea.pintar(); });
    void ultimoCosto(prod.id).then((u) => { ultimo = u; if (lineas.includes(linea)) linea.pintar(); });
    const mas = (n: number) => () => { linea.unidades += n; linea.pintar(); };
    const paquetes = c.presentaciones.filter((p) => p.producto_id === prod.id && p.activa && p.estado === 'aprobada').sort((a, b) => b.unidades - a.unidades);
    linea.raiz = el('div', { clase: 'linea-compra' },
      el('div', { clase: 'mov-cab' }, el('strong', {}, prod.nombre),
        el('button', { clase: 'papelera', atributos: { type: 'button', 'aria-label': `Quitar ${prod.nombre}` }, al: { click: quitar } }, '🗑 Quitar')),
      el('div', { clase: 'stepper' },
        el('button', { clase: 'paso', atributos: { type: 'button', 'aria-label': 'Una menos' }, al: { click: mas(-1) } }, '−'),
        cantidad,
        el('button', { clase: 'paso', atributos: { type: 'button', 'aria-label': 'Una más' }, al: { click: mas(1) } }, '+'),
        ...paquetes.map((p) => el('button', { clase: 'chip paquete', atributos: { type: 'button', 'aria-label': `Sumar ${p.nombre} (${p.unidades})` }, al: { click: mas(p.unidades) } }, `+${p.unidades}`))),
      costo.raiz, pista);
    lineas.push(linea);
    lista.append(linea.raiz);
    vacia.hidden = true;
    linea.pintar();
    recalcular();
  };

  const productos = productosSede();
  const buscador = el('input', { clase: 'texto', atributos: { type: 'search', placeholder: 'Buscar producto…', 'aria-label': 'Buscar producto', enterkeyhint: 'search' } });
  const teclas = el('div', { clase: 'teclas-productos' });
  const formNuevo = el('div', { clase: 'nuevo-producto', atributos: { hidden: '' } });
  const pintarTeclas = () => {
    const q = normalizar(buscador.value);
    const visibles = productos.filter((p) => !q || normalizar(p.nombre).includes(q)).slice(0, q ? 30 : 12);
    const botones: HTMLElement[] = visibles.map((p) => el('button', { clase: 'tecla-producto', atributos: { type: 'button' }, al: { click: () => agregar(p) } }, p.nombre));
    if (q && !productos.some((p) => normalizar(p.nombre) === q)) {
      const texto = buscador.value.trim();
      botones.push(el('button', { clase: 'tecla-producto crear', atributos: { type: 'button' }, al: { click: () => abrirNuevo(texto) } }, `+ Crear «${texto}»`));
    }
    teclas.replaceChildren(...botones);
  };
  buscador.addEventListener('input', pintarTeclas);
  buscador.addEventListener('focus', () => setTimeout(() => buscador.scrollIntoView({ block: 'start', behavior: 'smooth' }), 250));

  // Producto nuevo desde la compra (R13-6): nombre, categoría y precio de venta; el dueño recibe alerta.
  const abrirNuevo = (nombre: string) => {
    const n = campo('Nombre del producto', { valor: nombre });
    const cats = c.categoriasProducto.filter((x) => x.activa).sort((a, b) => a.orden - b.orden);
    const cat = selector('Categoría', cats.map((x) => ({ valor: x.id, texto: x.nombre })));
    const precio = campoMonto({ etiqueta: 'Precio de venta' });
    const crear = botonConAviso('Crear y agregar', async () => {
      if (!n.valor()) throw new Error('Escribe el nombre.');
      if (!cat.valor()) throw new Error('Elige la categoría.');
      if (!precio.valor()) throw new Error('Escribe el precio de venta.');
      const nuevo = await consultar<string>('crear_producto', { p_id: uuid(), p_nombre: n.valor(), p_categoria: cat.valor(), p_precio: precio.valor() });
      await cargarCatalogo();
      productos.splice(0, productos.length, ...productosSede());
      formNuevo.hidden = true;
      buscador.value = '';
      pintarTeclas();
      agregar({ id: nuevo, nombre: n.valor() });
    });
    formNuevo.replaceChildren(el('h3', {}, 'Producto nuevo'),
      el('p', { clase: 'ayuda' }, 'El dueño recibe un aviso para revisarlo.'), n.raiz, cat.raiz, precio.raiz, crear.raiz,
      boton('Cancelar', () => { formNuevo.hidden = true; }, 'enlace'));
    formNuevo.hidden = false;
    formNuevo.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  pintarTeclas();

  // ── Más datos (opcional, R13-9) ──
  const fe = interruptor('¿Llegó la factura electrónica?', false);
  const envases = campo('Envases devueltos', { modo: 'numeric' });
  const foto = fotos('Foto de la factura', { minimo: 1 });

  const guardar = botonConAviso('Guardar compra', async () => {
    if (!proveedor.valor()) throw new Error('FALTA_PROVEEDOR');
    if (!lineas.length) throw new Error('SIN_LINEAS');
    const sinCosto = lineas.find((l) => !l.costo.valor());
    if (sinCosto) throw new Error(`Falta el costo de ${sinCosto.nombre}.`);
    if (modoPago === 'parte' && !pagado.valor()) throw new Error('Escribe cuánto pagaste.');
    foto.validar();
    const t = recalcular();
    const u = foto.ubicacion();
    const r = await enviar<{ pendiente: number }>('registrar_compra', { p: {
      id, turno, proveedor: proveedor.valor(), numero: numero.valor() || null, total: t,
      lineas: lineas.map((l) => ({ producto: l.producto, unidades: l.unidades, costo_linea: l.costo.valor() })),
      pagos: modoPago === 'nada' ? [] : pagos.pagos(), fe_recibida: fe.valor(), envases_devueltos: leerCantidad(envases.valor()) ?? 0, fotos: foto.rutas(),
      lat: u?.lat, lon: u?.lon, precision: u?.precision } }, `Compra ${pesos(t)}`);
    avisarAlVolver(r.estado === 'enviado' && r.datos.pendiente > 0
      ? `Compra guardada. Quedan ${pesos(r.datos.pendiente)} por pagar al proveedor; el dueño ya fue avisado.`
      : 'Compra guardada.');
    volver();
  });

  pintarPago();
  cont.replaceChildren(titulo('Compra', volver),
    tarjeta(proveedor.raiz, numero.raiz),
    tarjeta(el('h2', {}, 'Productos que llegaron'), buscador, teclas, formNuevo, vacia, lista,
      el('div', { clase: 'fila total' }, el('span', {}, 'Total factura'), totalTxt)),
    tarjeta(el('h2', {}, '¿Cuánto pagaste?'), botonesPago, pagado.raiz, debe, pagos.raiz),
    tarjeta(foto.raiz),
    el('details', { clase: 'tarjeta' }, el('summary', {}, 'Más datos (opcional)'), fe.raiz, envases.raiz),
    guardar.raiz);
}
