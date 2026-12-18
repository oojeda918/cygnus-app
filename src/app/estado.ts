// Indicador global "guardando / guardado / sin señal" que se ve en la cabecera
import { indicadorEstado, type EstadoGuardado } from '../ui/estado';

const indicador = indicadorEstado();
export const raizEstado = indicador.raiz;
let pendientes = 0;
export function fijarEstado(e: EstadoGuardado, n = pendientes): void {
  pendientes = n;
  indicador.fijar(e, n);
}
