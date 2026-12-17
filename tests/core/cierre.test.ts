import { describe, expect, it } from 'vitest';
import {
  baseEsperada, diferencia, resultadoAdministradora, semaforo, sugerido, ventaLinea, ventaInventario,
} from '../../src/core/cierre';

// T006 · Casos de las specs 001–003 (data-model v2, "Cálculos")
describe('inventario', () => {
  it('sugerido = existencia inicial + compras ± ajustes durante el turno', () => {
    expect(sugerido({ existenciaInicial: 62, comprasUnidades: 24, ajustesDurante: 0 })).toBe(86);
    expect(sugerido({ existenciaInicial: 62, comprasUnidades: 0, ajustesDurante: -2 })).toBe(60);
  });
  it('venta = sugerido − contado y valor = venta × precio del turno', () => {
    expect(ventaLinea({ sugerido: 153, contado: 83, precio: 4000 })).toEqual({ venta: 70, valor: 280000 });
    expect(ventaLinea({ sugerido: 29, contado: 29, precio: 10000 })).toEqual({ venta: 0, valor: 0 });
  });
  it('una venta negativa se conserva (la pantalla pide confirmarla, spec 003 FR-005)', () => {
    expect(ventaLinea({ sugerido: 10, contado: 12, precio: 4000 })).toEqual({ venta: -2, valor: -8000 });
  });
  it('venta de inventario suma los valores de las líneas', () => {
    expect(ventaInventario([{ valor: 280000 }, { valor: 80000 }, { valor: 0 }])).toBe(360000);
  });
});

describe('base esperada', () => {
  it('base inicial + entradas a la base − salidas de la base', () => {
    expect(baseEsperada({ baseInicial: 200000, entradasBase: 0, salidasBase: 0 })).toBe(200000);
    expect(baseEsperada({ baseInicial: 200000, entradasBase: 50000, salidasBase: 0 })).toBe(250000);
    expect(baseEsperada({ baseInicial: 200000, entradasBase: 0, salidasBase: 50000 })).toBe(150000);
  });
});

describe('cuadre del cierre', () => {
  // Caso real 16/12 (Terreros): (162.900 + 371.000 + 87.000 + 0 + 200.000) − (620.900 + 200.000) = 0
  const caso1612 = {
    dineroPorBolsillo: [162900, 371000, 0, 0, 0], // efectivo, nequi, daviplata, qr, bold
    salidasTurno: 87000,
    fiados: 0,
    baseDejada: 200000,
    ventaInventario: 620900,
    baseEsperada: 200000,
  };

  it('caso 16/12 da diferencia 0 y semáforo verde', () => {
    const d = diferencia(caso1612);
    expect(d).toBe(0);
    expect(semaforo(d, 10000)).toBe('verde');
  });

  it('el cuadre no depende de cuántos bolsillos haya (nada quemado)', () => {
    expect(diferencia({ ...caso1612, dineroPorBolsillo: [533900] })).toBe(0);
  });

  it('faltante de $5.000 → amarillo; de $15.000 → rojo (umbral del negocio)', () => {
    expect(diferencia({ ...caso1612, dineroPorBolsillo: [157900, 371000] })).toBe(-5000);
    expect(semaforo(-5000, 10000)).toBe('amarillo');
    expect(semaforo(-15000, 10000)).toBe('rojo');
    expect(semaforo(-15000, 20000)).toBe('amarillo');
  });

  it('el semáforo usa el valor absoluto también para sobrantes (lo ve solo el dueño)', () => {
    expect(semaforo(3000, 10000)).toBe('amarillo');
    expect(semaforo(30000, 10000)).toBe('rojo');
  });

  it('rechaza pesos con decimales', () => {
    expect(() => diferencia({ ...caso1612, salidasTurno: 87000.5 })).toThrow();
  });
});

describe('lo que ve la administradora al enviar (spec 003 FR-011a, revisión C1)', () => {
  it('cuadró o sobró → solo "La caja cuadró", sin monto ni color', () => {
    expect(resultadoAdministradora(0, 10000)).toEqual({ estado: 'cuadro' });
    expect(resultadoAdministradora(3000, 10000)).toEqual({ estado: 'cuadro' });
    expect(resultadoAdministradora(50000, 10000)).toEqual({ estado: 'cuadro' });
  });
  it('faltó → "Falta $X" con su color', () => {
    expect(resultadoAdministradora(-5000, 10000)).toEqual({ estado: 'falta', falta: 5000, semaforo: 'amarillo' });
    expect(resultadoAdministradora(-15000, 10000)).toEqual({ estado: 'falta', falta: 15000, semaforo: 'rojo' });
  });
});
