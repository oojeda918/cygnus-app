// Spec 007 · "Cambiar de bar": cada bar es un negocio independiente; quien tiene cuenta en otro bar pasa con su PIN.
import { BARES, ENTORNO } from '../config';
import { boton } from './kit';
import { actual, cambiarDeBar, negocioCodigo, usuariosConPin } from './sesion';

export function botonesCambiarBar(): HTMLElement[] {
  const aqui = negocioCodigo();
  const guardadas = new Set(usuariosConPin().map((u) => u.negocio));
  // El dueño ve siempre el botón (puede ser socio en el otro bar); los demás solo si ya entraron allá en este celular
  return BARES[ENTORNO].filter((b) => b.codigo !== aqui && (actual()?.perfil === 'dueno' || guardadas.has(b.codigo)))
    .map((b) => boton(`Cambiar a ${b.nombre}`, () => cambiarDeBar(b.codigo), 'boton secundario'));
}
