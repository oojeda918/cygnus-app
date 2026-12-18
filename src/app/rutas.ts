// Navegación por #/ruta?param=valor. Cada pantalla pinta dentro del contenedor principal.
import { el } from '../ui/dom';
import { raizEstado } from './estado';
import { actual, marcarUso } from './sesion';

export type Pantalla = (cont: HTMLElement, params: URLSearchParams) => Promise<void> | void;

const rutas = new Map<string, { pantalla: Pantalla; nav?: string }>();
export function registrar(nombre: string, pantalla: Pantalla, nav?: string) {
  rutas.set(nombre, { pantalla, nav });
}

export function ir(ruta: string, params: Record<string, string> = {}): void {
  const q = new URLSearchParams(params).toString();
  const destino = `#/${ruta}${q ? `?${q}` : ''}`;
  if (location.hash === destino) void pintar();
  else location.hash = destino;
}

export const volver = (ruta: string) => () => ir(ruta);

let inicioPorDefecto = 'turno';
let mensajePendiente: string | null = null;
let resaltarPendiente: string | null = null;
/** Mensaje verde arriba de la próxima pantalla (en vez de alert); `resaltar` ilumina la fila con ese data-id (spec 006 E7). */
export function avisarAlVolver(texto: string, resaltar?: string) { mensajePendiente = texto; resaltarPendiente = resaltar ?? null; }
/** Texto estándar al guardar: distingue si ya llegó al servidor o quedó en el celular esperando señal. */
export function avisarGuardado(estado: 'enviado' | 'en_cola', que: string, resaltar?: string) {
  avisarAlVolver(estado === 'enviado' ? `✓ ${que}` : `✓ ${que} Quedó en el celular y se envía solo cuando haya señal.`, resaltar);
}
export function fijarInicio(r: string) { inicioPorDefecto = r; }

const raiz = () => document.getElementById('app')!;

function navegacion(activa?: string): HTMLElement | null {
  const yo = actual();
  if (!yo) return null;
  const items: [string, string, string][] = yo.perfil === 'dueno'
    ? [['inicio', 'Inicio', '🏠'], ['cierres', 'Cierres', '📋'], ['cuentas', 'Cuentas', '💳'], ['mas', 'Más', '☰']]
    : [['turno', 'Turno', '🧾'], ['cierre', 'Cierre', '🔒'], ['micuenta', 'Mi cuenta', '👤']];
  return el('nav', { clase: 'barra', atributos: { 'aria-label': 'Principal' } },
    ...items.map(([r, t, i]) => el('a', { clase: r === activa ? 'activo' : '', atributos: { href: `#/${r}`, ...(r === activa ? { 'aria-current': 'page' } : {}) } },
      el('span', { atributos: { 'aria-hidden': 'true' } }, i), t)));
}

export async function pintar(): Promise<void> {
  if (!actual()) return;
  marcarUso();
  const [ruta, query] = location.hash.replace(/^#\/?/, '').split('?');
  const r = rutas.get(ruta || inicioPorDefecto) ?? rutas.get(inicioPorDefecto);
  if (!r) return;
  const yo = actual();
  const contenido = el('div', { clase: 'contenido' });
  const cab = yo ? el('div', { clase: 'franja' }, el('span', {}, yo.sede_nombre ?? yo.negocio_nombre), raizEstado) : null;
  raiz().replaceChildren(...[cab, contenido, navegacion(r.nav)].filter((x): x is HTMLElement => !!x));
  window.scrollTo(0, 0);
  try {
    await r.pantalla(contenido, new URLSearchParams(query ?? ''));
    if (mensajePendiente) {
      const nota = el('div', { clase: 'nota nota-ok', atributos: { role: 'status' } }, mensajePendiente);
      contenido.prepend(nota);
      setTimeout(() => nota.remove(), 6000);
      mensajePendiente = null;
    }
    if (resaltarPendiente) {
      contenido.querySelector(`[data-id="${CSS.escape(resaltarPendiente)}"]`)?.classList.add('recien');
      resaltarPendiente = null;
    }
  } catch (e) {
    console.error(e);
    contenido.replaceChildren(el('p', { clase: 'aviso-error', atributos: { role: 'alert' } }, 'No se pudo cargar. Revisa la señal e intenta otra vez.'),
      el('button', { clase: 'boton', atributos: { type: 'button' }, al: { click: () => void pintar() } }, 'Reintentar'));
  }
}

export function escucharRutas() {
  window.addEventListener('hashchange', () => void pintar());
}
