// Spec 001 (apertura) y 002 (Mi turno). Bloques D y E.
import { catalogo, elegirSede, nombreSede, productosSede, sedeActiva } from '../app/catalogo';
import { consultar, enviar, fallidosMios, descartarFallido, pendientesMios } from '../app/envio';
import { mensajeError } from '../app/errores';
import { pantallaRecibo } from './movimientos';
import { fotos } from '../app/fotos';
import {
  areaTexto, aviso, boton, botonConAviso, campoMonto, cargando, el, fecha, fila, hora, pesos, tarjeta, titulo, uuid, vacio,
} from '../app/kit';
import { avisarGuardado, ir } from '../app/rutas';
import { exigirYo } from '../app/sesion';
import { leerCantidad } from '../ui/planilla';
import { conexion } from '../datos/cliente';

export interface InfoApertura {
  sede: string;
  turno_abierto: { id: string; responsable: string; responsable_nombre: string; abierto_en: string; es_mio: boolean } | null;
  base_registrada: number;
  entrego: string | null;
  entrego_nombre: string | null;
  cerrado_en: string | null;
  existencias: { producto: string; existencia: number }[];
}

export const infoApertura = () => consultar<InfoApertura>('info_apertura', { p_sede: sedeActiva() });

function selectorSede(): HTMLElement | null {
  const yo = exigirYo();
  if (yo.perfil !== 'dueno') return null;
  const sedes = catalogo().sedes.filter((s) => s.activa);
  return el('div', { clase: 'chips' }, ...sedes.map((s) =>
    el('button', { clase: `chip ${s.id === sedeActiva() ? 'activo' : ''}`, atributos: { type: 'button' }, al: { click: () => { elegirSede(s.id); ir('turno'); } } }, s.nombre)));
}

// ── Entrada: decide entre abrir turno, mi turno o turno de otra persona ──
export async function pantallaTurno(cont: HTMLElement): Promise<void> {
  cont.replaceChildren(cargando());
  const info = await infoApertura();
  const yo = exigirYo();
  if (!info.turno_abierto) return pantallaApertura(cont, info);
  if (info.turno_abierto.es_mio || yo.perfil === 'dueno') return pantallaMiTurno(cont, info.turno_abierto.id, info);
  cont.replaceChildren(
    titulo('Turno'), selectorSede() ?? el('span'),
    tarjeta(el('h2', {}, `Turno abierto de ${info.turno_abierto.responsable_nombre}`),
      el('p', {}, `Desde ${fecha(info.turno_abierto.abierto_en)} a las ${hora(info.turno_abierto.abierto_en)}.`),
      el('p', {}, 'Si se fue sin cerrar, puedes cerrarlo tú con fotos de la plata y del inventario. Quedará marcado y la diferencia será de quien abrió.')),
    boton(`Cerrar el turno de ${info.turno_abierto.responsable_nombre.split(' ')[0]}`, () => ir('cierre', { otra: '1' }), 'boton secundario'));
}

// ── Apertura (001) ──
function pantallaApertura(cont: HTMLElement, info: InfoApertura): void {
  const yo = exigirYo();
  if (yo.perfil === 'empleado') { cont.replaceChildren(titulo('Turno'), vacio('No hay turno abierto.')); return; }
  const id = uuid();
  const abrir = botonConAviso(`Recibí ${pesos(info.base_registrada)} · Abrir turno`, async () => {
    const r = await enviar('abrir_turno', { p: { id, sede: sedeActiva(), base: info.base_registrada } }, 'Abrir turno');
    avisarGuardado(r.estado, `Turno abierto con ${pesos(info.base_registrada)} de base.`);
    ir('turno');
  });
  const diferencia = el('div', { atributos: { hidden: '' } });
  const enlace = boton('¿Algo no cuadra?', () => {
    diferencia.hidden = false;
    abrir.raiz.hidden = true;
    enlace.hidden = true;
    diferencia.replaceChildren(...formularioDiferenciaApertura(info, id));
  }, 'enlace discreto');
  cont.replaceChildren(
    titulo('Abrir turno'), selectorSede() ?? el('span'),
    tarjeta(
      el('p', { clase: 'etiqueta' }, 'Base que te entregan'),
      el('p', { clase: 'grande' }, pesos(info.base_registrada)),
      info.entrego_nombre
        ? el('p', {}, `La dejó ${info.entrego_nombre} el ${fecha(info.cerrado_en!)} a las ${hora(info.cerrado_en!)}.`)
        : el('p', {}, 'Es el primer turno de esta sede.'),
      el('p', {}, 'El inventario sigue con lo que quedó en el último cierre.')),
    abrir.raiz, enlace, diferencia);
}

function formularioDiferenciaApertura(info: InfoApertura, id: string): HTMLElement[] {
  const base = campoMonto({ etiqueta: 'Base que recibiste de verdad', valor: info.base_registrada });
  const existencias = new Map(info.existencias.map((e) => [e.producto, e.existencia]));
  const reales = new Map<string, number>();
  const buscador = el('input', { clase: 'texto', atributos: { type: 'search', placeholder: 'Buscar producto…', 'aria-label': 'Buscar producto' } });
  const lista = el('div', { clase: 'lista-conteo' });
  const productos = productosSede();
  const pintar = () => {
    const q = buscador.value.trim().toLowerCase();
    lista.replaceChildren(...productos.filter((p) => !q || p.nombre.toLowerCase().includes(q)).map((p) => {
      const input = el('input', { clase: 'cantidad', atributos: { type: 'text', inputmode: 'numeric', 'aria-label': `Hay de verdad de ${p.nombre}`, placeholder: String(existencias.get(p.id) ?? 0) } });
      const r = reales.get(p.id);
      if (r !== undefined) input.value = String(r);
      input.addEventListener('input', () => {
        const c = leerCantidad(input.value);
        input.value = c === null ? '' : String(c);
        if (c === null || c === (existencias.get(p.id) ?? 0)) reales.delete(p.id); else reales.set(p.id, c);
      });
      return el('div', { clase: 'linea-conteo' }, el('span', {}, p.nombre, el('small', {}, `Registrado: ${existencias.get(p.id) ?? 0}`)), input);
    }));
  };
  buscador.addEventListener('input', pintar);
  pintar();
  const motivo = areaTexto('¿Qué pasó?', 'Ej.: faltan 2 Poker, la base estaba incompleta');
  const foto = fotos('Foto de lo que recibiste', { minimo: 1 });
  const guardar = botonConAviso('Abrir turno con diferencia', async () => {
    if (!motivo.valor()) throw new Error('FALTA_MOTIVO');
    foto.validar();
    const r = await enviar('abrir_turno', { p: { id, sede: sedeActiva(), base: base.valor() ?? 0, motivo: motivo.valor(), fotos: foto.rutas(),
      lineas: [...reales].map(([producto, real]) => ({ producto, real })) } }, 'Abrir turno con diferencia');
    avisarGuardado(r.estado, 'Turno abierto. La diferencia le llega al dueño.');
    ir('turno');
  });
  return [
    aviso('La diferencia queda a nombre de quien te entregó y le llega al dueño.', 'info'),
    tarjeta(base.raiz),
    tarjeta(el('h2', {}, 'Inventario'), el('p', {}, 'Escribe solo los productos que no cuadran.'), buscador, lista),
    tarjeta(motivo.raiz, foto.raiz),
    guardar.raiz,
  ];
}

// ── Mi turno (002 H7) ──
interface Mov {
  id: string; tipo: string; valor: number; creado_en: string; concepto: string | null; categoria_salida_id: string | null;
  persona_id: string | null; cliente_id: string | null; sale_de_base: boolean; va_a_base: boolean; fotos: string[];
  movimiento_pagos: { bolsillo_id: string; valor: number }[];
  recibos: { movimiento_id: string } | { movimiento_id: string }[] | null;
}

const NOMBRE_TIPO: Record<string, string> = {
  gasto: 'Gasto', pago_proveedor: 'Compra', pago_turno: 'Pago de turno', vale: 'Vale', incentivo: 'Incentivo',
  fiado: 'Fiado', entrada_base: 'Ingreso de plata',
};

async function pantallaMiTurno(cont: HTMLElement, turno: string, info: InfoApertura): Promise<void> {
  const [{ data, error }, estados] = await Promise.all([
    conexion().from('movimientos')
      .select('id,tipo,valor,creado_en,concepto,categoria_salida_id,persona_id,cliente_id,sale_de_base,va_a_base,fotos,movimiento_pagos(bolsillo_id,valor),recibos(movimiento_id)')
      .eq('turno_id', turno).order('creado_en', { ascending: false }),
    consultar<Record<string, { estado: string; correccion_pedida: boolean }>>('estado_movimientos', { p_turno: turno }),
  ]);
  if (error) throw error;
  const movs = (data ?? []) as Mov[];
  const c = catalogo();
  const accesos: [string, string, string][] = [
    ['gasto', 'Gasto', '🧾'], ['compra', 'Compra', '📦'], ['pago-turno', 'Pago de turno', '👥'],
    ['vale', 'Vale', '🎟️'], ['incentivo', 'Incentivo', '⭐'], ['ingreso', 'Ingreso de plata', '💵'],
  ];

  // Totales por tipo y por bolsillo (solo vigentes)
  const vigentes = movs.filter((m) => !['anulado', 'rechazado'].includes(estados[m.id]?.estado ?? ''));
  const porTipo = new Map<string, number>();
  const porBolsillo = new Map<string, number>();
  for (const m of vigentes) {
    porTipo.set(m.tipo, (porTipo.get(m.tipo) ?? 0) + m.valor);
    for (const p of m.movimiento_pagos) porBolsillo.set(p.bolsillo_id, (porBolsillo.get(p.bolsillo_id) ?? 0) + (m.tipo === 'entrada_base' ? -p.valor : p.valor));
  }

  const pend = pendientesMios();
  const fallidos = fallidosMios();
  const abiertoEn = info.turno_abierto!.abierto_en;
  cont.replaceChildren(
    titulo('Mi turno', undefined, el('small', {}, `desde ${hora(abiertoEn)}`)),
    selectorSede() ?? el('span'),
    exigirYo().perfil === 'dueno' && !info.turno_abierto!.es_mio ? aviso(`Turno de ${info.turno_abierto!.responsable_nombre} en ${nombreSede(sedeActiva())}.`) : el('span'),
    el('div', { clase: 'accesos' }, ...accesos.map(([r, t, i]) =>
      el('button', { clase: 'acceso', atributos: { type: 'button' }, al: { click: () => ir(r, { turno }) } }, el('span', { clase: 'icono', atributos: { 'aria-hidden': 'true' } }, i), t))),
    el('div', { clase: 'enlaces-discretos' },
      boton('Fiado', () => ir('fiado', { turno }), 'enlace discreto'),
      boton('Stock y precios', () => ir('stock'), 'enlace discreto'),
      boton('Reportar diferencia de inventario', () => ir('ajuste', { turno }), 'enlace discreto')),
    ...pend.map((p) => aviso(`Esperando señal: ${p.descripcion}`, 'alerta')),
    ...fallidos.map((f) => el('div', { clase: 'nota nota-alerta' }, `No se guardó: ${f.descripcion}. ${mensajeError(f.error ?? '')}`,
      boton('Entendido', () => { descartarFallido(f.id); ir('turno'); }, 'enlace'))),
    el('h2', {}, 'Lo registrado'),
    movs.length ? el('div', { clase: 'lista-movs' }, ...movs.map((m) => {
      const est = estados[m.id];
      const cat = c.categoriasSalida.find((x) => x.id === m.categoria_salida_id)?.nombre;
      const quien = c.personas.find((p) => p.id === m.persona_id)?.nombre ?? c.clientes.find((x) => x.id === m.cliente_id)?.nombre;
      const bolsillos = m.movimiento_pagos.map((p) => c.bolsillos.find((b) => b.id === p.bolsillo_id)?.nombre).filter(Boolean).join(' + ');
      const detalle = [cat, quien, m.concepto, m.sale_de_base ? 'Sale de la base' : '', m.va_a_base ? 'Va a la base' : '', bolsillos].filter(Boolean).join(' · ');
      const chip = est && est.estado !== 'vigente' ? el('span', { clase: `estado-chip ${est.estado}` }, est.estado) : null;
      // Ronda 18: pago de turno sin recibo por WhatsApp → marca y botón para enviarlo
      const sinRecibo = (m.tipo === 'pago_turno' || m.tipo === 'vale') && (Array.isArray(m.recibos) ? !m.recibos.length : !m.recibos);
      const persona = c.personas.find((p) => p.id === m.persona_id);
      const recibo = sinRecibo && persona ? el('span', {}, el('span', { clase: 'estado-chip pendiente' }, 'sin recibo'),
        boton('Enviar recibo', () => pantallaRecibo(cont, { tipo: m.tipo as 'pago_turno' | 'vale', movimiento: m.id, enviado: true, persona, valor: m.valor, medios: bolsillos.replace(' + ', ' y '), fecha: m.creado_en }), 'enlace mini')) : null;
      return el('div', { clase: 'mov', atributos: { 'data-id': m.id } },
        el('div', { clase: 'mov-cab' }, el('strong', {}, NOMBRE_TIPO[m.tipo] ?? m.tipo), el('span', { clase: 'num' }, `${m.tipo === 'entrada_base' ? '+' : ''}${pesos(m.valor)}`)),
        el('div', { clase: 'mov-det' }, el('span', {}, `${hora(m.creado_en)} · ${detalle}`), chip, recibo,
          est?.correccion_pedida ? el('span', { clase: 'estado-chip pendiente' }, 'corrección pedida')
            : boton('Pedir corrección', () => ir('correccion', { id: m.id, turno }), 'enlace mini')));
    })) : vacio('Todavía no hay registros en este turno.'),
    movs.length ? tarjeta(el('h2', {}, 'Totales'),
      ...[...porTipo].map(([t, v]) => fila(NOMBRE_TIPO[t] ?? t, pesos(v))),
      el('hr'),
      ...[...porBolsillo].map(([b, v]) => fila(c.bolsillos.find((x) => x.id === b)?.nombre ?? '', pesos(v)))) : el('span'),
  );
}

// ── Pedir corrección (002 H8) ──
export function pantallaCorreccion(cont: HTMLElement, params: URLSearchParams): void {
  const motivo = areaTexto('¿Qué está mal?', 'Ej.: el valor era $14.000, no $40.000');
  const id = uuid();
  const enviarB = botonConAviso('Pedir corrección', async () => {
    if (!motivo.valor()) throw new Error('FALTA_MOTIVO');
    const r = await enviar('pedir_correccion', { p_id: id, p_tabla: 'movimientos', p_registro: params.get('id'), p_motivo: motivo.valor() }, 'Pedir corrección');
    avisarGuardado(r.estado, 'Pedido de corrección enviado al dueño.', params.get('id') ?? undefined);
    ir('turno');
  });
  cont.replaceChildren(titulo('Pedir corrección', () => ir('turno')),
    el('p', {}, 'No puedes cambiar ni borrar un registro. El dueño revisa tu pedido y lo corrige.'), tarjeta(motivo.raiz), enviarB.raiz);
}

// ── Stock y precios (consulta, T054) ──
export async function pantallaStock(cont: HTMLElement): Promise<void> {
  cont.replaceChildren(cargando());
  const filas = await consultar<{ producto: string; categoria: string; precio: number; existencia: number }[]>('stock_sede', { p_sede: sedeActiva() });
  const buscador = el('input', { clase: 'texto', atributos: { type: 'search', placeholder: 'Buscar producto…', 'aria-label': 'Buscar producto' } });
  const lista = el('div', { clase: 'lista-stock' });
  const pintar = () => {
    const q = buscador.value.trim().toLowerCase();
    let cat = '';
    const hijos: HTMLElement[] = [];
    for (const f of filas.filter((x) => !q || x.producto.toLowerCase().includes(q))) {
      if (f.categoria !== cat) { cat = f.categoria; hijos.push(el('h3', {}, cat)); }
      hijos.push(el('div', { clase: 'fila' }, el('span', {}, f.producto, el('small', {}, pesos(f.precio))), el('strong', { clase: 'num' }, String(f.existencia))));
    }
    lista.replaceChildren(...(hijos.length ? hijos : [vacio('Sin productos.')]));
  };
  buscador.addEventListener('input', pintar);
  pintar();
  cont.replaceChildren(titulo('Stock y precios', () => history.back()), el('p', {}, 'Existencias según el sistema y precios de esta sede.'), buscador, lista);
}

// ── Diferencia de inventario durante el turno (001 FR-014) ──
export async function pantallaAjusteDurante(cont: HTMLElement, params: URLSearchParams): Promise<void> {
  const turno = params.get('turno')!;
  cont.replaceChildren(cargando());
  const conteo = await consultar<{ productos: { producto: string; sugerido: number }[] }>('conteo_cierre', { p_turno: turno });
  const sistema = new Map(conteo.productos.map((p) => [p.producto, p.sugerido]));
  const reales = new Map<string, number>();
  const buscador = el('input', { clase: 'texto', atributos: { type: 'search', placeholder: 'Buscar producto…', 'aria-label': 'Buscar producto' } });
  const lista = el('div', { clase: 'lista-conteo' });
  const productos = productosSede();
  const pintar = () => {
    const q = buscador.value.trim().toLowerCase();
    lista.replaceChildren(...productos.filter((p) => !q || p.nombre.toLowerCase().includes(q)).map((p) => {
      const input = el('input', { clase: 'cantidad', atributos: { type: 'text', inputmode: 'numeric', 'aria-label': `Hay de verdad de ${p.nombre}`, placeholder: String(sistema.get(p.id) ?? 0) } });
      if (reales.has(p.id)) input.value = String(reales.get(p.id));
      input.addEventListener('input', () => {
        const c = leerCantidad(input.value);
        input.value = c === null ? '' : String(c);
        if (c === null) reales.delete(p.id); else reales.set(p.id, c);
      });
      return el('div', { clase: 'linea-conteo' }, el('span', {}, p.nombre, el('small', {}, `Según el sistema: ${sistema.get(p.id) ?? 0}`)), input);
    }));
  };
  buscador.addEventListener('input', pintar);
  pintar();
  const motivo = areaTexto('¿Qué pasó?');
  const foto = fotos('Foto (opcional)');
  const id = uuid();
  const guardar = botonConAviso('Reportar diferencia', async () => {
    if (!reales.size) throw new Error('SIN_LINEAS');
    if (!motivo.valor()) throw new Error('FALTA_MOTIVO');
    const r = await enviar('reportar_ajuste_durante', { p: { id, turno, motivo: motivo.valor(), fotos: foto.rutas(),
      lineas: [...reales].map(([producto, real]) => ({ producto, real })) } }, 'Diferencia de inventario');
    avisarGuardado(r.estado, `Diferencia de ${reales.size} producto${reales.size === 1 ? '' : 's'} reportada al dueño.`);
    ir('turno');
  });
  cont.replaceChildren(titulo('Diferencia de inventario', () => ir('turno')),
    aviso('Queda a nombre de quien abrió este turno y le llega al dueño.'),
    tarjeta(el('p', {}, 'Escribe cuánto hay de verdad, solo en los productos que no cuadran.'), buscador, lista),
    tarjeta(motivo.raiz, foto.raiz), guardar.raiz);
}
