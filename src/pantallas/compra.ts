// Compra (002 FR-005, rondas 10-12): proveedor, factura, productos por unidad con botones de paquete,
// costo por línea con aviso del último costo, pago parcial (el resto queda por pagar) y factura electrónica.
import { catalogo, productosSede } from '../app/catalogo';
import { enviar } from '../app/envio';
import { fotos } from '../app/fotos';
import {
  aviso, boton, botonConAviso, campo, campoBuscable, campoMonto, el, interruptor, pesos, tarjeta, titulo, uuid, type CampoMonto,
} from '../app/kit';
import { avisarAlVolver, ir } from '../app/rutas';
import { conexion } from '../datos/cliente';
import { leerCantidad } from '../ui/planilla';
import { pagosMixtos } from './movimientos';

interface Linea { producto: string; nombre: string; unidades: number | null; costo: CampoMonto; raiz: HTMLElement }

async function ultimoCosto(producto: string): Promise<string | null> {
  const { data } = await conexion().from('compra_lineas')
    .select('costo_unitario, facturas_proveedor(fecha, proveedores(nombre))')
    .eq('producto_id', producto).order('id', { ascending: false }).limit(1);
  const r = (data ?? [])[0] as { costo_unitario: number; facturas_proveedor: { fecha: string; proveedores: { nombre: string } } } | undefined;
  if (!r) return null;
  return `Último costo: ${pesos(r.costo_unitario)} c/u (${r.facturas_proveedor?.proveedores?.nombre ?? ''})`;
}

export function pantallaCompra(cont: HTMLElement, params: URLSearchParams): void {
  const turno = params.get('turno')!;
  const c = catalogo();
  const volver = () => ir('turno');
  const id = uuid();
  const lineas: Linea[] = [];
  const totalTxt = el('strong', { clase: 'num' }, pesos(0));
  const pagos = pagosMixtos('¿Cuánto pagaste y de dónde?', undefined, true);
  const recalcular = () => {
    const total = lineas.reduce((s, l) => s + (l.costo.valor() ?? 0), 0);
    totalTxt.textContent = pesos(total);
    pagos.fijarTotal(total);
    return total;
  };

  // Proveedor (la administradora puede crear uno nuevo, D5)
  const proveedor = campoBuscable('Proveedor', c.proveedores.filter((p) => p.activo).map((p) => ({ valor: p.id, texto: p.nombre,
    detalle: p.dias_credito ? `${p.dias_credito} días de crédito` : 'De contado' })));
  const nuevoNombre = campo('Nombre del proveedor nuevo');
  const nuevoCel = campo('Celular (opcional)', { modo: 'tel' });
  let proveedorNuevo: string | null = null;
  const nuevo = el('details', { clase: 'discreto' }, el('summary', {}, '+ Proveedor nuevo'), nuevoNombre.raiz, nuevoCel.raiz,
    botonConAviso('Crear proveedor', async () => {
      if (!nuevoNombre.valor()) throw new Error('Escribe el nombre.');
      proveedorNuevo = uuid();
      await enviar('crear_proveedor', { p_id: proveedorNuevo, p_nombre: nuevoNombre.valor(), p_celular: nuevoCel.valor() || null, p_dias_credito: 0 }, 'Proveedor nuevo');
      c.proveedores.push({ id: proveedorNuevo, nombre: nuevoNombre.valor(), celular: nuevoCel.valor() || null, dias_credito: 0, activo: true });
      nuevo.replaceChildren(aviso(`Proveedor "${nuevoNombre.valor()}" creado.`, 'ok'));
    }, 'boton secundario').raiz);
  const numero = campo('Número de factura');
  const lista = el('div', { clase: 'lineas-compra' });

  const agregar = (prod: { id: string; nombre: string }) => {
    if (lineas.some((l) => l.producto === prod.id)) return;
    const unidades = el('input', { clase: 'cantidad', atributos: { type: 'text', inputmode: 'numeric', 'aria-label': `Unidades de ${prod.nombre}`, placeholder: '0' } });
    const costo = campoMonto({ etiqueta: 'Costo de esta línea', alCambiar: () => recalcular() });
    const pista = el('p', { clase: 'ayuda' });
    void ultimoCosto(prod.id).then((t) => { pista.textContent = t ?? 'Primera compra de este producto.'; });
    const linea: Linea = { producto: prod.id, nombre: prod.nombre, unidades: null, costo, raiz: el('div') };
    unidades.addEventListener('input', () => { linea.unidades = leerCantidad(unidades.value); unidades.value = linea.unidades === null ? '' : String(linea.unidades); });
    const paquetes = c.presentaciones.filter((p) => p.producto_id === prod.id && p.activa && p.estado === 'aprobada');
    const botones = el('div', { clase: 'chips' }, ...paquetes.map((p) => el('button', { clase: 'chip', atributos: { type: 'button' }, al: { click: () => {
      linea.unidades = (linea.unidades ?? 0) + p.unidades;
      unidades.value = String(linea.unidades);
    } } }, `+${p.unidades}`)));
    linea.raiz = el('div', { clase: 'linea-compra' },
      el('div', { clase: 'mov-cab' }, el('strong', {}, prod.nombre),
        boton('Quitar', () => { lineas.splice(lineas.indexOf(linea), 1); linea.raiz.remove(); recalcular(); }, 'enlace mini')),
      el('div', { clase: 'linea-conteo' }, el('span', {}, 'Unidades'), unidades), botones, costo.raiz, pista);
    lineas.push(linea);
    lista.append(linea.raiz);
  };
  const productos = productosSede();
  const buscadorProducto = campoBuscable('Agregar producto', productos.map((p) => ({ valor: p.id, texto: p.nombre, detalle: p.categoria })), {
    textoVacio: '+ Agregar producto',
    alElegir: (o) => agregar({ id: o.valor, nombre: o.texto }),
  });

  const fe = interruptor('¿Llegó la factura electrónica?', false);
  const envases = campo('Envases devueltos (opcional)', { modo: 'numeric' });
  const foto = fotos('Foto de la factura', { minimo: 1 });
  const guardar = botonConAviso('Guardar compra', async () => {
    const prov = proveedorNuevo ?? proveedor.valor();
    if (!prov) throw new Error('FALTA_PROVEEDOR');
    if (!lineas.length) throw new Error('SIN_LINEAS');
    if (lineas.some((l) => !l.unidades || l.costo.valor() === null)) throw new Error('LINEA_INVALIDA');
    foto.validar();
    const total = recalcular();
    const u = foto.ubicacion();
    const r = await enviar<{ pendiente: number }>('registrar_compra', { p: {
      id, turno, proveedor: prov, numero: numero.valor() || null, total,
      lineas: lineas.map((l) => ({ producto: l.producto, unidades: l.unidades, costo_linea: l.costo.valor() })),
      pagos: pagos.pagos(), fe_recibida: fe.valor(), envases_devueltos: leerCantidad(envases.valor()) ?? 0, fotos: foto.rutas(),
      lat: u?.lat, lon: u?.lon, precision: u?.precision } }, `Compra ${pesos(total)}`);
    if (r.estado === 'enviado' && r.datos.pendiente > 0) avisarAlVolver(`Compra guardada. Quedan ${pesos(r.datos.pendiente)} por pagar al proveedor; el dueño ya fue avisado.`);
    volver();
  });
  cont.replaceChildren(titulo('Compra', volver),
    tarjeta(proveedor.raiz, nuevo, numero.raiz),
    tarjeta(el('h2', {}, 'Productos (por unidad)'), lista, buscadorProducto.raiz, el('div', { clase: 'fila total' }, el('span', {}, 'Total factura'), totalTxt)),
    tarjeta(pagos.raiz),
    tarjeta(fe.raiz, envases.raiz),
    tarjeta(foto.raiz),
    guardar.raiz);
}
