// Indicador "guardando / guardado / sin señal" (constitución: nunca perder un dato).
import { el } from './dom';

export type EstadoGuardado = 'guardando' | 'guardado' | 'sin_senal';

export function textoEstado(estado: EstadoGuardado, pendientes = 0): string {
  if (estado === 'guardando') return 'Guardando…';
  if (estado === 'sin_senal') {
    return pendientes > 0
      ? `Sin señal · ${pendientes} ${pendientes === 1 ? 'registro espera' : 'registros esperan'} para enviarse`
      : 'Sin señal · se enviará al volver';
  }
  return 'Todo guardado';
}

export function indicadorEstado() {
  const texto = el('span');
  const raiz = el('div', { clase: 'estado', atributos: { role: 'status' } }, el('span', { clase: 'punto', atributos: { 'aria-hidden': 'true' } }), texto);
  const fijar = (estado: EstadoGuardado, pendientes = 0) => {
    raiz.dataset.estado = estado;
    texto.textContent = textoEstado(estado, pendientes);
  };
  fijar('guardado');
  return { raiz, fijar };
}
