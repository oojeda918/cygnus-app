// T017 · Cola de reintento de fotos. La foto se guarda en el celular y se sube cuando hay señal;
// el registro (movimiento, compra…) lleva la ruta desde el principio, así nada espera a la foto.
// Subir dos veces la misma ruta no duplica: si ya existe, cuenta como subida (idempotente).

export interface FotoPendiente {
  ruta: string;
  blob: Blob;
  tipo: 'image/webp' | 'image/jpeg';
  intentos: number;
  proximoIntento: number; // ms epoch
}

export interface AlmacenCola {
  todas(): Promise<FotoPendiente[]>;
  poner(f: FotoPendiente): Promise<void>;
  quitar(ruta: string): Promise<void>;
}

export type Subir = (f: FotoPendiente) => Promise<'subida' | 'ya_existia'>;

/** Ruta en el bucket: {negocio}/{sede}/{aaaa-mm}/{id}.webp|jpg (la valida la política de Storage). */
export function rutaFoto(negocio: string, sede: string, fecha: Date, id: string, tipo: FotoPendiente['tipo']): string {
  const mes = `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}`;
  return `${negocio}/${sede}/${mes}/${id}.${tipo === 'image/webp' ? 'webp' : 'jpg'}`;
}

/** Espera antes del siguiente intento: 5 s, 10 s, 20 s… hasta 10 minutos. */
export function espera(intentos: number): number {
  return Math.min(5_000 * 2 ** intentos, 10 * 60_000);
}

export function crearCola(almacen: AlmacenCola, subir: Subir, ahora: () => number = Date.now) {
  let trabajando = false;
  return {
    async encolar(ruta: string, blob: Blob, tipo: FotoPendiente['tipo']): Promise<void> {
      await almacen.poner({ ruta, blob, tipo, intentos: 0, proximoIntento: 0 });
    },
    async pendientes(): Promise<number> {
      return (await almacen.todas()).length;
    },
    /** Intenta subir las que tocan. Devuelve cuántas quedan pendientes. */
    async procesar(): Promise<number> {
      if (trabajando) return (await almacen.todas()).length;
      trabajando = true;
      try {
        for (const f of await almacen.todas()) {
          if (f.proximoIntento > ahora()) continue;
          try {
            await subir(f);
            await almacen.quitar(f.ruta);
          } catch {
            const intentos = f.intentos + 1;
            await almacen.poner({ ...f, intentos, proximoIntento: ahora() + espera(intentos) });
          }
        }
        return (await almacen.todas()).length;
      } finally {
        trabajando = false;
      }
    },
  };
}

/** Almacén en IndexedDB (sobrevive a cerrar la app). */
export function almacenIndexedDb(nombre = 'cygnus-fotos'): AlmacenCola {
  const abrir = () => new Promise<IDBDatabase>((ok, mal) => {
    const pedido = indexedDB.open(nombre, 1);
    pedido.onupgradeneeded = () => pedido.result.createObjectStore('pendientes', { keyPath: 'ruta' });
    pedido.onsuccess = () => ok(pedido.result);
    pedido.onerror = () => mal(pedido.error);
  });
  const operar = async <T>(modo: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => {
    const db = await abrir();
    try {
      return await new Promise<T>((ok, mal) => {
        const pedido = fn(db.transaction('pendientes', modo).objectStore('pendientes'));
        pedido.onsuccess = () => ok(pedido.result);
        pedido.onerror = () => mal(pedido.error);
      });
    } finally {
      db.close();
    }
  };
  return {
    todas: () => operar<FotoPendiente[]>('readonly', (s) => s.getAll() as IDBRequest<FotoPendiente[]>),
    poner: async (f) => { await operar('readwrite', (s) => s.put(f)); },
    quitar: async (ruta) => { await operar('readwrite', (s) => s.delete(ruta)); },
  };
}

/** Subida real a Storage. "Ya existe" cuenta como subida. */
export function subirASupabase(storage: { from(b: string): { upload(r: string, b: Blob, o: object): Promise<{ error: { message: string; statusCode?: string } | null }> } }): Subir {
  return async (f) => {
    const { error } = await storage.from('fotos').upload(f.ruta, f.blob, { contentType: f.tipo, upsert: false, cacheControl: '31536000' });
    if (!error) return 'subida';
    if (error.statusCode === '409' || /exists|duplicate/i.test(error.message)) return 'ya_existia';
    throw new Error(error.message);
  };
}
