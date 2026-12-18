// Fiado como una venta (ronda 11): productos y cantidades; el valor sale de los precios del turno (F4).
// Cliente de la lista o nuevo (F5); WhatsApp al terminar (F6); pendiente de aprobación del dueño.
import { catalogo, productosSede } from '../app/catalogo';
import { enviar } from '../app/envio';
import {
  aviso, boton, botonConAviso, campo, campoBuscable, campoMonto, el, pesos, tarjeta, titulo, uuid,
} from '../app/kit';
import { ir } from '../app/rutas';
import { conexion } from '../datos/cliente';
import { leerCantidad } from '../ui/planilla';

interface LineaFiado { producto?: string; concepto?: string; nombre: string; cantidad: number; precio: number }

export async function pantallaFiado(cont: HTMLElement, params: URLSearchParams): Promise<void> {
  const turno = params.get('turno')!;
  const volver = () => ir('turno');
  const c = catalogo();
  const { data } = await conexion().from('turno_existencias').select('producto_id,precio').eq('turno_id', turno);
  const precios = new Map(((data ?? []) as { producto_id: string; precio: number }[]).map((x) => [x.producto_id, x.precio]));
  const productos = productosSede().filter((p) => precios.has(p.id));
  const lineas: LineaFiado[] = [];
  const id = uuid();

  const cliente = campoBuscable('Cliente', c.clientes.filter((x) => x.activo).map((x) => ({ valor: x.id, texto: x.nombre, detalle: x.celular ?? undefined })));
  const nuevoNombre = campo('Nombre');
  const nuevoCel = campo('Celular', { modo: 'tel' });
  let clienteNuevo: { id: string; nombre: string; celular: string } | null = null;
  const nuevo = el('details', { clase: 'discreto' }, el('summary', {}, '+ Cliente nuevo'), nuevoNombre.raiz, nuevoCel.raiz,
    botonConAviso('Crear cliente', async () => {
      if (!nuevoNombre.valor()) throw new Error('Escribe el nombre.');
      clienteNuevo = { id: uuid(), nombre: nuevoNombre.valor(), celular: nuevoCel.valor() };
      await enviar('crear_cliente', { p_id: clienteNuevo.id, p_nombre: clienteNuevo.nombre, p_celular: clienteNuevo.celular || null }, 'Cliente nuevo');
      c.clientes.push({ id: clienteNuevo.id, nombre: clienteNuevo.nombre, celular: clienteNuevo.celular || null, cupo: null, activo: true });
      nuevo.replaceChildren(aviso(`Cliente "${clienteNuevo.nombre}" creado.`, 'ok'));
    }, 'boton secundario').raiz);

  const cuenta = el('div', { clase: 'cuenta-fiado' });
  const total = el('strong', { clase: 'num' });
  const pintarCuenta = () => {
    cuenta.replaceChildren(...lineas.map((l, i) => {
      const cant = el('input', { clase: 'cantidad', atributos: { type: 'text', inputmode: 'numeric', 'aria-label': `Cantidad de ${l.nombre}` } });
      cant.value = String(l.cantidad);
      cant.addEventListener('change', () => {
        const n = leerCantidad(cant.value) ?? 0;
        if (n === 0) lineas.splice(i, 1); else l.cantidad = n;
        pintarCuenta();
      });
      return el('div', { clase: 'linea-conteo' }, el('span', {}, l.nombre, el('small', {}, `${pesos(l.precio)} c/u · ${pesos(l.precio * l.cantidad)}`)), cant);
    }));
    total.textContent = pesos(lineas.reduce((s, l) => s + l.precio * l.cantidad, 0));
  };
  const sumar = (p: { id: string; nombre: string }) => {
    const l = lineas.find((x) => x.producto === p.id);
    if (l) l.cantidad += 1;
    else lineas.push({ producto: p.id, nombre: p.nombre, cantidad: 1, precio: precios.get(p.id)! });
    pintarCuenta();
  };

  const buscador = el('input', { clase: 'texto', atributos: { type: 'search', placeholder: 'Buscar producto…', 'aria-label': 'Buscar producto' } });
  const teclas = el('div', { clase: 'teclas-productos' });
  const pintarTeclas = () => {
    const q = buscador.value.trim().toLowerCase();
    teclas.replaceChildren(...productos.filter((p) => !q || p.nombre.toLowerCase().includes(q)).slice(0, 24).map((p) =>
      el('button', { clase: 'tecla-producto', atributos: { type: 'button' }, al: { click: () => sumar(p) } }, p.nombre, el('small', {}, pesos(precios.get(p.id)!)))));
  };
  buscador.addEventListener('input', pintarTeclas);
  pintarTeclas();

  // Línea "Otro" (D3)
  const otroConcepto = campo('¿Qué es?');
  const otroPrecio = campoMonto({ etiqueta: 'Precio' });
  const otro = el('details', { clase: 'discreto' }, el('summary', {}, '+ Otro (no está en la lista)'), otroConcepto.raiz, otroPrecio.raiz,
    boton('Agregar', () => {
      if (!otroConcepto.valor() || !otroPrecio.valor()) return;
      lineas.push({ concepto: otroConcepto.valor(), nombre: otroConcepto.valor(), cantidad: 1, precio: otroPrecio.valor()! });
      otroConcepto.input.value = '';
      otroPrecio.fijar(null);
      pintarCuenta();
    }, 'boton secundario'));

  const guardar = botonConAviso('Guardar fiado', async () => {
    const cli = clienteNuevo?.id ?? cliente.valor();
    if (!cli) throw new Error('FALTA_CLIENTE');
    if (!lineas.length) throw new Error('SIN_LINEAS');
    const r = await enviar<{ valor: number }>('registrar_fiado', { p: { id, turno, cliente: cli,
      lineas: lineas.map((l) => l.producto ? { producto: l.producto, cantidad: l.cantidad } : { concepto: l.concepto, cantidad: l.cantidad, precio: l.precio }) } },
      `Fiado ${total.textContent}`);
    const cel = clienteNuevo?.celular ?? c.clientes.find((x) => x.id === cli)?.celular;
    const nombre = clienteNuevo?.nombre ?? c.clientes.find((x) => x.id === cli)?.nombre ?? '';
    const valor = r.estado === 'enviado' ? r.datos.valor : lineas.reduce((s, l) => s + l.precio * l.cantidad, 0);
    const detalle = lineas.map((l) => `${l.cantidad} ${l.nombre}`).join(', ');
    const texto = `Hola ${nombre}, quedó anotado un fiado por ${pesos(valor)} (${detalle}). Gracias.`;
    const numero = (cel ?? '').replace(/\D/g, '');
    cont.replaceChildren(titulo('Fiado guardado', volver),
      aviso(`Fiado de ${pesos(valor)} para ${nombre}. Queda pendiente de aprobación del dueño.`, 'ok'),
      numero ? el('a', { clase: 'boton whatsapp', atributos: { href: `https://wa.me/${numero.length === 10 ? `57${numero}` : numero}?text=${encodeURIComponent(texto)}`, target: '_blank', rel: 'noopener' } }, 'Enviar por WhatsApp') : el('span'),
      boton('Volver al turno', volver, 'boton secundario'));
  });

  pintarCuenta();
  cont.replaceChildren(titulo('Fiado', volver),
    tarjeta(cliente.raiz, nuevo),
    tarjeta(el('h2', {}, 'Toca lo que se lleva'), buscador, teclas, otro),
    tarjeta(el('h2', {}, 'Cuenta'), cuenta, el('div', { clase: 'fila total' }, el('span', {}, 'Total'), total)),
    guardar.raiz);
}
