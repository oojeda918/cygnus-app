// Cálculos del cierre (data-model v2, "Cálculos"). Fuente única: el servidor repite lo mismo en SQL
// y estas pruebas (tests/core/cierre.test.ts) son la referencia. Dinero siempre en pesos enteros.

export type Semaforo = 'verde' | 'amarillo' | 'rojo';

const entero = (n: number, nombre: string): number => {
  if (!Number.isInteger(n)) throw new Error(`${nombre} debe ser un número entero`);
  return n;
};
const suma = (valores: readonly number[], nombre: string): number =>
  valores.reduce((acc, v) => acc + entero(v, nombre), 0);

/** sugerido = existencia inicial + unidades compradas en el turno ± ajustes durante el turno */
export const sugerido = (p: { existenciaInicial: number; comprasUnidades: number; ajustesDurante: number }): number =>
  entero(p.existenciaInicial, 'existencia') + entero(p.comprasUnidades, 'compras') + entero(p.ajustesDurante, 'ajustes');

/** venta = sugerido − contado; valor = venta × precio del turno (puede ser negativa: se confirma en pantalla) */
export const ventaLinea = (p: { sugerido: number; contado: number; precio: number }): { venta: number; valor: number } => {
  const venta = entero(p.sugerido, 'sugerido') - entero(p.contado, 'contado');
  return { venta, valor: venta * entero(p.precio, 'precio') };
};

export const ventaInventario = (lineas: readonly { valor: number }[]): number =>
  suma(lineas.map((l) => l.valor), 'valor de línea');

/** base esperada = base inicial + entradas que van a la base − salidas que salen de la base */
export const baseEsperada = (p: { baseInicial: number; entradasBase: number; salidasBase: number }): number =>
  entero(p.baseInicial, 'base inicial') + entero(p.entradasBase, 'entradas') - entero(p.salidasBase, 'salidas');

/**
 * diferencia = (Σ dinero por bolsillo + salidas del turno + fiados + base dejada) − (venta de inventario + base esperada)
 * Negativa = falta plata; positiva = sobra.
 */
export const diferencia = (p: {
  dineroPorBolsillo: readonly number[];
  salidasTurno: number;
  fiados: number;
  baseDejada: number;
  ventaInventario: number;
  baseEsperada: number;
}): number =>
  suma(p.dineroPorBolsillo, 'dinero') +
  entero(p.salidasTurno, 'salidas') +
  entero(p.fiados, 'fiados') +
  entero(p.baseDejada, 'base dejada') -
  (entero(p.ventaInventario, 'venta') + entero(p.baseEsperada, 'base esperada'));

/** verde si 0 · amarillo si |d| ≤ umbral · rojo si mayor (umbral = parámetro del negocio) */
export const semaforo = (d: number, umbral: number): Semaforo => {
  const abs = Math.abs(entero(d, 'diferencia'));
  if (abs === 0) return 'verde';
  return abs <= entero(umbral, 'umbral') ? 'amarillo' : 'rojo';
};

export type ResultadoAdministradora =
  | { estado: 'cuadro' }
  | { estado: 'falta'; falta: number; semaforo: Exclude<Semaforo, 'verde'> };

/** Lo único que ve la administradora al enviar: nunca el sobrante ni su color (spec 003 FR-011a, revisión C1). */
export const resultadoAdministradora = (d: number, umbral: number): ResultadoAdministradora => {
  if (d >= 0) return { estado: 'cuadro' };
  const color = semaforo(d, umbral);
  return { estado: 'falta', falta: -d, semaforo: color === 'rojo' ? 'rojo' : 'amarillo' };
};
