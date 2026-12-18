// Rondas 18-19 · Textos de los recibos por WhatsApp. El dueño los edita en Ajustes; aquí solo el texto original de respaldo.
import { parametro } from './catalogo';

export type TipoRecibo = 'pago_turno' | 'vale' | 'fiado' | 'cobro_fiado';

export const ESPACIOS: [string, string][] = [
  ['{nombre}', 'primer nombre de quien recibe'],
  ['{valor}', 'valor pagado'],
  ['{fecha}', 'día del pago'],
  ['{sede}', 'sede'],
  ['{medio}', 'Efectivo, Nequi…'],
  ['{dueno}', '"al dueño" o "a Oscar"'],
  ['{detalle}', 'lo que llevó (solo fiado)'],
];

export const MENSAJES: Record<TipoRecibo, { clave: string; titulo: string; original: string }> = {
  pago_turno: {
    clave: 'mensaje_recibo_turno', titulo: 'Recibo de pago de turno',
    original: 'Hola {nombre}, te pagamos {valor} por tu turno del {fecha} en {sede} ({medio}). Si algo no está bien, avísale {dueno}. Gracias.',
  },
  vale: {
    clave: 'mensaje_recibo_vale', titulo: 'Recibo de vale (adelanto)',
    original: 'Hola {nombre}, te dimos un adelanto (vale) de {valor} el {fecha} en {sede} ({medio}). Se descuenta de tu pago. Si algo no está bien, avísale {dueno}.',
  },
  fiado: {
    clave: 'mensaje_recibo_fiado', titulo: 'Recibo de fiado (al cliente)',
    original: 'Hola {nombre}, quedó registrado tu fiado de {valor} del {fecha} en {sede}: {detalle}. Si algo no está bien, avísale {dueno}.',
  },
  cobro_fiado: {
    clave: 'mensaje_cobro_fiado', titulo: 'Recordar un fiado pendiente (cobro)',
    original: 'Hola {nombre}, te recordamos que tienes un fiado pendiente de {valor} en {sede}. Cuando puedas, pásate a pagarlo. Gracias.',
  },
};

/** Reemplaza los espacios {..} por los datos; los que no conoce los deja tal cual. */
export function llenar(texto: string, datos: Record<string, string>): string {
  return texto.replace(/\{(\w+)\}/g, (todo, k: string) => datos[k] ?? todo);
}

export function textoRecibo(tipo: TipoRecibo, datos: Record<string, string>): string {
  const guardado = parametro<string>(MENSAJES[tipo].clave, '');
  return llenar(guardado.trim() ? guardado : MENSAJES[tipo].original, datos);
}
