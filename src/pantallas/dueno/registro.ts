// Spec 006 FR-010/011/012 · El dueño abre un registro desde una alerta o un pedido de corrección:
// ve todo (fotos, firma, recibo, historial) y puede marcar la alerta como vista, corregir o anular.
// También la decisión de un faltante o sobrante, con motivo obligatorio.
import { catalogo, nombreSede } from '../../app/catalogo';
import { consultar } from '../../app/envio';
import { mensajeError } from '../../app/errores';
import { verFoto } from '../../app/fotos';
import {
  areaTexto, aviso, avisoUnico, boton, botonConAviso, campoMonto, cargando, el, fecha, fila, hora, pedirMotivo, pesos, selector, tarjeta, titulo, uuid,
} from '../../app/kit';
import { avisarAlVolver, ir } from '../../app/rutas';

interface DetalleMov {
  tabla: 'movimientos'; id: string; tipo: string; valor: number; fecha: string; sede: string | null; estado: string; registro: string;
  persona_id: string | null; persona: string | null; cliente: string | null; categoria_id: string | null; categoria: string | null; origen: string | null;
  concepto: string | null; sale_de_base: boolean; va_a_base: boolean; fotos: string[]; turno_abierto: boolean | null; recibo: boolean;
  reemplaza: string | null; reemplazado_por: string | null;
  pagos: { bolsillo_id: string; bolsillo: string; valor: number }[] | null;
  lineas: { producto: string; cantidad: number; valor: number }[] | null;
  historial: { accion: string; motivo: string | null; quien: string; fecha: string; cambios: Record<string, unknown> | null }[] | null;
}
interface DetalleAjuste {
  tabla: 'ajustes'; id: string; momento: string; fecha: string; sede: string | null; motivo: string; fotos: string[]; registro: string;
  entrego: string | null; recibio: string | null; estado: string; valor: number; decision: { decision: string; motivo: string | null } | null;
  lineas: { producto: string | null; tipo: string; registrado: number; real: number; diferencia: number; pesos: number }[] | null;
}

const NOMBRE: Record<string, string> = {
  gasto: 'Gasto', compra: 'Compra', pago_turno: 'Pago de turno', vale: 'Vale', incentivo: 'Incentivo', fiado: 'Fiado',
  entrada_base: 'Ingreso de plata', pago_proveedor: 'Pago a proveedor',
};
const CORREGIBLES = ['gasto', 'pago_turno', 'vale', 'incentivo', 'entrada_base'];
const ACCION: Record<string, string> = { anular: 'Anulado', aprobar: 'Aprobado', rechazar: 'Rechazado', corregir: 'Creado al corregir', fe_recibida: 'Factura electrónica recibida' };

function galeria(rutas: string[], etiqueta: string): HTMLElement {
  const caja = el('div', { clase: 'miniaturas' });
  if (rutas.length) caja.append(boton(etiqueta, async () => {
    caja.replaceChildren(cargando());
    caja.replaceChildren(...await Promise.all(rutas.map((r) => verFoto(r))));
  }, 'enlace mini'));
  return caja;
}

export async function pantallaRegistro(cont: HTMLElement, params: URLSearchParams): Promise<void> {
  const tabla = params.get('tabla') ?? 'movimientos';
  const id = params.get('id')!;
  const alerta = params.get('alerta');
  const volver = () => ir(params.get('volver') ?? 'inicio');
  cont.replaceChildren(cargando());
  const d = await consultar<DetalleMov | DetalleAjuste | null>('detalle_registro', { p_tabla: tabla, p_id: id });
  if (!d) { cont.replaceChildren(titulo('Registro', volver), aviso('Ese registro ya no existe.', 'alerta')); return; }
  const acciones = el('div', { clase: 'acciones-registro' });
  if (alerta) acciones.append(botonConAviso('Marcar alerta como vista', async () => {
    await consultar('marcar_alertas_vistas', { p_ids: [alerta] });
    avisarAlVolver('✓ Alerta marcada como vista.');
    volver();
  }, 'boton secundario').raiz);
  const anular = (caja: HTMLElement) => boton('Anular', async () => {
    const motivo = await pedirMotivo(caja, 'Motivo de la anulación (queda en el historial)');
    if (!motivo) return;
    try {
      await consultar('decidir', { p_tabla: tabla, p_registro: id, p_accion: 'anular', p_motivo: motivo });
      if (alerta) await consultar('marcar_alertas_vistas', { p_ids: [alerta] });
      avisarAlVolver('✓ Registro anulado.');
      volver();
    } catch (e) { avisoUnico(caja, mensajeError(e), 'alerta'); }
  }, 'enlace');

  if (d.tabla === 'ajustes') {
    const caja = tarjeta(
      el('div', { clase: 'mov-cab' }, el('strong', {}, d.momento === 'apertura' ? 'Diferencia al abrir' : d.momento === 'durante' ? 'Diferencia durante el turno' : 'Ajuste del dueño'),
        el('span', { clase: `num ${d.valor < 0 ? 'negativa' : ''}` }, pesos(d.valor))),
      el('p', {}, `${d.sede ?? ''} · ${fecha(d.fecha)} ${hora(d.fecha)} · registró ${d.registro}${d.entrego ? ` · entregó ${d.entrego}` : ''}`),
      el('p', {}, d.motivo),
      ...(d.lineas ?? []).map((l) => fila(l.tipo === 'base' ? 'Base' : l.producto ?? '', `${l.registrado} → ${l.real} (${pesos(l.pesos)})`)),
      galeria(d.fotos ?? [], 'Ver fotos'),
      d.estado === 'anulado' ? el('span', { clase: 'estado-chip anulado' }, 'anulado') : null);
    if (d.estado !== 'anulado') caja.append(anular(caja));
    const quien = d.entrego ?? d.recibio ?? '';
    cont.replaceChildren(titulo('Registro', volver), caja,
      d.decision ? aviso(textoDecision(d.decision), 'ok')
        : d.valor !== 0 && d.estado !== 'anulado' ? decisionDiferencia({ ajuste: d.id, faltante: -d.valor, responsable: quien, alListo: () => { avisarAlVolver('✓ Decisión guardada.'); volver(); } }) : el('span'),
      acciones);
    return;
  }

  // ── Movimiento ──
  const vigente = d.estado === 'vigente' || d.estado === 'aprobado' || d.estado === 'pendiente';
  const esFirma = d.tipo === 'pago_turno' || d.tipo === 'vale';
  const caja = tarjeta(
    el('div', { clase: 'mov-cab' }, el('strong', {}, NOMBRE[d.tipo] ?? d.tipo), el('span', { clase: 'num' }, `${d.tipo === 'entrada_base' ? '+' : ''}${pesos(d.valor)}`)),
    el('p', {}, `${d.sede ?? ''} · ${fecha(d.fecha)} ${hora(d.fecha)} · registró ${d.registro}`),
    el('p', {}, [d.categoria, d.origen, d.persona, d.cliente, d.concepto, d.sale_de_base ? 'Sale de la base' : '', d.va_a_base ? 'Va a la base' : '',
      (d.pagos ?? []).map((p) => `${p.bolsillo} ${pesos(p.valor)}`).join(' + ')].filter(Boolean).join(' · ')),
    ...(d.lineas ?? []).map((l) => el('p', { clase: 'ayuda' }, `${l.cantidad} × ${l.producto} = ${pesos(l.valor)}`)),
    galeria(d.fotos ?? [], esFirma ? 'Ver la firma' : 'Ver fotos'),
    ['pago_turno', 'vale', 'fiado'].includes(d.tipo) ? el('p', {}, d.recibo ? '✓ Recibo por WhatsApp enviado.' : 'No se envió el recibo por WhatsApp.') : null,
    d.estado !== 'vigente' ? el('span', { clase: `estado-chip ${d.estado}` }, d.estado) : null,
    d.reemplazado_por ? boton('Ver el registro corregido', () => ir('registro', { tabla: 'movimientos', id: d.reemplazado_por! }), 'enlace mini') : null,
    d.reemplaza ? boton('Ver el registro original', () => ir('registro', { tabla: 'movimientos', id: d.reemplaza! }), 'enlace mini') : null);
  const historial = (d.historial ?? []).length ? tarjeta(el('h2', {}, 'Historial'), ...(d.historial ?? []).map((h) =>
    el('p', {}, el('strong', {}, `${ACCION[h.accion] ?? h.accion}`), ` · ${h.quien} · ${fecha(h.fecha)} ${hora(h.fecha)}${h.motivo ? ` · ${h.motivo}` : ''}`))) : el('span');
  if (vigente) {
    const zona = el('div');
    if (CORREGIBLES.includes(d.tipo)) acciones.append(boton('Corregir', () => { zona.replaceChildren(formularioCorregir(d, alerta, volver)); zona.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, 'boton'));
    caja.append(anular(caja));
    cont.replaceChildren(titulo('Registro', volver), caja, acciones, zona, historial);
  } else {
    cont.replaceChildren(titulo('Registro', volver), caja, acciones, historial);
  }
}

function formularioCorregir(d: DetalleMov, alerta: string | null, volver: () => void): HTMLElement {
  const c = catalogo();
  const valor = campoMonto({ etiqueta: 'Valor correcto', valor: d.valor });
  const personas = c.personas.filter((p) => p.activa && p.perfil !== 'dueno').map((p) => ({ valor: p.id, texto: `${p.nombre} · ${nombreSede(p.sede_id ?? '')}` }));
  const persona = d.persona_id ? selector('Persona', personas, d.persona_id) : null;
  const cats = c.categoriasSalida.filter((x) => !x.rol_sistema && !x.archivada).map((x) => ({ valor: x.id, texto: x.nombre }));
  const categoria = d.tipo === 'gasto' ? selector('Categoría', cats, d.categoria_id ?? undefined) : null;
  // Varios bolsillos: hay que decir cuánto va a cada uno
  const varios = (d.pagos ?? []).length > 1;
  const montos = varios ? (d.pagos ?? []).map((p) => ({ p, campo: campoMonto({ etiqueta: p.bolsillo, valor: p.valor }) })) : [];
  const motivo = areaTexto('¿Por qué lo corriges? (queda en el historial)', 'Ej.: el recibo decía $14.000');
  const guardar = botonConAviso('Guardar corrección', async () => {
    if (!valor.valor()) throw new Error('VALOR_INVALIDO');
    if (!motivo.valor()) throw new Error('FALTA_MOTIVO');
    const p: Record<string, unknown> = { valor: valor.valor() };
    if (persona) p.persona = persona.valor();
    if (categoria) p.categoria = categoria.valor();
    if (varios) {
      p.pagos = montos.map((m) => ({ bolsillo: m.p.bolsillo_id, valor: m.campo.valor() ?? 0 }));
      const suma = montos.reduce((s, m) => s + (m.campo.valor() ?? 0), 0);
      if (suma !== valor.valor()) throw new Error(`Los bolsillos suman ${pesos(suma)} y el valor es ${pesos(valor.valor() ?? 0)}.`);
    }
    await consultar('corregir_movimiento', { p_id: uuid(), p_mov: d.id, p, p_motivo: motivo.valor() });
    if (alerta) await consultar('marcar_alertas_vistas', { p_ids: [alerta] });
    avisarAlVolver(`✓ Corregido: ${pesos(d.valor)} → ${pesos(valor.valor() ?? 0)}.${d.turno_abierto === false ? ' El turno ya estaba cerrado: el cierre guardado no cambia.' : ''}`);
    volver();
  });
  return tarjeta(el('h2', {}, 'Corregir'),
    el('p', { clase: 'ayuda' }, 'El registro original queda anulado con tu motivo y se crea uno nuevo con los datos correctos. Nada se borra.'),
    valor.raiz, persona?.raiz ?? null, categoria?.raiz ?? null,
    varios ? el('p', { clase: 'etiqueta' }, '¿Cuánto salió de cada bolsillo?') : null, ...montos.map((m) => m.campo.raiz),
    motivo.raiz, guardar.raiz);
}

export function textoDecision(x: { decision: string; motivo: string | null }): string {
  const que = { asumir: 'Faltante asumido por el dueño', cargar_nomina: 'Faltante cargado a la nómina', cargar_persona: 'Faltante cargado a la persona',
    queda_en_caja: 'Sobrante: queda en caja', ajustar: 'Sobrante: anotado como ajuste' }[x.decision] ?? x.decision;
  return `${que}.${x.motivo ? ` Motivo: ${x.motivo}` : ''}`;
}

/** ¿Qué hacemos con la diferencia? `faltante` > 0 si falta plata, < 0 si sobra. Motivo siempre obligatorio. */
export function decisionDiferencia(op: { cierre?: string; ajuste?: string; faltante: number; responsable: string; alListo: () => void }): HTMLElement {
  const c = catalogo();
  const falta = op.faltante > 0;
  const personas = c.personas.filter((p) => p.activa && p.perfil !== 'dueno');
  const resp = personas.find((p) => p.nombre === op.responsable);
  const persona = falta ? selector('¿A quién se le carga?', personas.map((p) => ({ valor: p.id, texto: p.nombre })), resp?.id) : null;
  const motivo = areaTexto('Motivo (obligatorio)', falta ? 'Ej.: no cuadró el Nequi' : 'Ej.: propina que no se registró');
  const caja = tarjeta(el('h2', {}, falta ? `¿Qué hacemos con el faltante de ${pesos(op.faltante)}?` : `¿Qué hacemos con el sobrante de ${pesos(-op.faltante)}?`),
    persona?.raiz ?? null, motivo.raiz);
  const decidir = async (decision: string) => {
    try {
      if (!motivo.valor()) throw new Error('FALTA_MOTIVO');
      await consultar('decidir_diferencia', { p_cierre: op.cierre ?? null, p_ajuste: op.ajuste ?? null, p_decision: decision, p_motivo: motivo.valor(),
        p_persona: decision === 'cargar_persona' ? persona?.valor() : null });
      op.alListo();
    } catch (e) { avisoUnico(caja, mensajeError(e), 'alerta'); }
  };
  caja.append(el('div', { clase: 'botones-par' }, ...(falta
    ? [boton('Cargarlo a la persona', () => decidir('cargar_persona')), boton('Lo asumo yo', () => decidir('asumir'), 'boton secundario')]
    : [boton('Queda en caja', () => decidir('queda_en_caja')), boton('Anotar como ajuste', () => decidir('ajustar'), 'boton secundario')])));
  return caja;
}
