// Spec 004 H4 · Mi cuenta: vales, deudas con su origen, pagos de turno y un estimado (solo consulta).
import { botonesCambiarBar } from '../app/bares';
import { consultar } from '../app/envio';
import { boton, cargando, el, fecha, fila, pesos, tarjeta, titulo, vacio } from '../app/kit';
import { bloquear, salirDelTodo } from '../app/sesion';

interface Cuenta {
  nombre: string; periodo_desde: string; valor_turno: number;
  vales: { fecha: string; valor: number; concepto: string | null; estado: string }[];
  pagos_turno: { fecha: string; valor: number }[];
  incentivos: { fecha: string; valor: number; concepto: string | null }[];
  deudas: { fecha: string; origen: string; valor: number }[];
  total_deudas: number; vales_periodo: number;
}

const ORIGEN: Record<string, string> = {
  vale_aprobado: 'Vale aprobado', vale_rechazado: 'Vale rechazado', fiado_rechazado: 'Fiado rechazado',
  ajuste: 'Diferencia de apertura', cierre: 'Faltante de cierre',
};

export async function pantallaMiCuenta(cont: HTMLElement): Promise<void> {
  cont.replaceChildren(cargando());
  const c = await consultar<Cuenta>('cuenta_propia');
  const recibido = c.pagos_turno.reduce((s, p) => s + p.valor, 0);
  cont.replaceChildren(
    titulo('Mi cuenta'),
    el('p', {}, `${c.nombre} · quincena desde ${fecha(c.periodo_desde)}`),
    tarjeta(el('h2', {}, 'Resumen de la quincena'),
      fila('Turnos pagados', `${c.pagos_turno.length} · ${pesos(recibido)}`),
      fila('Vales (pendientes y aprobados)', pesos(c.vales_periodo)),
      fila('Deudas registradas', pesos(c.total_deudas)),
      el('p', { clase: 'ayuda' }, 'Es un estimado; el valor final lo confirma el dueño.')),
    tarjeta(el('h2', {}, 'Vales'), ...(c.vales.length ? c.vales.map((v) => el('div', { clase: 'fila' },
      el('span', {}, `${fecha(v.fecha)} ${v.concepto ?? ''}`, el('span', { clase: `estado-chip ${v.estado}` }, v.estado)), el('span', { clase: 'num' }, pesos(v.valor)))) : [vacio('Sin vales en esta quincena.')])),
    tarjeta(el('h2', {}, 'Deudas'), ...(c.deudas.length ? c.deudas.map((d) => fila(`${fecha(d.fecha)} · ${ORIGEN[d.origen] ?? d.origen}`, pesos(d.valor))) : [vacio('No tienes deudas.')])),
    tarjeta(el('h2', {}, 'Pagos de turno'), ...(c.pagos_turno.length ? c.pagos_turno.map((p) => fila(fecha(p.fecha), pesos(p.valor))) : [vacio('Sin pagos en esta quincena.')])),
    c.incentivos.length ? tarjeta(el('h2', {}, 'Incentivos'), ...c.incentivos.map((i) => fila(`${fecha(i.fecha)} ${i.concepto ?? ''}`, pesos(i.valor)))) : el('span'),
    ...botonesCambiarBar(),
    boton('Salir', () => bloquear('salida'), 'boton secundario'),
    boton('Salir y olvidar este celular', () => salirDelTodo(), 'enlace discreto'));
}
