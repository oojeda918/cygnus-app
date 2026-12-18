// Ingreso (spec 004): contraseña la primera vez en cada celular; después PIN de 4 números.
// - El PIN se verifica en el servidor (desbloquear); al 5.º error se bloquea y pide contraseña.
// - En el celular queda solo el token de renovación CIFRADO con la llave que entrega el servidor.
// - A los N minutos sin uso se bloquea y pide el PIN otra vez.
import { ENTORNO, NEGOCIO_DEFECTO } from '../config';
import { conexion, soltarConexion } from '../datos/cliente';
import { cifrar, descifrar, type Cifrado } from './cifrado';

export interface Yo {
  persona: string;
  nombre: string;
  perfil: 'dueno' | 'administradora' | 'empleado';
  usuario: string;
  negocio: string;
  negocio_nombre: string;
  sede: string | null;
  sede_nombre: string | null;
  debe_cambiar_clave: boolean;
  minutos_inactividad: number;
}

interface Dispositivo { usuario: string; nombre: string; negocio?: string; dispositivo: string; token: Cifrado }
/** Una cuenta guardada en el celular: el mismo usuario puede existir en dos bares (spec 007). */
export interface CuentaGuardada { usuario: string; nombre: string; negocio: string }

const CLAVE_DISP = 'cygnus:dispositivos:v1';
const CLAVE_NEGOCIO = 'cygnus:negocio';
const CLAVE_ULTIMO = 'cygnus:ultimo-usuario';

let yo: Yo | null = null;
let llaveMemoria: string | null = null;
let usuarioActual: string | null = null;
let negocioActual: string | null = null;
let ultimoUso = Date.now();
let alBloquear: (() => void) | null = null;

export const actual = (): Yo | null => yo;
export function exigirYo(): Yo {
  if (!yo) throw new Error('SIN_ACCESO');
  return yo;
}

export function negocioCodigo(): string {
  return localStorage.getItem(CLAVE_NEGOCIO) || NEGOCIO_DEFECTO[ENTORNO];
}
export function fijarNegocio(codigo: string): void {
  localStorage.setItem(CLAVE_NEGOCIO, codigo.trim().toLowerCase());
}

function dispositivos(): (Dispositivo & { negocio: string })[] {
  try {
    // Los guardados antes de la spec 007 no tenían negocio: son del negocio por defecto
    return (JSON.parse(localStorage.getItem(CLAVE_DISP) || '[]') as Dispositivo[]).map((d) => ({ ...d, negocio: d.negocio ?? NEGOCIO_DEFECTO[ENTORNO] }));
  } catch {
    return [];
  }
}
const mismo = (d: { usuario: string; negocio: string }, usuario: string | null, negocio: string | null) => d.usuario === usuario && d.negocio === negocio;
function guardarDispositivos(lista: Dispositivo[]) {
  localStorage.setItem(CLAVE_DISP, JSON.stringify(lista));
}

/** Usuarios que ya entraron con contraseña en este celular (pueden usar PIN). */
export function usuariosConPin(): CuentaGuardada[] {
  return dispositivos().map((d) => ({ usuario: d.usuario, nombre: d.nombre, negocio: d.negocio }));
}
export const ultimoUsuario = () => localStorage.getItem(CLAVE_ULTIMO);

function nombreCelular(): string {
  const ua = navigator.userAgent;
  const m = /\(([^)]+)\)/.exec(ua);
  return (m?.[1] ?? 'Celular').split(';').slice(0, 2).join(' ').slice(0, 60);
}

async function cargarYo(): Promise<Yo> {
  const { data, error } = await conexion().rpc('yo');
  if (error) throw error;
  yo = data as Yo;
  return yo;
}

// Cada vez que Supabase renueva la sesión, se vuelve a cifrar el token nuevo
function vigilarRenovacion() {
  conexion().auth.onAuthStateChange((evento, sesion) => {
    if ((evento === 'TOKEN_REFRESHED' || evento === 'SIGNED_IN') && sesion && llaveMemoria && usuarioActual) {
      void guardarToken(usuarioActual, sesion.refresh_token);
    }
  });
}

async function guardarToken(usuario: string, refresh: string) {
  const lista = dispositivos();
  const d = lista.find((x) => mismo(x, usuario, negocioActual));
  if (!d || !llaveMemoria) return;
  d.token = await cifrar(llaveMemoria, refresh);
  guardarDispositivos(lista);
}

export type ResultadoClave = 'listo' | 'cambiar_clave' | 'crear_pin';

/** Entrar con usuario y contraseña. Error genérico si no existe o la clave está mal (FR-010). */
export async function entrarConClave(usuario: string, clave: string): Promise<ResultadoClave> {
  soltarConexion();
  const u = usuario.trim().toLowerCase();
  const { error } = await conexion().auth.signInWithPassword({ email: `${u}@${negocioCodigo()}.cygnus.invalid`, password: clave });
  if (error) throw new Error(error.status && error.status >= 500 ? 'Failed to fetch' : 'CLAVE_ERRADA');
  usuarioActual = u;
  negocioActual = negocioCodigo();
  await cargarYo();
  localStorage.setItem(CLAVE_ULTIMO, u);
  await conexion().rpc('registrar_ingreso', { p_resultado: 'clave_ok' });
  vigilarRenovacion();
  marcarUso();
  if (yo!.debe_cambiar_clave) return 'cambiar_clave';
  // Siempre se crea PIN (si ya tenía uno en este celular, el anterior pudo bloquearse)
  return 'crear_pin';
}

export async function cambiarClave(nueva: string): Promise<void> {
  if (nueva.length < 10) throw new Error('CLAVE_CORTA');
  const { error } = await conexion().auth.updateUser({ password: nueva });
  if (error) throw new Error(/weak|short|characters/i.test(error.message) ? 'CLAVE_CORTA' : error.message);
  const r = await conexion().rpc('clave_cambiada');
  if (r.error) throw r.error;
  if (yo) yo.debe_cambiar_clave = false;
}

export async function crearPin(pin: string): Promise<void> {
  const { data, error } = await conexion().rpc('registrar_dispositivo', { p_nombre: nombreCelular(), p_pin: pin });
  if (error) throw error;
  const { dispositivo, k_disp } = data as { dispositivo: string; k_disp: string };
  const sesion = (await conexion().auth.getSession()).data.session;
  if (!sesion || !usuarioActual) throw new Error('SIN_ACCESO');
  llaveMemoria = k_disp;
  const lista = dispositivos().filter((d) => !mismo(d, usuarioActual, negocioActual));
  lista.push({ usuario: usuarioActual, nombre: yo?.nombre ?? usuarioActual, negocio: negocioActual ?? negocioCodigo(), dispositivo, token: await cifrar(k_disp, sesion.refresh_token) });
  guardarDispositivos(lista);
}

export type ResultadoPin = { ok: true } | { ok: false; motivo: 'pin_errado'; quedan: number } | { ok: false; motivo: 'usar_clave' };

export async function entrarConPin(cuenta: CuentaGuardada, pin: string): Promise<ResultadoPin> {
  const usuario = cuenta.usuario;
  const d = dispositivos().find((x) => mismo(x, cuenta.usuario, cuenta.negocio));
  if (!d) return { ok: false, motivo: 'usar_clave' };
  fijarNegocio(d.negocio);
  soltarConexion();
  const { data, error } = await conexion().rpc('desbloquear', { p_dispositivo: d.dispositivo, p_pin: pin });
  if (error) throw error;
  const r = data as { ok: boolean; k_disp?: string; motivo?: string; quedan?: number };
  if (!r.ok) {
    if (r.motivo === 'usar_clave') {
      olvidarCelular(usuario, d.negocio);
      return { ok: false, motivo: 'usar_clave' };
    }
    return { ok: false, motivo: 'pin_errado', quedan: r.quedan ?? 0 };
  }
  try {
    const refresh = await descifrar(r.k_disp!, d.token);
    llaveMemoria = r.k_disp!;
    usuarioActual = usuario;
    negocioActual = d.negocio;
    vigilarRenovacion();
    const s = await conexion().auth.refreshSession({ refresh_token: refresh });
    if (s.error || !s.data.session) throw s.error ?? new Error('sin sesión');
    await guardarToken(usuario, s.data.session.refresh_token);
    await cargarYo();
    localStorage.setItem(CLAVE_ULTIMO, usuario);
    marcarUso();
    return { ok: true };
  } catch {
    // La sesión venció o la cortó el dueño: hay que entrar con contraseña
    olvidarCelular(usuario, d.negocio);
    soltarConexion();
    return { ok: false, motivo: 'usar_clave' };
  }
}

export function olvidarCelular(usuario: string, negocio = negocioCodigo()): void {
  guardarDispositivos(dispositivos().filter((d) => !mismo(d, usuario, negocio)));
}

/** Spec 007 · Pasar a otro bar: bloquea esta sesión y la pantalla de entrar abre la cuenta de ese bar (PIN o contraseña). */
export async function cambiarDeBar(codigo: string): Promise<void> {
  const u = usuarioActual;
  fijarNegocio(codigo);
  if (u) localStorage.setItem(CLAVE_ULTIMO, u);
  await bloquear('salida');
}

/** Bloquear (salir o inactividad): queda el PIN para volver a entrar. */
export async function bloquear(motivo: 'salida' | 'inactividad'): Promise<void> {
  if (yo) {
    try { await conexion().rpc('registrar_ingreso', { p_resultado: motivo }); } catch { /* sin señal: no importa */ }
  }
  yo = null;
  llaveMemoria = null;
  usuarioActual = null;
  negocioActual = null;
  soltarConexion();
  alBloquear?.();
}

/** Salir y olvidar este celular (pedirá contraseña la próxima vez). */
export async function salirDelTodo(): Promise<void> {
  const u = usuarioActual;
  const n = negocioActual ?? undefined;
  try { await conexion().auth.signOut({ scope: 'local' }); } catch { /* sin señal */ }
  if (u) olvidarCelular(u, n);
  await bloquear('salida');
}

export function marcarUso(): void {
  ultimoUso = Date.now();
}

export function vigilarInactividad(onBloqueo: () => void): void {
  alBloquear = onBloqueo;
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) document.addEventListener(ev, marcarUso, { passive: true });
  setInterval(() => {
    if (yo && Date.now() - ultimoUso > (yo.minutos_inactividad || 30) * 60_000) void bloquear('inactividad');
  }, 30_000);
  // Al volver a la app después de un rato
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && yo && Date.now() - ultimoUso > (yo.minutos_inactividad || 30) * 60_000) {
      void bloquear('inactividad');
    }
  });
}
