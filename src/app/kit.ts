// Piezas de pantalla reutilizables (todas con createElement/textContent, A5).
import { formatoPesos } from '../core/dinero';
import { avisoError, type Aviso } from '../ui/aviso';
import { el, nuevoId, type Hijo } from '../ui/dom';
import { campoMonto, type CampoMonto } from '../ui/monto';
import { mensajeError } from './errores';

export { el, formatoPesos, campoMonto, avisoError };
export type { Aviso, CampoMonto, Hijo };

export function titulo(texto: string, atras?: () => void, extra?: Hijo): HTMLElement {
  return el('header', { clase: 'cabecera' },
    atras ? el('button', { clase: 'atras', atributos: { type: 'button', 'aria-label': 'Volver' }, al: { click: atras } }, '‹') : null,
    el('h1', {}, texto), extra ?? null);
}

export function boton(texto: string, accion: () => void | Promise<void>, clase = 'boton'): HTMLButtonElement {
  const b = el('button', { clase, atributos: { type: 'button' } }, texto);
  b.addEventListener('click', async () => {
    if (b.disabled) return;
    b.disabled = true;
    try { await accion(); } finally { b.disabled = false; }
  });
  return b;
}

/** Botón que muestra el error encima de sí mismo (revisión de usabilidad). */
export function botonConAviso(texto: string, accion: () => Promise<void>, clase = 'boton'): { raiz: HTMLElement; aviso: Aviso; boton: HTMLButtonElement } {
  const aviso = avisoError();
  const original = texto;
  const b = boton(texto, async () => {
    aviso.mostrar(null);
    b.textContent = 'Guardando…';
    try {
      await accion();
    } catch (e) {
      aviso.mostrar(mensajeError(e));
    } finally {
      b.textContent = original;
    }
  }, clase);
  return { raiz: el('div', { clase: 'pie-accion' }, aviso.raiz, b), aviso, boton: b };
}

export function campo(etiqueta: string, op: { tipo?: string; valor?: string; placeholder?: string; modo?: string; auto?: string; max?: number } = {}): { raiz: HTMLElement; input: HTMLInputElement; valor(): string } {
  const id = nuevoId('campo');
  const input = el('input', { clase: 'texto', atributos: { id, type: op.tipo ?? 'text', autocomplete: op.auto ?? 'off', placeholder: op.placeholder ?? '' } });
  if (op.modo) input.inputMode = op.modo;
  if (op.max) input.maxLength = op.max;
  if (op.valor) input.value = op.valor;
  return { raiz: el('div', { clase: 'campo' }, el('label', { atributos: { for: id } }, etiqueta), input), input, valor: () => input.value.trim() };
}

export function areaTexto(etiqueta: string, placeholder = ''): { raiz: HTMLElement; valor(): string; input: HTMLTextAreaElement } {
  const id = nuevoId('area');
  const input = el('textarea', { clase: 'texto', atributos: { id, rows: '2', placeholder } });
  return { raiz: el('div', { clase: 'campo' }, el('label', { atributos: { for: id } }, etiqueta), input), valor: () => input.value.trim(), input };
}

export interface Opcion { valor: string; texto: string; detalle?: string }

export function selector(etiqueta: string, opciones: Opcion[], valor?: string): { raiz: HTMLElement; select: HTMLSelectElement; valor(): string } {
  const id = nuevoId('sel');
  const select = el('select', { clase: 'texto', atributos: { id } },
    el('option', { atributos: { value: '' } }, 'Elige…'),
    ...opciones.map((o) => el('option', { atributos: { value: o.valor } }, o.detalle ? `${o.texto} · ${o.detalle}` : o.texto)));
  if (valor) select.value = valor;
  return { raiz: el('div', { clase: 'campo' }, el('label', { atributos: { for: id } }, etiqueta), select), select, valor: () => select.value };
}

export interface OpBuscable {
  frecuentes?: string[];
  alElegir?: (o: Opcion) => void;
  textoVacio?: string;
  /** Si no está en la lista, ofrece "Crear «X»" ahí mismo (R13-7). Devuelve la opción creada. */
  crear?: (texto: string) => Promise<Opcion | null>;
  /** Texto del botón fijo para crear (ej. "Proveedor nuevo"). */
  textoCrear?: string;
  /** Para "agregar a una lista": después de elegir, el campo queda vacío y listo para otra búsqueda. */
  limpiarAlElegir?: boolean;
}

const normalizar = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/** Buscador en el mismo campo (R13-8): se escribe directo y las sugerencias salen debajo.
 * Al tocarlo sube a la parte de arriba de la pantalla para que el teclado no tape los resultados. */
export function campoBuscable(etiqueta: string, opciones: Opcion[], op: OpBuscable = {}) {
  let elegido: Opcion | null = null;
  const id = nuevoId('busc');
  const idLista = `${id}-lista`;
  const input = el('input', { clase: 'texto buscador', atributos: {
    id, type: 'text', role: 'combobox', autocomplete: 'off', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': idLista,
    placeholder: op.textoVacio ?? 'Escribe para buscar…', enterkeyhint: 'search' } });
  input.autocapitalize = 'sentences';
  const lista = el('div', { clase: 'sugerencias', atributos: { id: idLista, role: 'listbox', hidden: '' } });
  const limpiar = el('button', { clase: 'limpiar-busqueda', atributos: { type: 'button', 'aria-label': 'Borrar y cerrar', hidden: '' } }, '✕');
  const aviso = avisoError();
  const frecuentes = (op.frecuentes ?? []).map((v) => opciones.find((o) => o.valor === v)).filter((o): o is Opcion => !!o).slice(0, 4);
  const chips = frecuentes.length
    ? el('div', { clase: 'chips' }, ...frecuentes.map((o) => el('button', { clase: 'chip', atributos: { type: 'button' }, al: { click: () => elegir(o) } }, o.texto)))
    : null;
  const raiz = el('div', { clase: 'campo buscable' }, el('label', { atributos: { for: id } }, etiqueta), chips,
    el('div', { clase: 'caja-buscador' }, input, limpiar), lista, aviso.raiz);

  // Botón fijo "+ Crear nuevo" debajo del campo, con su propio formulario (no depende de la lista flotante).
  if (op.crear) {
    const nombreNuevo = el('input', { clase: 'texto', atributos: { type: 'text', autocomplete: 'off', 'aria-label': `Nombre (${op.textoCrear ?? 'nuevo'})` } });
    nombreNuevo.autocapitalize = 'words';
    const avisoNuevo = avisoError();
    const guardarNuevo = el('button', { clase: 'boton', atributos: { type: 'button' } }, 'Guardar');
    const formNuevo = el('div', { clase: 'crear-en-linea', atributos: { hidden: '' } },
      el('label', {}, `Nombre del ${(op.textoCrear ?? 'nuevo').toLowerCase()}`, nombreNuevo), avisoNuevo.raiz, guardarNuevo,
      el('button', { clase: 'enlace mini', atributos: { type: 'button' }, al: { click: () => { formNuevo.hidden = true; abrirNuevo.hidden = false; } } }, 'Cancelar'));
    const abrirNuevo = el('button', { clase: 'enlace crear-nuevo', atributos: { type: 'button' } }, `+ ${op.textoCrear ?? 'Crear nuevo'}`);
    abrirNuevo.addEventListener('click', () => {
      nombreNuevo.value = elegido ? '' : input.value.trim();
      cerrar();
      formNuevo.hidden = false;
      abrirNuevo.hidden = true;
      nombreNuevo.focus();
    });
    guardarNuevo.addEventListener('click', async () => {
      const texto = nombreNuevo.value.trim();
      avisoNuevo.mostrar(null);
      if (!texto) { avisoNuevo.mostrar('Escribe el nombre.'); return; }
      const repetido = opciones.find((o) => normalizar(o.texto) === normalizar(texto));
      if (repetido) { elegir(repetido); formNuevo.hidden = true; abrirNuevo.hidden = false; return; }
      guardarNuevo.disabled = true;
      guardarNuevo.textContent = 'Guardando…';
      try {
        const nueva = await op.crear!(texto);
        if (nueva) { opciones.push(nueva); elegir(nueva); }
        formNuevo.hidden = true;
        abrirNuevo.hidden = false;
      } catch (e) {
        avisoNuevo.mostrar(mensajeError(e));
      } finally {
        guardarNuevo.disabled = false;
        guardarNuevo.textContent = 'Guardar';
      }
    });
    raiz.append(abrirNuevo, formNuevo);
  }

  const cerrar = () => { lista.hidden = true; input.setAttribute('aria-expanded', 'false'); limpiar.hidden = !input.value; };
  const elegir = (o: Opcion) => {
    op.alElegir?.(o);
    if (op.limpiarAlElegir) {
      input.value = '';
      pintar();
      input.focus();
      return;
    }
    elegido = o;
    input.value = o.texto;
    input.classList.add('lleno');
    cerrar();
    input.blur();
  };
  const fila = (texto: string, detalle: string | undefined, accion: () => void, clase = 'opcion') =>
    el('button', { clase, atributos: { type: 'button', role: 'option' }, al: { click: accion } }, texto, detalle ? el('small', {}, detalle) : null);
  function pintar() {
    const q = normalizar(input.value);
    const coinciden = opciones.filter((o) => !q || normalizar(`${o.texto} ${o.detalle ?? ''}`).includes(q));
    const filas: HTMLElement[] = coinciden.slice(0, 40).map((o) => fila(o.texto, o.detalle, () => elegir(o)));
    const exacta = opciones.some((o) => normalizar(o.texto) === q);
    if (op.crear && q && !exacta) {
      const texto = input.value.trim();
      filas.push(fila(`+ Crear «${texto}»`, coinciden.length ? undefined : 'No está en la lista', async () => {
        aviso.mostrar(null);
        try {
          const nueva = await op.crear!(texto);
          if (nueva) { opciones.push(nueva); elegir(nueva); }
        } catch (e) { aviso.mostrar(mensajeError(e)); }
      }, 'opcion crear'));
    }
    if (!filas.length) filas.push(el('p', { clase: 'vacio' }, 'Sin resultados.'));
    lista.replaceChildren(...filas);
    lista.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    limpiar.hidden = false;
  }
  input.addEventListener('focus', () => {
    if (elegido && input.value === elegido.texto) input.select();
    pintar();
    setTimeout(() => input.scrollIntoView({ block: 'start', behavior: 'smooth' }), 250);
  });
  input.addEventListener('input', () => {
    if (elegido) { elegido = null; input.classList.remove('lleno'); }
    pintar();
  });
  // La lista NO se cierra al perder el foco (en el celular el toque llega después del blur y se perdía
  // "Crear «X»"). Se cierra al elegir, con la ✕, con Escape o al tocar fuera del buscador.
  const salir = () => {
    cerrar();
    if (elegido) input.value = elegido.texto;
    else if (!op.limpiarAlElegir) input.value = '';
  };
  document.addEventListener('pointerdown', (e) => {
    if (!lista.hidden && !raiz.contains(e.target as Node)) salir();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { salir(); input.blur(); }
    if (e.key === 'Enter') {
      e.preventDefault();
      (lista.querySelector('button.opcion') as HTMLButtonElement | null)?.click();
    }
  });
  limpiar.addEventListener('click', () => {
    input.value = '';
    elegido = null;
    input.classList.remove('lleno');
    cerrar();
    input.blur();
  });
  return {
    raiz,
    input,
    valor: () => elegido?.valor ?? '',
    elegido: () => elegido,
    fijar: (v: string) => { const o = opciones.find((x) => x.valor === v); if (o) { elegido = o; input.value = o.texto; input.classList.add('lleno'); } },
  };
}

/** Mosaicos grandes de las opciones más usadas y "Ver todas" con buscador (R13-4). */
export function mosaicos(etiqueta: string, opciones: Opcion[], destacadas: string[], op: { alElegir?: (o: Opcion) => void; cantidad?: number } = {}) {
  let elegido: Opcion | null = null;
  const cantidad = op.cantidad ?? 8;
  const arriba = [...destacadas.map((v) => opciones.find((o) => o.valor === v)).filter((o): o is Opcion => !!o),
    ...opciones].filter((o, i, a) => a.findIndex((x) => x.valor === o.valor) === i).slice(0, cantidad);
  const elegidoTxt = el('p', { clase: 'elegido', atributos: { 'aria-live': 'polite', hidden: '' } });
  const rejilla = el('div', { clase: 'mosaicos' });
  const marcar = () => {
    for (const b of rejilla.querySelectorAll<HTMLButtonElement>('button.mosaico')) {
      const activo = b.dataset.valor === elegido?.valor;
      b.classList.toggle('activo', activo);
      b.setAttribute('aria-pressed', String(activo));
    }
    const fuera = elegido && !arriba.some((o) => o.valor === elegido!.valor);
    elegidoTxt.hidden = !fuera;
    elegidoTxt.textContent = fuera ? `Elegiste: ${elegido!.texto}` : '';
  };
  const elegir = (o: Opcion) => { elegido = o; marcar(); todas.raiz.hidden = true; verTodas.hidden = false; op.alElegir?.(o); };
  rejilla.append(...arriba.map((o) => {
    const b = el('button', { clase: 'mosaico', atributos: { type: 'button', 'aria-pressed': 'false' }, al: { click: () => elegir(o) } }, o.texto);
    b.dataset.valor = o.valor;
    return b;
  }));
  const todas = campoBuscable('Buscar en todas', opciones, { alElegir: elegir, textoVacio: 'Escribe: hielo, aseo, gas…' });
  todas.raiz.hidden = true;
  const verTodas = el('button', { clase: 'enlace', atributos: { type: 'button' }, al: { click: () => {
    todas.raiz.hidden = false;
    verTodas.hidden = true;
    todas.input.focus();
  } } }, 'Ver todas las categorías');
  return {
    raiz: el('fieldset', { clase: 'campo grupo-mosaicos' }, el('legend', {}, etiqueta), rejilla, elegidoTxt, verTodas, todas.raiz),
    valor: () => elegido?.valor ?? '',
    elegido: () => elegido,
  };
}

export function interruptor(etiqueta: string, valor = false, alCambiar?: (v: boolean) => void): { raiz: HTMLElement; valor(): boolean } {
  const id = nuevoId('sw');
  const input = el('input', { atributos: { id, type: 'checkbox', role: 'switch' } });
  input.checked = valor;
  input.addEventListener('change', () => alCambiar?.(input.checked));
  return { raiz: el('label', { clase: 'interruptor', atributos: { for: id } }, input, el('span', {}, etiqueta)), valor: () => input.checked };
}

export function tarjeta(...hijos: Hijo[]): HTMLElement {
  return el('section', { clase: 'tarjeta' }, ...hijos);
}

export function fila(izq: Hijo, der: Hijo, clase = 'fila'): HTMLElement {
  return el('div', { clase }, el('span', {}, izq), el('span', { clase: 'num' }, der));
}

export function vacio(texto: string): HTMLElement {
  return el('p', { clase: 'vacio' }, texto);
}

export function cargando(): HTMLElement {
  return el('p', { clase: 'cargando', atributos: { role: 'status' } }, 'Cargando…');
}

export function hora(iso: string): string {
  return new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
}
export function fecha(iso: string): string {
  return new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
}
export const pesos = (n: number | string | null | undefined) => formatoPesos(Math.round(Number(n ?? 0)));

export function uuid(): string {
  return crypto.randomUUID();
}

export function aviso(texto: string, tipo: 'ok' | 'info' | 'alerta' = 'info'): HTMLElement {
  return el('div', { clase: `nota nota-${tipo}`, atributos: { role: 'status' } }, texto);
}

/** Pide un motivo dentro de la misma tarjeta (sin ventanas emergentes). */
export function pedirMotivo(dentro: HTMLElement, etiqueta: string): Promise<string | null> {
  return new Promise((ok) => {
    const area = areaTexto(etiqueta);
    const caja = el('div', { clase: 'pedir-motivo' }, area.raiz,
      el('div', { clase: 'botones-par' },
        boton('Confirmar', () => { if (!area.valor()) return; caja.remove(); ok(area.valor()); }),
        boton('Cancelar', () => { caja.remove(); ok(null); }, 'boton secundario')));
    dentro.append(caja);
    area.input.focus();
  });
}

/** Pone un aviso en `contenedor` reemplazando el anterior (spec 006 E7: los avisos no se acumulan). Los "ok" se borran solos. */
export function avisoUnico(contenedor: HTMLElement, texto: string, tipo: 'ok' | 'info' | 'alerta' = 'ok', alInicio = false): HTMLElement {
  contenedor.querySelectorAll(':scope > .aviso-unico').forEach((n) => n.remove());
  const nodo = aviso(texto, tipo);
  nodo.classList.add('aviso-unico');
  if (alInicio) contenedor.prepend(nodo); else contenedor.append(nodo);
  if (tipo === 'ok' && !/contraseña/i.test(texto)) setTimeout(() => nodo.remove(), 5000);
  return nodo;
}

/** Fila corta de una lista de configuración (spec 006 E13). */
export interface FilaFicha { id: string; titulo: string; detalle?: string; apagado?: boolean; grupo?: string }

/**
 * Lista de configuración: fila corta y, al tocarla, su ficha para editar (una abierta a la vez).
 * `ficha` se construye al abrir. Con `buscar` aparece un filtro arriba.
 */
export function listaConFicha<T>(items: T[], op: { fila: (x: T) => FilaFicha; ficha: (x: T) => HTMLElement; buscar?: string; vacio?: string }): HTMLElement {
  const filtro = op.buscar ? el('input', { clase: 'texto', atributos: { type: 'search', placeholder: op.buscar, 'aria-label': op.buscar } }) : null;
  const lista = el('div', { clase: 'lista-fichas' });
  let abierta: { boton: HTMLElement; caja: HTMLElement } | null = null;
  const pintar = () => {
    const q = normalizar(filtro?.value.trim() ?? '');
    const nodos: HTMLElement[] = [];
    let grupo: string | undefined;
    for (const x of items) {
      const f = op.fila(x);
      if (q && !normalizar(`${f.titulo} ${f.detalle ?? ''}`).includes(q)) continue;
      if (f.grupo !== undefined && f.grupo !== grupo) { grupo = f.grupo; nodos.push(el('h3', { clase: 'grupo-fichas' }, f.grupo)); }
      const caja = el('div', { clase: 'ficha', atributos: { hidden: '' } });
      const b = el('button', { clase: `fila-ficha ${f.apagado ? 'apagado' : ''}`, atributos: { type: 'button', 'aria-expanded': 'false', 'data-id': f.id } },
        el('span', { clase: 'textos' }, el('strong', {}, f.titulo), f.detalle ? el('small', {}, f.detalle) : null), el('span', { clase: 'flecha', atributos: { 'aria-hidden': 'true' } }, '›'));
      b.addEventListener('click', () => {
        const yaAbierta = abierta?.boton === b;
        if (abierta) { abierta.caja.hidden = true; abierta.caja.replaceChildren(); abierta.boton.setAttribute('aria-expanded', 'false'); abierta = null; }
        if (yaAbierta) return;
        caja.replaceChildren(op.ficha(x));
        caja.hidden = false;
        b.setAttribute('aria-expanded', 'true');
        abierta = { boton: b, caja };
      });
      nodos.push(el('div', { clase: 'item-ficha' }, b, caja));
    }
    lista.replaceChildren(...(nodos.length ? nodos : [vacio(op.vacio ?? 'No hay nada todavía.')]));
  };
  filtro?.addEventListener('input', pintar);
  pintar();
  return el('section', { clase: 'tarjeta' }, filtro, lista);
}

/** Botones grandes de una sola elección (E2). Sin nada marcado al inicio: la respuesta se elige a propósito. */
export function botonesRadio(etiqueta: string, opciones: Opcion[], alElegir?: (o: Opcion) => void) {
  let elegido: Opcion | null = null;
  const grupo = el('div', { clase: 'opciones-pago', atributos: { role: 'radiogroup', 'aria-label': etiqueta } });
  const pintar = () => grupo.replaceChildren(...opciones.map((o) => el('button', {
    clase: `opcion-pago ${elegido?.valor === o.valor ? 'activo' : ''}`,
    atributos: { type: 'button', role: 'radio', 'aria-checked': String(elegido?.valor === o.valor) },
    al: { click: () => { elegido = o; pintar(); alElegir?.(o); } } }, o.texto)));
  pintar();
  return { raiz: el('div', { clase: 'campo' }, el('p', { clase: 'etiqueta' }, etiqueta), grupo), elegido: () => elegido };
}
