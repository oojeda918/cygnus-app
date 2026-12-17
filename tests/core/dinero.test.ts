import { describe, expect, it } from 'vitest';
import { formatoPesos } from '../../src/core/dinero';

describe('formatoPesos', () => {
  it('usa punto de miles como en la planilla', () => {
    expect(formatoPesos(4000)).toBe('$4.000');
    expect(formatoPesos(620900)).toBe('$620.900');
    expect(formatoPesos(0)).toBe('$0');
    expect(formatoPesos(-5000)).toBe('-$5.000');
  });
  it('rechaza decimales', () => {
    expect(() => formatoPesos(10.5)).toThrow();
  });
});
