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

interface FotoGuardada extends Omit<FotoPendiente, 'blob'> { bytes: ArrayBuffer }

/** Almacén en IndexedDB (sobrevive a cerrar la app).
 * Se guardan los bytes (ArrayBuffer) y no el Blob: Safari en iPhone falla al guardar Blobs
 * ("Error preparing Blob/File data to be stored in object store"). */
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
        const tx = db.transaction('pendientes', modo);
        const pedido = fn(tx.objectStore('pendientes'));
        pedido.onsuccess = () => ok(pedido.result);
        pedido.onerror = () => mal(pedido.error);
        tx.onabort = () => mal(tx.error);
      });
    } finally {
      db.close();
    }
  };
  const aFoto = (g: FotoGuardada & { blob?: Blob }): FotoPendiente => {
    const { bytes, blob, ...resto } = g;
    return { ...resto, blob: blob ?? new Blob([bytes], { type: g.tipo }) };
  };
  return {
    todas: async () => (await operar<(FotoGuardada & { blob?: Blob })[]>('readonly', (s) => s.getAll())).map(aFoto),
    poner: async (f) => {
      const { blob, ...resto } = f;
      const guardada: FotoGuardada = { ...resto, bytes: await blob.arrayBuffer() };
      await operar('readwrite', (s) => s.put(guardada));
    },
    quitar: async (ruta) => { await operar('readwrite', (s) => s.delete(ruta)); },
  };
}

/** Si el celular no deja guardar (modo privado, sin espacio, fallo del navegador), las fotos quedan
 * en memoria mientras la app esté abierta, y se suben enseguida. Nunca se pierde la foto por esto. */
export function almacenConRespaldo(principal: AlmacenCola): AlmacenCola {
  const memoria = new Map<string, FotoPendiente>();
  return {
    todas: async () => {
      const guardadas = await principal.todas().catch(() => [] as FotoPendiente[]);
      return [...guardadas.filter((f) => !memoria.has(f.ruta)), ...memoria.values()];
    },
    poner: async (f) => {
      try {
        await principal.poner(f);
        memoria.delete(f.ruta);
      } catch {
        memoria.set(f.ruta, f);
      }
    },
    quitar: async (ruta) => {
      memoria.delete(ruta);
      await principal.quitar(ruta).catch(() => undefined);
    },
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
