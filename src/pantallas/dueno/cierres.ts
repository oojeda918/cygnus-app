// Spec 005 · Cierres del dueño: lista y reporte FULL (venta en pesos, plata esperada, diferencia exacta, fotos, ubicación).
import { catalogo } from '../../app/catalogo';
import { consultar } from '../../app/envio';
import { mensajeError } from '../../app/errores';
import { verFoto } from '../../app/fotos';
import {
 aviso, avisoUnico, boton, cargando, el, fecha, fila, hora, pedirMotivo, pesos, tarjeta, titulo, vacio } from '../../app/kit';
import { ir } from '../../app/rutas';

interface ItemCierre { cierre: string; sede: string; fecha: string; enviado_en: string; responsable: string; cerrado_por: string; por_otra_persona: boolean; venta: number; diferencia: number; semaforo: string; decision: string | null }

const textoDif = (d: number) => d === 0 ? 'Cuadró' : d > 0 ? `Sobran ${pesos(d)}` : `Faltan ${pesos(-d)}`;

export async function pantallaCierresDueno(cont: HTMLElement, params: URLSearchParams): Promise<void> {
  if (params.get('id')) return detalle(cont, params.get('id')!);
  cont.replaceChildren(cargando());
  const sede = params.get('sede') || null;
  const lista = await consultar<ItemCierre[]>('cierres_dueno', { p_desde: null, p_sede: sede });
  const sedes = catalogo().sedes;
  cont.replaceChildren(titulo('Cierres'),
    el('div', { clase: 'chips' },
      el('button', { clase: `chip ${!sede ? 'activo' : ''}`, atributos: { type: 'button' }, al: { click: () => ir('cierres') } }, 'Todas'),
      ...sedes.map((s) => el('button', { clase: `chip ${sede === s.id ? 'activo' : ''}`, atributos: { type: 'button' }, al: { click: () => ir('cierres', { sede: s.id }) } }, s.nombre))),
    ...(lista.length ? lista.map((c) => el('button', { clase: 'mov fila-boton', atributos: { type: 'button' }, al: { click: () => ir('cierres', { id: c.cierre }) } },
      el('div', { clase: 'mov-cab' }, el('strong', {}, `${c.sede} · ${fecha(c.fecha)}`), el('span', { clase: `semaforo ${c.semaforo}` }, textoDif(c.diferencia))),
      el('div', { clase: 'mov-det' }, el('span', {}, `${c.responsable}${c.por_otra_persona ? ` (cerró ${c.cerrado_por})` : ''} · venta ${pesos(c.venta)}`),
        c.diferencia < 0 && !c.decision ? el('span', { clase: 'estado-chip pendiente' }, 'decidir') : null)))
      : [vacio('Sin cierres en las últimas semanas.')]));
}

interface Reporte {
  cierre: string; sede: string; fecha: string; abierto_en: string; enviado_en: string; responsable: string; cerrado_por: string; por_otra_persona: boolean;
  evidencias: string[]; base_inicial: number; base_esperada: number; base_dejada: number; motivo_base: string | null;
  venta: number; salidas: number; fiados: number; diferencia: number; semaforo: string; decision: { decision: string; motivo: string | null } | null;
  dinero: { bolsillo: string; valor: number }[];
  lineas: { producto: string; sugerido: number; contado: number; venta: number; precio: number; valor: number; editado: boolean }[];
  movimientos: { id: string; tipo: string; valor: number; hora: string; categoria: string | null; persona: string | null; cliente: string | null; concepto: string | null; sale_de_base: boolean; va_a_base: boolean; fotos: string[]; lat: number | null; lon: number | null; estado: string; pagos: { bolsillo: string; valor: number }[] | null }[] | null;
  ajustes: { id: string; momento: string; motivo: string; fotos: string[]; entrego: string | null; hora: string; lineas: { tipo: string; producto: string | null; registrado: number; real: number; diferencia_pesos: number }[] }[] | null;
}

function fotosDiferidas(rutas: string[]): HTMLElement {
  const caja = el('div', { clase: 'miniaturas' });
  if (!rutas.length) return caja;
  caja.append(boton(`Ver ${rutas.length} foto${rutas.length > 1 ? 's' : ''}`, async () => {
    caja.replaceChildren(cargando());
    const nodos = await Promise.all(rutas.map((r) => verFoto(r)));
    caja.replaceChildren(...nodos);
  }, 'enlace mini'));
  return caja;
}

async function detalle(cont: HTMLElement, id: string): Promise<void> {
  cont.replaceChildren(cargando());
  const r = await consultar<Reporte>('reporte_cierre', { p_cierre: id });
  const dinero = r.dinero.reduce((s, d) => s + d.valor, 0);
  const decisiones = el('div');
  if (r.diferencia < 0 && !r.decision) {
    decisiones.append(tarjeta(el('h2', {}, `¿Qué hacemos con el faltante de ${pesos(-r.diferencia)}?`),
      el('div', { clase: 'botones-par' },
        boton(`Cargar a ${r.responsable.split(' ')[0]}`, async () => {
          try { await consultar('decidir_diferencia', { p_cierre: r.cierre, p_ajuste: null, p_decision: 'cargar_nomina', p_motivo: null }); ir('cierres', { id }); }
          catch (e) { avisoUnico(decisiones, mensajeError(e), 'alerta', true); }
        }),
        boton('Lo asumo yo', async () => {
          await consultar('decidir_diferencia', { p_cierre: r.cierre, p_ajuste: null, p_decision: 'asumir', p_motivo: null });
          ir('cierres', { id });
        }, 'boton secundario'))));
  }
  cont.replaceChildren(
    titulo(`${r.sede} · ${fecha(r.fecha)}`, () => ir('cierres')),
    el('div', { clase: `resultado ${r.semaforo}` }, el('strong', {}, textoDif(r.diferencia)), el('span', {}, `Responsable: ${r.responsable}`)),
    r.por_otra_persona ? tarjeta(aviso(`Cerrado por ${r.cerrado_por} (otra persona).`, 'alerta'), fotosDiferidas(r.evidencias)) : el('span'),
    r.decision ? aviso(r.decision.decision === 'cargar_nomina' ? 'Faltante cargado a la nómina.' : 'Faltante asumido por el dueño.', 'ok') : decisiones,
    tarjeta(el('h2', {}, 'Cuadre'),
      ...r.dinero.map((d) => fila(d.bolsillo, pesos(d.valor))),
      fila('Plata declarada', pesos(dinero), 'fila total'),
      fila('+ Salidas pagadas con plata del turno', pesos(r.salidas)),
      fila('+ Fiados', pesos(r.fiados)),
      fila('+ Base que dejó', pesos(r.base_dejada)),
      fila('= Lo que hay', pesos(dinero + r.salidas + r.fiados + r.base_dejada), 'fila total'),
      el('hr'),
      fila('Venta por inventario', pesos(r.venta)),
      fila('+ Base esperada', pesos(r.base_esperada)),
      fila('= Lo que debía haber', pesos(r.venta + r.base_esperada), 'fila total'),
      el('hr'),
      fila('Diferencia', pesos(r.diferencia), 'fila total'),
      r.motivo_base ? el('p', { clase: 'ayuda' }, `Base distinta: ${r.motivo_base}`) : null,
      el('p', { clase: 'ayuda' }, `Abrió ${hora(r.abierto_en)} con base ${pesos(r.base_inicial)} · envió ${hora(r.enviado_en)}`)),
    tarjeta(el('h2', {}, 'Venta por producto'),
      ...(r.lineas.filter((l) => l.venta !== 0).map((l) => el('div', { clase: 'fila' },
        el('span', {}, l.producto, el('small', {}, `${l.sugerido} → ${l.contado} · ${l.venta} × ${pesos(l.precio)}`)),
        el('span', { clase: `num ${l.venta < 0 ? 'negativa' : ''}` }, pesos(l.valor))))),
      r.lineas.every((l) => l.venta === 0) ? vacio('Sin ventas.') : null),
    tarjeta(el('h2', {}, 'Movimientos del turno'), ...((r.movimientos ?? []).map((m) => {
      const caja = el('div', { clase: 'mov' },
        el('div', { clase: 'mov-cab' }, el('strong', {}, `${m.categoria ?? m.tipo}${m.persona ? ` · ${m.persona}` : ''}${m.cliente ? ` · ${m.cliente}` : ''}`),
          el('span', { clase: 'num' }, pesos(m.valor))),
        el('div', { clase: 'mov-det' }, el('span', {}, [hora(m.hora), m.concepto, (m.pagos ?? []).map((p) => `${p.bolsillo} ${pesos(p.valor)}`).join(' + '),
          m.sale_de_base ? 'sale de la base' : '', m.va_a_base ? 'va a la base' : ''].filter(Boolean).join(' · ')),
          m.estado !== 'vigente' ? el('span', { clase: `estado-chip ${m.estado}` }, m.estado) : null),
        m.lat && m.lon ? el('a', { clase: 'enlace mini', atributos: { href: `https://maps.google.com/?q=${m.lat},${m.lon}`, target: '_blank', rel: 'noopener' } }, 'Ver ubicación') : null,
        fotosDiferidas(m.fotos ?? []));
      if (m.estado !== 'anulado') caja.append(boton('Anular', async () => {
        const motivo = await pedirMotivo(caja, 'Motivo de la anulación');
        if (!motivo) return;
        await consultar('decidir', { p_tabla: 'movimientos', p_registro: m.id, p_accion: 'anular', p_motivo: motivo });
        ir('cierres', { id });
      }, 'enlace mini'));
      return caja;
    })), (r.movimientos ?? []).length ? null : vacio('Sin movimientos.')),
    (r.ajustes ?? []).length ? tarjeta(el('h2', {}, 'Ajustes'), ...(r.ajustes ?? []).map((a) => el('div', { clase: 'mov' },
      el('strong', {}, `${a.momento === 'apertura' ? 'Al abrir' : 'Durante el turno'}${a.entrego ? ` · entregó ${a.entrego}` : ''}`),
      el('p', {}, a.motivo),
      ...a.lineas.map((l) => el('p', { clase: 'ayuda' }, `${l.tipo === 'base' ? 'Base' : l.producto}: ${l.registrado} → ${l.real} (${pesos(l.diferencia_pesos)})`)),
      fotosDiferidas(a.fotos ?? [])))) : el('span'),
  );
}
