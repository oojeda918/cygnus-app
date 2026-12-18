// Envíos al servidor que no se pierden (002 FR-013): si no hay señal quedan en el celular y se reintentan.
// Todas las funciones del servidor son idempotentes por id, así que reintentar nunca duplica.
import { conexion } from '../datos/cliente';
import { almacenConRespaldo, almacenIndexedDb, crearCola, subirASupabase } from '../datos/cola-fotos';
import { esErrorDeRed } from './errores';
import { fijarEstado } from './estado';
import { actual } from './sesion';

interface Pendiente { id: string; persona: string; rpc: string; args: Record<string, unknown>; descripcion: string; creado: number }
const CLAVE = 'cygnus:pendientes:v1';
const CLAVE_FALLIDOS = 'cygnus:fallidos:v1';

const leer = (k: string): Pendiente[] => { try { return JSON.parse(localStorage.getItem(k) || '[]') as Pendiente[]; } catch { return []; } };
const guardar = (k: string, l: Pendiente[]) => localStorage.setItem(k, JSON.stringify(l));

export const colaFotos = crearCola(almacenConRespaldo(almacenIndexedDb()), (f) => subirASupabase(conexion().storage)(f));

export function pendientesMios(): Pendiente[] {
  const yo = actual();
  return yo ? leer(CLAVE).filter((p) => p.persona === yo.persona) : [];
}
export function fallidosMios(): (Pendiente & { error?: string })[] {
  const yo = actual();
  return yo ? (leer(CLAVE_FALLIDOS) as (Pendiente & { error?: string })[]).filter((p) => p.persona === yo.persona) : [];
}
export function descartarFallido(id: string) {
  guardar(CLAVE_FALLIDOS, leer(CLAVE_FALLIDOS).filter((p) => p.id !== id));
}

async function llamar(rpc: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await conexion().rpc(rpc, args);
  if (error) throw error;
  return data;
}

export type Resultado<T> = { estado: 'enviado'; datos: T } | { estado: 'en_cola' };

/** Envía y espera; si no hay señal lo deja en cola y responde 'en_cola'. Errores de validación se lanzan. */
export async function enviar<T = unknown>(rpc: string, args: Record<string, unknown>, descripcion: string): Promise<Resultado<T>> {
  const yo = actual();
  fijarEstado('guardando');
  void subirFotos();
  try {
    const datos = (await llamar(rpc, args)) as T;
    fijarEstado(pendientesMios().length ? 'sin_senal' : 'guardado');
    return { estado: 'enviado', datos };
  } catch (e) {
    if (esErrorDeRed(e) && yo) {
      const l = leer(CLAVE);
      l.push({ id: crypto.randomUUID(), persona: yo.persona, rpc, args, descripcion, creado: Date.now() });
      guardar(CLAVE, l);
      fijarEstado('sin_senal', pendientesMios().length);
      programar();
      return { estado: 'en_cola' };
    }
    fijarEstado(pendientesMios().length ? 'sin_senal' : 'guardado');
    throw e;
  }
}

/** Lectura simple (sin cola). */
export async function consultar<T>(rpc: string, args: Record<string, unknown> = {}): Promise<T> {
  return (await llamar(rpc, args)) as T;
}

async function subirFotos() {
  if (!actual()) return;
  try { await colaFotos.procesar(); } catch { /* reintenta luego */ }
}

let trabajando = false;
export async function reintentar(): Promise<void> {
  const yo = actual();
  if (!yo || trabajando) return;
  trabajando = true;
  try {
    await subirFotos();
    for (const p of pendientesMios()) {
      try {
        await llamar(p.rpc, p.args);
        guardar(CLAVE, leer(CLAVE).filter((x) => x.id !== p.id));
      } catch (e) {
        if (esErrorDeRed(e)) break;
        // El servidor lo rechazó: queda en "fallidos" para que la persona lo vea
        guardar(CLAVE, leer(CLAVE).filter((x) => x.id !== p.id));
        guardar(CLAVE_FALLIDOS, [...leer(CLAVE_FALLIDOS), { ...p, error: e instanceof Error ? e.message : String((e as { message?: string }).message ?? e) } as Pendiente]);
      }
    }
    const quedan = pendientesMios().length + (await colaFotos.pendientes());
    fijarEstado(quedan ? 'sin_senal' : 'guardado', quedan);
  } finally {
    trabajando = false;
  }
}

let temporizador: number | undefined;
function programar() {
  if (temporizador) return;
  temporizador = window.setInterval(() => {
    void reintentar().then(async () => {
      if (!pendientesMios().length && !(await colaFotos.pendientes())) { clearInterval(temporizador); temporizador = undefined; }
    });
  }, 15_000);
}

export function iniciarReintentos(): void {
  window.addEventListener('online', () => void reintentar());
  programar();
}
