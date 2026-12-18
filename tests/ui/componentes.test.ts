import { describe, expect, it } from 'vitest';
import { textoEstado } from '../../src/ui/estado';
import { leerMonto, mostrarMonto, MONTO_MAXIMO } from '../../src/ui/monto';
import { leerCantidad, totalPlanilla } from '../../src/ui/planilla';

describe('campo de monto', () => {
  it('lee solo dígitos, sin importar puntos, signos o espacios', () => {
    expect(leerMonto('4000')).toBe(4000);
    expect(leerMonto('$4.000')).toBe(4000);
    expect(leerMonto(' 162.900 ')).toBe(162900);
    expect(leerMonto('0004')).toBe(4);
    expect(leerMonto('0')).toBe(0);
  });
  it('vacío es null y no pasa del máximo', () => {
    expect(leerMonto('')).toBeNull();
    expect(leerMonto('$')).toBeNull();
    expect(leerMonto('99999999999')).toBe(MONTO_MAXIMO);
  });
  it('se muestra con formato colombiano', () => {
    expect(mostrarMonto(371000)).toBe('$371.000');
    expect(mostrarMonto(null)).toBe('');
  });
});

describe('planilla', () => {
  const filas = [{ id: 'a', nombre: 'Poker', precio: 4000 }, { id: 'b', nombre: 'Media', precio: 45000 }];
  it('total = Σ cantidad × precio; vacías cuentan 0', () => {
    expect(totalPlanilla(filas, new Map([['a', 5], ['b', null]]))).toBe(20000);
    expect(totalPlanilla(filas, new Map([['a', 5], ['b', 2]]))).toBe(110000);
  });
  it('las cantidades son enteros ≥ 0', () => {
    expect(leerCantidad('12')).toBe(12);
    expect(leerCantidad('-3')).toBe(3);
    expect(leerCantidad('1.5')).toBe(15);
    expect(leerCantidad('')).toBeNull();
  });
});

describe('indicador de guardado', () => {
  it('dice claramente qué pasa', () => {
    expect(textoEstado('guardado')).toBe('Todo guardado');
    expect(textoEstado('guardando')).toBe('Guardando…');
    expect(textoEstado('sin_senal')).toBe('Sin señal · se enviará al volver');
    expect(textoEstado('sin_senal', 1)).toBe('Sin señal · 1 registro espera para enviarse');
    expect(textoEstado('sin_senal', 3)).toBe('Sin señal · 3 registros esperan para enviarse');
  });
});
