// T017 · Borradores locales por formulario: si se cierra la app o se va la señal, lo escrito no se pierde.
// Viven solo en este celular y vencen a los 3 días. No guardan fotos (esas van en la cola de fotos).

export interface Almacen {
  getItem(clave: string): string | null;
  setItem(clave: string, valor: string): void;
  removeItem(clave: string): void;
}

const PREFIJO = 'cygnus:borrador:v1:';
export const VIGENCIA_MS = 3 * 24 * 60 * 60 * 1000;

interface Sobre<T> { guardado: number; datos: T }

export function crearBorradores(almacen: Almacen = localStorage, ahora: () => number = Date.now) {
  return {
    guardar<T>(formulario: string, datos: T): void {
      const sobre: Sobre<T> = { guardado: ahora(), datos };
      try {
        almacen.setItem(PREFIJO + formulario, JSON.stringify(sobre));
      } catch {
        // almacenamiento lleno o bloqueado: el formulario sigue funcionando sin borrador
      }
    },
    leer<T>(formulario: string): T | null {
      const crudo = almacen.getItem(PREFIJO + formulario);
      if (!crudo) return null;
      try {
        const sobre = JSON.parse(crudo) as Sobre<T>;
        if (typeof sobre.guardado !== 'number' || ahora() - sobre.guardado > VIGENCIA_MS) {
          almacen.removeItem(PREFIJO + formulario);
          return null;
        }
        return sobre.datos;
      } catch {
        almacen.removeItem(PREFIJO + formulario);
        return null;
      }
    },
    borrar(formulario: string): void {
      almacen.removeItem(PREFIJO + formulario);
    },
  };
}
