// Spec 005 · Inicio del dueño: alertas, vales y fiados por aprobar, correcciones pedidas y turnos abiertos.
import { consultar } from '../../app/envio';
import { verFoto } from '../../app/fotos';
import { mensajeError } from '../../app/errores';
import {
 aviso, avisoUnico, boton, cargando, el, fecha, hora, pedirMotivo, pesos, tarjeta, titulo, vacio } from '../../app/kit';
import { ir } from '../../app/rutas';

interface Resumen {
  alertas: { id: string; tipo: string; sede: string | null; datos: Record<string, unknown>; tabla: string | null; registro: string | null; fecha: string }[];
  pendientes: { id: string; tipo: string; valor: number; fecha: string; sede: string; registro: string; para: string | null; cliente: string | null; concepto: string | null; fotos: string[]; lineas: { producto: string; cantidad: number; valor: number }[] | null }[];
  correcciones: { id: string; tabla: string; registro: string; motivo: string; quien: string; fecha: string }[];
  turnos_abiertos: { turno: string; sede: string; responsable: string; desde: string }[];
}

function textoAlerta(a: Resumen['alertas'][number]): string {
  const d = a.datos as Record<string, string | number | boolean>;
  switch (a.tipo) {
    case 'cierre': return `Cierre de ${d.responsable}: ${Number(d.diferencia) === 0 ? 'cuadró' : Number(d.diferencia) > 0 ? `sobran ${pesos(d.diferencia as number)}` : `faltan ${pesos(-(d.diferencia as number))}`}`;
    case 'cierre_otra_persona': return `${d.cerrado_por} cerró el turno de ${d.responsable}: diferencia ${pesos(d.diferencia as number)}`;
    case 'ajuste_apertura': return `${d.quien} abrió con diferencia (entregó ${d.entrego ?? 'nadie'})`;
    case 'ajuste_durante': return `${d.quien} reportó diferencia de inventario`;
    case 'vale': return `Vale registrado por ${d.quien}`;
    case 'fiado': return `Fiado a ${d.cliente} por ${pesos(d.valor as number)}${d.supera_cupo ? ' (supera el cupo)' : ''}`;
    case 'salida_base': return `${d.quien} registró salida de la base`;
    case 'compra_credito': return `Compra a crédito: ${d.proveedor} ${pesos(d.pendiente as number)}, vence ${d.vence}`;
    case 'compra_credito_no_pactado': return `Compra sin pagar completa a ${d.proveedor} (de contado): debe ${pesos(d.pendiente as number)}`;
    case 'cambio_costo': return `${d.producto} cambió de costo: ${pesos(d.antes as number)} → ${pesos(d.ahora as number)} (${d.proveedor})`;
    case 'factura_repetida': return `Factura ${d.numero} de ${d.proveedor} ya estaba registrada`;
    case 'correccion_pedida': return `${d.quien} pide corregir: ${d.motivo}`;
    case 'cliente_nuevo': return `${d.quien} creó el cliente ${d.cliente}`;
    case 'proveedor_nuevo': return `${d.quien} creó el proveedor ${d.proveedor}`;
    case 'pago_turno_doble': return `${d.quien} pagó otro turno hoy a ${d.persona} (${pesos(d.valor as number)}): ya tenía un pago de turno este día`;
    case 'pago_turno_propio': return `${d.quien} se pagó su propio turno: ${pesos(d.valor as number)}`;
    case 'correccion_turno_cerrado': return `${d.quien} corrigió un registro de un turno ya cerrado: ${pesos(d.antes as number)} → ${pesos(d.despues as number)}`;
    case 'producto_nuevo': return `${d.quien} creó el producto ${d.producto} a ${pesos(d.precio as number)}: revisa el precio y la categoría`;
    default: return a.tipo;
  }
}

export async function pantallaInicioDueno(cont: HTMLElement): Promise<void> {
  cont.replaceChildren(cargando());
  const [r, uso] = await Promise.all([
    consultar<Resumen>('resumen_dueno'),
    consultar<{ usado: number; limite: number; porcentaje: number }>('uso_fotos').catch(() => null),
  ]);
  const decidir = async (id: string, accion: 'aprobar' | 'rechazar', caja: HTMLElement) => {
    let motivo: string | null = null;
    if (accion === 'rechazar') {
      motivo = await pedirMotivo(caja, '¿Por qué lo rechazas? (queda como deuda de quien lo registró)');
      if (!motivo) return;
    }
    try {
      await consultar('decidir', { p_tabla: 'movimientos', p_registro: id, p_accion: accion, p_motivo: motivo });
      caja.replaceChildren(aviso(accion === 'aprobar' ? 'Aprobado' : 'Rechazado', 'ok'));
    } catch (e) { avisoUnico(caja, mensajeError(e), 'alerta', true); }
  };
  cont.replaceChildren(
    titulo('Inicio'),
    uso && uso.porcentaje >= 80
      ? aviso(`El espacio de fotos va en ${uso.porcentaje}% (${Math.round(uso.usado / 1048576)} de ${Math.round(uso.limite / 1048576)} MB). Hay que liberar espacio o ampliar el plan antes de que se llene.`, 'alerta')
      : el('span'),
    r.turnos_abiertos.length ? tarjeta(el('h2', {}, 'Turnos abiertos'), ...r.turnos_abiertos.map((t) => el('p', {}, `${t.sede}: ${t.responsable} desde ${hora(t.desde)}`))) : el('span'),
    el('h2', {}, `Por aprobar (${r.pendientes.length})`),
    ...(r.pendientes.length ? r.pendientes.map((p) => {
      const caja = el('div', { clase: 'tarjeta' },
        el('div', { clase: 'mov-cab' }, el('strong', {}, `${p.tipo === 'vale' ? 'Vale' : 'Fiado'} · ${pesos(p.valor)}`), el('small', {}, `${p.sede} · ${fecha(p.fecha)} ${hora(p.fecha)}`)),
        el('p', {}, p.tipo === 'vale' ? `Para ${p.para} · registró ${p.registro}` : `Cliente ${p.cliente} · registró ${p.registro}`),
        p.concepto ? el('p', {}, p.concepto) : null,
        ...(p.lineas ?? []).map((l) => el('p', { clase: 'ayuda' }, `${l.cantidad} × ${l.producto} = ${pesos(l.valor)}`)),
        el('div', { clase: 'miniaturas' }));
      const minis = caja.querySelector('.miniaturas')!;
      for (const f of p.fotos ?? []) void verFoto(f).then((n) => minis.append(n));
      caja.append(el('div', { clase: 'botones-par' },
        boton('Aprobar', () => decidir(p.id, 'aprobar', caja)),
        boton('Rechazar', () => decidir(p.id, 'rechazar', caja), 'boton secundario')));
      return caja;
    }) : [vacio('Nada por aprobar.')]),
    el('h2', {}, `Correcciones pedidas (${r.correcciones.length})`),
    ...(r.correcciones.length ? r.correcciones.map((c) => {
      const caja = tarjeta(el('p', {}, `${c.quien}: ${c.motivo}`), el('small', {}, `${fecha(c.fecha)} ${hora(c.fecha)}`));
      caja.append(c.tabla === 'movimientos' || c.tabla === 'ajustes'
        ? boton('Ver, corregir o anular', () => ir('registro', { tabla: c.tabla, id: c.registro }), 'enlace')
        : boton('Anular el registro', async () => {
          const m = await pedirMotivo(caja, 'Motivo de la anulación');
          if (!m) return;
          await consultar('decidir', { p_tabla: c.tabla, p_registro: c.registro, p_accion: 'anular', p_motivo: m });
          ir('inicio');
        }, 'enlace'));
      return caja;
    }) : [vacio('Sin pedidos de corrección.')]),
    el('div', { clase: 'mov-cab' }, el('h2', {}, `Alertas (${r.alertas.length})`),
      r.alertas.length ? boton('Marcar todas como vistas', async () => { await consultar('marcar_alertas_vistas', { p_ids: r.alertas.map((a) => a.id) }); ir('inicio'); }, 'enlace mini') : null),
    ...(r.alertas.length ? r.alertas.map((a) => {
      const contenido = [el('span', {}, textoAlerta(a)), el('small', { clase: 'ayuda' }, `${a.sede ?? ''} · ${fecha(a.fecha)} ${hora(a.fecha)}`)];
      // 006 FR-010: la alerta abre el registro (ver, marcar vista, corregir, anular)
      if (a.registro && (a.tabla === 'movimientos' || a.tabla === 'ajustes'))
        return el('button', { clase: 'mov mov-toque', atributos: { type: 'button' }, al: { click: () => ir('registro', { tabla: a.tabla!, id: a.registro!, alerta: a.id }) } }, ...contenido);
      if (a.registro && a.tabla === 'cierres')
        return el('button', { clase: 'mov mov-toque', atributos: { type: 'button' }, al: { click: async () => { await consultar('marcar_alertas_vistas', { p_ids: [a.id] }); ir('cierres', { id: a.registro! }); } } }, ...contenido);
      return el('div', { clase: 'mov' }, ...contenido);
    }) : [vacio('Sin alertas nuevas.')]),
  );
}
