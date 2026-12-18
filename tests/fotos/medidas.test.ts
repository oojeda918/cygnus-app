import { describe, expect, it } from 'vitest';
import { ladosAIntentar, medidas } from '../../src/fotos/comprimir';

describe('medidas de la foto', () => {
  it('reduce el lado mayor a 1600 conservando la proporción', () => {
    expect(medidas(4032, 3024, 1600)).toEqual({ ancho: 1600, alto: 1200 });
    expect(medidas(3024, 4032, 1600)).toEqual({ ancho: 1200, alto: 1600 });
  });
  it('nunca agranda una foto pequeña', () => {
    expect(medidas(800, 600, 1600)).toEqual({ ancho: 800, alto: 600 });
  });
  it('intenta 1600, 1440 y 1280; una foto pequeña se deja de su tamaño', () => {
    expect(ladosAIntentar(4032)).toEqual([1600, 1440, 1280]);
    expect(ladosAIntentar(1500)).toEqual([1440, 1280]);
    expect(ladosAIntentar(1000)).toEqual([1000]);
  });
});
