import { describe, expect, it } from 'vitest';
import { crearBorradores, VIGENCIA_MS, type Almacen } from '../../src/datos/borradores';
import { crearCola, espera, rutaFoto, type AlmacenCola, type FotoPendiente } from '../../src/datos/cola-fotos';

function memoria(): Almacen & { mapa: Map<string, string> } {
  const mapa = new Map<string, string>();
  return { mapa, getItem: (k) => mapa.get(k) ?? null, setItem: (k, v) => void mapa.set(k, v), removeItem: (k) => void mapa.delete(k) };
}

describe('borradores', () => {
  it('guarda y recupera lo escrito en un formulario', () => {
    const b = crearBorradores(memoria());
    b.guardar('gasto', { valor: 4000, concepto: 'Hielo' });
    expect(b.leer('gasto')).toEqual({ valor: 4000, concepto: 'Hielo' });
    b.borrar('gasto');
    expect(b.leer('gasto')).toBeNull();
  });
  it('vence a los 3 días y descarta lo dañado', () => {
    let t = 1_000;
    const alm = memoria();
    const b = crearBorradores(alm, () => t);
    b.guardar('cierre', { x: 1 });
    t += VIGENCIA_MS + 1;
    expect(b.leer('cierre')).toBeNull();
    alm.setItem('cygnus:borrador:v1:roto', '{no es json');
    expect(b.leer('roto')).toBeNull();
    expect(alm.mapa.size).toBe(0);
  });
});

describe('cola de fotos', () => {
  const N = '11111111-1111-4111-8111-111111111111';
  const S = '22222222-2222-4222-8222-222222222222';
  const F = '33333333-3333-4333-8333-333333333333';

  it('arma la ruta que acepta la política de Storage', () => {
    const ruta = rutaFoto(N, S, new Date(2026, 11, 16), F, 'image/webp');
    expect(ruta).toBe(`${N}/${S}/2026-12/${F}.webp`);
    expect(ruta).toMatch(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9]{4}-[0-9]{2}\/[0-9a-f-]{36}\.(webp|jpg)$/);
    expect(rutaFoto(N, S, new Date(2026, 0, 2), F, 'image/jpeg')).toMatch(/2026-01\/.*\.jpg$/);
  });

  it('espera cada vez más entre intentos, hasta 10 minutos', () => {
    expect(espera(0)).toBe(5_000);
    expect(espera(1)).toBe(10_000);
    expect(espera(20)).toBe(600_000);
  });

  function almacen(): AlmacenCola & { mapa: Map<string, FotoPendiente> } {
    const mapa = new Map<string, FotoPendiente>();
    return {
      mapa,
      todas: async () => [...mapa.values()],
      poner: async (f) => void mapa.set(f.ruta, f),
      quitar: async (r) => void mapa.delete(r),
    };
  }

  it('sin señal la foto queda guardada y se reintenta después; con señal se sube y sale de la cola', async () => {
    let t = 0;
    let senal = false;
    const subidas: string[] = [];
    const alm = almacen();
    const cola = crearCola(alm, async (f) => {
      if (!senal) throw new Error('sin señal');
      subidas.push(f.ruta);
      return 'subida';
    }, () => t);
    await cola.encolar('a.webp', new Blob(['x']), 'image/webp');
    expect(await cola.procesar()).toBe(1);
    expect(alm.mapa.get('a.webp')?.intentos).toBe(1);
    senal = true;
    expect(await cola.procesar()).toBe(1);        // aún no toca reintentar
    t += espera(1);
    expect(await cola.procesar()).toBe(0);
    expect(subidas).toEqual(['a.webp']);
  });

  it('si la foto ya estaba subida cuenta como subida (no duplica)', async () => {
    const alm = almacen();
    const cola = crearCola(alm, async () => 'ya_existia');
    await cola.encolar('b.webp', new Blob(['x']), 'image/webp');
    expect(await cola.procesar()).toBe(0);
  });
});

describe('almacenConRespaldo (Safari no deja guardar la foto)', () => {
  it('si el celular falla al guardar, la foto queda en memoria y se sube igual', async () => {
    const { almacenConRespaldo } = await import('../../src/datos/cola-fotos');
    const roto: AlmacenCola = {
      todas: async () => { throw new Error('Error preparing Blob/File data to be stored in object store'); },
      poner: async () => { throw new Error('Error preparing Blob/File data to be stored in object store'); },
      quitar: async () => { throw new Error('roto'); },
    };
    const subidas: string[] = [];
    const cola = crearCola(almacenConRespaldo(roto), async (f) => { subidas.push(f.ruta); return 'subida'; });
    await cola.encolar('n/s/2026-12/a.webp', new Blob(['x'], { type: 'image/webp' }), 'image/webp');
    expect(await cola.pendientes()).toBe(1);
    expect(await cola.procesar()).toBe(0);
    expect(subidas).toEqual(['n/s/2026-12/a.webp']);
  });
});

describe('mensajeError', () => {
  it('muestra tal cual los mensajes escritos para la persona y traduce los códigos', async () => {
    const { mensajeError } = await import('../../src/app/errores');
    expect(mensajeError(new Error('Responde si llegó la factura electrónica.'))).toBe('Responde si llegó la factura electrónica.');
    expect(mensajeError(new Error('FALTA_PROVEEDOR'))).toBe('Elige el proveedor.');
    expect(mensajeError(new Error('column reference "x" is ambiguous'))).toBe('Algo salió mal. Intenta otra vez.');
    expect(mensajeError(new Error('Invalid login credentials'))).not.toBe('Invalid login credentials');
  });
});

describe('recibos por WhatsApp (ronda 19)', () => {
  it('llena los espacios y deja los desconocidos', async () => {
    const { llenar } = await import('../../src/app/recibos');
    expect(llenar('Hola {nombre}, {valor} {otro}', { nombre: 'Paola', valor: '$60.000' })).toBe('Hola Paola, $60.000 {otro}');
  });
});
