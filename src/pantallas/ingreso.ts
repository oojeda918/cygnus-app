// Spec 004 H1-H2: contraseña, cambio de contraseña, crear PIN, entrar con PIN, cambiar de usuario.
import { campo, boton, botonConAviso, el, titulo } from '../app/kit';
import { mensajeError } from '../app/errores';
import { BARES, ENTORNO, nombreBar } from '../config';
import { cambiarClave, crearPin, entrarConClave, entrarConPin, fijarNegocio, negocioCodigo, ultimoUsuario, usuariosConPin, type CuentaGuardada } from '../app/sesion';

type Listo = () => void;

export function pantallaIngreso(cont: HTMLElement, listo: Listo, forzarClave = false): void {
  // Primero la cuenta del bar elegido (Cambiar de bar lo fija); si en ese bar no hay PIN, contraseña
  const conPin = usuariosConPin().filter((u) => u.negocio === negocioCodigo());
  const ultimo = ultimoUsuario();
  const quien = conPin.find((u) => u.usuario === ultimo) ?? conPin[0];
  if (quien && !forzarClave) return pantallaPin(cont, quien, listo);
  pantallaClave(cont, listo);
}

function marco(cont: HTMLElement, ...hijos: (HTMLElement | null)[]) {
  cont.replaceChildren(el('div', { clase: 'ingreso' }, el('div', { clase: 'logo' }, 'Cygnus'), ...hijos.filter((h): h is HTMLElement => !!h)));
}

function pantallaClave(cont: HTMLElement, listo: Listo, aviso?: string) {
  const usuario = campo('Usuario', { auto: 'username', valor: ultimoUsuario() ?? '' });
  usuario.input.autocapitalize = 'none';
  const clave = campo('Contraseña', { tipo: 'password', auto: 'current-password' });
  // Spec 007: botones de bar; el código escrito queda escondido solo para pruebas (negocio demo)
  const bares = BARES[ENTORNO];
  let elegido = negocioCodigo();
  const botonesBar = el('div', { clase: 'chips bares', atributos: { role: 'radiogroup', 'aria-label': '¿A qué bar entras?' } });
  const pintarBares = () => botonesBar.replaceChildren(...bares.map((b) => el('button', {
    clase: `chip ${b.codigo === elegido ? 'activo' : ''}`, atributos: { type: 'button', role: 'radio', 'aria-checked': String(b.codigo === elegido) },
    al: { click: () => { elegido = b.codigo; negocio.input.value = ''; pintarBares(); } } }, b.nombre)));
  const negocio = campo('Código del negocio', { valor: bares.some((b) => b.codigo === elegido) ? '' : elegido });
  pintarBares();
  const bloqueNegocio = ENTORNO === 'pruebas' ? el('details', { clase: 'discreto' }, el('summary', {}, 'Otro negocio'), negocio.raiz) : null;
  const entrar = botonConAviso('Entrar', async () => {
    fijarNegocio(negocio.valor() || elegido);
    if (!usuario.valor() || !clave.input.value) throw new Error('CLAVE_ERRADA');
    const r = await entrarConClave(usuario.valor(), clave.input.value);
    if (r === 'cambiar_clave') pantallaCambiarClave(cont, listo);
    else pantallaCrearPin(cont, listo);
  });
  clave.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') entrar.boton.click(); });
  const otros = usuariosConPin();
  marco(cont,
    el('h1', {}, 'Entrar'),
    aviso ? el('p', { clase: 'nota nota-alerta' }, aviso) : null,
    bares.length > 1 ? el('p', { clase: 'etiqueta' }, '¿A qué bar entras?') : null, bares.length > 1 ? botonesBar : null,
    usuario.raiz, clave.raiz, entrar.raiz,
    otros.length ? boton('Entrar con PIN', () => pantallaPin(cont, otros[0]!, listo), 'enlace') : null,
    bloqueNegocio);
}

function pantallaCambiarClave(cont: HTMLElement, listo: Listo) {
  const nueva = campo('Contraseña nueva (mínimo 10)', { tipo: 'password', auto: 'new-password' });
  const repetir = campo('Repítela', { tipo: 'password', auto: 'new-password' });
  const seguir = botonConAviso('Guardar contraseña', async () => {
    if (nueva.input.value !== repetir.input.value) throw new Error('Las contraseñas no son iguales.');
    await cambiarClave(nueva.input.value);
    pantallaCrearPin(cont, listo);
  });
  marco(cont, el('h1', {}, 'Crea tu contraseña'), el('p', {}, 'Es tu primer ingreso: cambia la contraseña que te dieron por una tuya.'),
    nueva.raiz, repetir.raiz, seguir.raiz);
}

function tecladoPin(alCompletar: (pin: string) => Promise<void>, etiqueta: string): { raiz: HTMLElement; limpiar(): void } {
  let pin = '';
  const puntos = el('div', { clase: 'puntos', atributos: { 'aria-label': etiqueta, role: 'status' } });
  const pintar = () => puntos.replaceChildren(...[0, 1, 2, 3].map((i) => el('span', { clase: i < pin.length ? 'lleno' : '' })));
  const tocar = async (d: string) => {
    if (d === '⌫') pin = pin.slice(0, -1);
    else if (pin.length < 4) pin += d;
    pintar();
    if (pin.length === 4) {
      const p = pin;
      pin = '';
      await alCompletar(p);
      pintar();
    }
  };
  const teclas = el('div', { clase: 'teclado' }, ...['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((d) =>
    d ? el('button', { atributos: { type: 'button', 'aria-label': d === '⌫' ? 'Borrar' : d }, al: { click: () => void tocar(d) } }, d) : el('span')));
  pintar();
  return { raiz: el('div', {}, puntos, teclas), limpiar: () => { pin = ''; pintar(); } };
}

function pantallaCrearPin(cont: HTMLElement, listo: Listo) {
  const aviso = el('p', { clase: 'aviso-error', atributos: { role: 'alert', hidden: '' } });
  let primero: string | null = null;
  const sub = el('p', {}, 'Escribe 4 números que recuerdes. La próxima vez entras solo con el PIN en este celular.');
  const t = tecladoPin(async (pin) => {
    aviso.hidden = true;
    if (!primero) { primero = pin; sub.textContent = 'Escríbelo otra vez para confirmar.'; return; }
    if (primero !== pin) { primero = null; sub.textContent = 'No coinciden. Escribe tu PIN de nuevo.'; return; }
    try {
      await crearPin(pin);
      listo();
    } catch (e) {
      primero = null;
      aviso.textContent = mensajeError(e);
      aviso.hidden = false;
    }
  }, 'PIN nuevo');
  marco(cont, el('h1', {}, 'Crea tu PIN'), sub, aviso, t.raiz);
}

function pantallaPin(cont: HTMLElement, quien: CuentaGuardada, listo: Listo) {
  const aviso = el('p', { clase: 'aviso-error', atributos: { role: 'alert', hidden: '' } });
  const t = tecladoPin(async (pin) => {
    aviso.hidden = true;
    try {
      const r = await entrarConPin(quien, pin);
      if (r.ok) return listo();
      if (r.motivo === 'usar_clave') return pantallaClave(cont, listo, 'Por seguridad, entra con tu contraseña.');
      aviso.textContent = r.quedan === 1 ? 'PIN incorrecto. Te queda 1 intento.' : `PIN incorrecto. Te quedan ${r.quedan} intentos.`;
      aviso.hidden = false;
    } catch (e) {
      aviso.textContent = mensajeError(e);
      aviso.hidden = false;
    }
  }, 'PIN');
  const otros = usuariosConPin().filter((u) => !(u.usuario === quien.usuario && u.negocio === quien.negocio));
  const varios = new Set(usuariosConPin().map((u) => u.negocio)).size > 1;
  marco(cont,
    el('h1', {}, `Hola, ${quien.nombre.split(' ')[0]}`),
    el('p', { clase: 'bar-actual' }, nombreBar(quien.negocio)),
    el('p', {}, 'Escribe tu PIN'),
    aviso, t.raiz,
    ...otros.map((o) => boton(o.usuario === quien.usuario || varios ? `${o.nombre} · ${nombreBar(o.negocio)}` : `Soy ${o.nombre}`, () => { fijarNegocio(o.negocio); pantallaPin(cont, o, listo); }, 'enlace')),
    boton('Entrar con otro usuario', () => pantallaClave(cont, listo), 'enlace'));
}

export { titulo };
