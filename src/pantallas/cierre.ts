// Spec 003 · Cierre en pasos (ronda 9): 1 cuenta productos (solo cantidades), 2 cuenta la plata (a ciegas),
// 3 revisa y envía; luego el resultado light. Lo escrito se guarda en el celular (FR-017).
import { bolsillosSede, catalogo, productosSede } from '../app/catalogo';
import { consultar, enviar } from '../app/envio';
import { fotos } from '../app/fotos';
import {
  areaTexto, aviso, boton, botonConAviso, campoMonto, cargando, el, fila, pesos, tarjeta, titulo, uuid, vacio,
} from '../app/kit';
import { ir } from '../app/rutas';
import { conexion } from '../datos/cliente';
import { crearBorradores } from '../datos/borradores';
import { leerCantidad } from '../ui/planilla';
import { infoApertura } from './turno';

interface Borrador {
  id: string;
  version: number;
  contados: Record<string, number>;
  dinero: Record<string, number>;
  baseDejada: number | null;
  motivoBase: string;
  evidencias: string[];
  confirmadoNegativo: boolean;
}

interface Conteo { turno: string; version: number; estado: string; base_esperada: number; productos: { producto: string; sugerido: number }[] }

export interface ResultadoLight {
  estado: 'cuadro' | 'falta'; falta: number | null; semaforo: 'amarillo' | 'rojo' | null; enviado_en: string; por_otra_persona: boolean;
  base_dejada: number; dinero: { bolsillo: string; valor: number }[]; salidas: number; fiados: number; vendido: { producto: string; unidades: number }[];
}

const borradores = crearBorradores();
const clave = (turno: string) => `cierre:${turno}`;

function leerBorrador(turno: string, version: number): Borrador {
  return borradores.leer<Borrador>(clave(turno)) ?? {
    id: uuid(), version, contados: {}, dinero: {}, baseDejada: null, motivoBase: '', evidencias: [], confirmadoNegativo: false,
  };
}
const guardarBorrador = (turno: string, b: Borrador) => borradores.guardar(clave(turno), b);

async function turnoAbierto(): Promise<{ turno: string; otra: boolean; responsable: string } | null> {
  const info = await infoApertura();
  if (!info.turno_abierto) return null;
  return { turno: info.turno_abierto.id, otra: !info.turno_abierto.es_mio, responsable: info.turno_abierto.responsable_nombre };
}

// ── Pantalla de pasos ──
export async function pantallaCierre(cont: HTMLElement, params: URLSearchParams): Promise<void> {
  cont.replaceChildren(cargando());
  const t = await turnoAbierto();
  if (!t) {
    cont.replaceChildren(titulo('Cierre'), vacio('No hay un turno abierto en esta sede.'), boton('Ver el último resultado', () => ir('resultado'), 'enlace'));
    return;
  }
  const otra = t.otra && (params.get('otra') === '1' || true);
  const pasos = [
    ...(otra ? [['Fotos de evidencia', 'Foto de la plata contada y del inventario.']] : []),
    ['Cuenta los productos', 'Solo escribe lo que cambió.'],
    ['Cuenta la plata', 'Lo que hay en cada bolsillo y la base que dejas.'],
    ['Revisa y envía', 'Al enviar se bloquea y ves el resultado.'],
  ];
  cont.replaceChildren(titulo('Cierre del turno'),
    otra ? aviso(`Vas a cerrar el turno de ${t.responsable}. Quedará marcado "cerrado por otra persona" y la diferencia será de quien abrió.`, 'alerta') : el('span'),
    el('ol', { clase: 'pasos' }, ...pasos.map(([a, b]) => el('li', {}, el('strong', {}, a!), el('span', {}, b!)))),
    boton(borradores.leer(clave(t.turno)) ? 'Seguir con el cierre' : 'Empezar', () => ir(otra ? 'cierre-evidencias' : 'cierre-conteo')));
}

// ── Paso 0 (otra persona): evidencias ──
export async function pantallaEvidencias(cont: HTMLElement): Promise<void> {
  const t = await turnoAbierto();
  if (!t) return ir('cierre');
  const conteo = await consultar<Conteo>('conteo_cierre', { p_turno: t.turno });
  const b = leerBorrador(t.turno, conteo.version);
  const plata = fotos('Foto de la plata contada', { minimo: 1 });
  const inventario = fotos('Foto del inventario', { minimo: 1 });
  const seguir = botonConAviso('Siguiente', async () => {
    plata.validar();
    inventario.validar();
    b.evidencias = [...plata.rutas(), ...inventario.rutas()];
    guardarBorrador(t.turno, b);
    ir('cierre-conteo');
  });
  cont.replaceChildren(titulo('Evidencias', () => ir('cierre')),
    el('p', {}, 'Como el turno no es tuyo, toma una foto de la plata contada y otra del inventario.'),
    tarjeta(plata.raiz), tarjeta(inventario.raiz), seguir.raiz);
}

// ── Paso 1: conteo (solo cantidades) ──
export async function pantallaConteo(cont: HTMLElement): Promise<void> {
  cont.replaceChildren(cargando());
  const t = await turnoAbierto();
  if (!t) return ir('cierre');
  const conteo = await consultar<Conteo>('conteo_cierre', { p_turno: t.turno });
  const b = leerBorrador(t.turno, conteo.version);
  b.version = conteo.version;
  const sugeridos = new Map(conteo.productos.map((p) => [p.producto, p.sugerido]));
  const productos = productosSede().filter((p) => sugeridos.has(p.id));
  const buscador = el('input', { clase: 'texto', atributos: { type: 'search', placeholder: 'Buscar producto…', 'aria-label': 'Buscar producto' } });
  const lista = el('div', { clase: 'lista-conteo' });
  const resumen = el('p', { clase: 'ayuda', atributos: { 'aria-live': 'polite' } });
  const pintarResumen = () => {
    const editados = Object.keys(b.contados).length;
    const vendidas = Object.entries(b.contados).reduce((s, [p, q]) => s + ((sugeridos.get(p) ?? 0) - q), 0);
    resumen.textContent = `${editados} productos contados · ${vendidas} unidades vendidas`;
  };
  const pintar = () => {
    const q = buscador.value.trim().toLowerCase();
    let cat = '';
    const filas: HTMLElement[] = [];
    const visibles = productos.filter((p) => !q || p.nombre.toLowerCase().includes(q));
    visibles.forEach((p) => {
      if (!q && p.categoria !== cat) { cat = p.categoria; filas.push(el('h3', {}, cat)); }
      const habia = sugeridos.get(p.id) ?? 0;
      const vendidas = el('small', { clase: 'vendidas' });
      const input = el('input', { clase: 'cantidad', atributos: { type: 'text', inputmode: 'numeric', enterkeyhint: 'next', 'aria-label': `Quedan de ${p.nombre}`, placeholder: String(habia) } });
      const pintarVenta = () => {
        const v = p.id in b.contados ? habia - b.contados[p.id]! : 0;
        vendidas.textContent = p.id in b.contados ? `Vendidas: ${v}` : 'Sin cambio';
        vendidas.className = `vendidas ${v < 0 ? 'negativa' : ''}`;
      };
      if (p.id in b.contados) input.value = String(b.contados[p.id]);
      input.addEventListener('input', () => {
        const c = leerCantidad(input.value);
        input.value = c === null ? '' : String(c);
        if (c === null) delete b.contados[p.id]; else b.contados[p.id] = c;
        guardarBorrador(t.turno, b);
        pintarVenta();
        pintarResumen();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const todos = [...lista.querySelectorAll<HTMLInputElement>('input.cantidad')];
          todos[todos.indexOf(input) + 1]?.focus();
        }
      });
      pintarVenta();
      filas.push(el('div', { clase: 'linea-conteo' }, el('span', {}, p.nombre, el('small', {}, `Había ${habia}`), vendidas), el('label', { clase: 'quedan' }, 'Quedan', input)));
    });
    lista.replaceChildren(...(filas.length ? filas : [vacio('Sin productos.')]));
  };
  buscador.addEventListener('input', pintar);
  pintar();
  pintarResumen();
  guardarBorrador(t.turno, b);
  // Spec 006 FR-007: el aviso de "hay más de lo que había" sale junto al botón; la pantalla no salta.
  const avisoNeg = el('p', { clase: 'aviso-error', atributos: { role: 'alert', hidden: '' } });
  const siguiente = boton(b.confirmadoNegativo ? 'Sí, está bien · Siguiente: la plata' : 'Siguiente: la plata', () => {
    const negativas = Object.entries(b.contados).filter(([p, q]) => (sugeridos.get(p) ?? 0) - q < 0);
    if (negativas.length && !b.confirmadoNegativo) {
      const nombres = negativas.map(([p]) => catalogo().productos.find((x) => x.id === p)?.nombre).join(', ');
      avisoNeg.textContent = `Hay más de lo que había en: ${nombres}. Revisa el conteo; si está bien, toca el botón otra vez.`;
      avisoNeg.hidden = false;
      siguiente.textContent = 'Sí, está bien · Siguiente: la plata';
      b.confirmadoNegativo = true;
      guardarBorrador(t.turno, b);
      return;
    }
    ir('cierre-dinero');
  });
  cont.replaceChildren(titulo('1 · Cuenta los productos', () => ir('cierre')),
    el('p', {}, 'Escribe cuántos quedan solo en los productos que cambiaron. Los demás quedan "sin cambio".'),
    buscador, lista, resumen,
    avisoNeg, siguiente);
}

// ── Paso 2: la plata (a ciegas) ──
export async function pantallaDinero(cont: HTMLElement): Promise<void> {
  cont.replaceChildren(cargando());
  const t = await turnoAbierto();
  if (!t) return ir('cierre');
  const conteo = await consultar<Conteo>('conteo_cierre', { p_turno: t.turno });
  const b = leerBorrador(t.turno, conteo.version);
  const bolsillos = bolsillosSede();
  const campos = bolsillos.map((bo) => campoMonto({ etiqueta: bo.es_efectivo ? `${bo.nombre} de la venta (sin la base)` : bo.nombre,
    valor: b.dinero[bo.id] ?? null,
    alCambiar: (v) => { if (v === null) delete b.dinero[bo.id]; else b.dinero[bo.id] = v; guardarBorrador(t.turno, b); } }));
  const motivo = areaTexto('¿Por qué dejas una base distinta?');
  motivo.input.value = b.motivoBase;
  motivo.input.addEventListener('input', () => { b.motivoBase = motivo.valor(); guardarBorrador(t.turno, b); });
  const base = campoMonto({ etiqueta: 'Base que dejas para el siguiente turno', valor: b.baseDejada ?? conteo.base_esperada,
    alCambiar: (v) => { b.baseDejada = v; motivo.raiz.hidden = v === conteo.base_esperada; guardarBorrador(t.turno, b); } });
  motivo.raiz.hidden = (b.baseDejada ?? conteo.base_esperada) === conteo.base_esperada;
  cont.replaceChildren(titulo('2 · Cuenta la plata', () => ir('cierre-conteo')),
    el('p', {}, 'Escribe lo que hay en cada bolsillo. La base va aparte.'),
    tarjeta(...campos.map((c) => c.raiz)),
    tarjeta(base.raiz, motivo.raiz),
    boton('Siguiente: revisar', () => {
      b.baseDejada = base.valor() ?? conteo.base_esperada;
      guardarBorrador(t.turno, b);
      ir('cierre-revisar');
    }));
}

// ── Paso 3: revisa y envía ──
export async function pantallaRevisar(cont: HTMLElement): Promise<void> {
  cont.replaceChildren(cargando());
  const t = await turnoAbierto();
  if (!t) return ir('resultado');
  const conteo = await consultar<Conteo>('conteo_cierre', { p_turno: t.turno });
  const b = leerBorrador(t.turno, conteo.version);
  const sugeridos = new Map(conteo.productos.map((p) => [p.producto, p.sugerido]));
  const c = catalogo();
  const { data } = await conexion().from('movimientos').select('id,tipo,valor').eq('turno_id', t.turno);
  const movs = (data ?? []) as { tipo: string; valor: number }[];
  const sumaTipo = (tipos: string[]) => movs.filter((m) => tipos.includes(m.tipo)).reduce((s, m) => s + m.valor, 0);
  const totalDinero = Object.values(b.dinero).reduce((s, v) => s + v, 0);
  const vendidas = Object.entries(b.contados).reduce((s, [p, q]) => s + ((sugeridos.get(p) ?? 0) - q), 0);
  const cambio = conteo.version !== b.version;

  const enviarB = botonConAviso('Enviar cierre', async () => {
    const r = await enviar<ResultadoLight>('enviar_cierre', { p: {
      id: b.id, turno: t.turno, version: b.version,
      lineas: Object.entries(b.contados).map(([producto, contado]) => ({ producto, contado })),
      dinero: Object.entries(b.dinero).map(([bolsillo, valor]) => ({ bolsillo, valor })),
      base_dejada: b.baseDejada ?? conteo.base_esperada, motivo_base: b.motivoBase || null, evidencias: b.evidencias,
    } }, 'Cierre del turno');
    if (r.estado === 'en_cola') {
      cont.replaceChildren(titulo('Cierre'), aviso('Sin señal: el cierre quedó guardado en el celular y se enviará solo cuando vuelva la señal. No cierres la app.', 'alerta'),
        boton('Reintentar ahora', () => ir('cierre-revisar')));
      return;
    }
    borradores.borrar(clave(t.turno));
    mostrarResultado(cont, r.datos);
  });
  cont.replaceChildren(titulo('3 · Revisa y envía', () => ir('cierre-dinero')),
    cambio ? aviso('Se registró algo en el turno mientras contabas. Revisa el conteo antes de enviar.', 'alerta') : el('span'),
    tarjeta(el('h2', {}, 'Productos'), fila('Productos contados', String(Object.keys(b.contados).length)), fila('Unidades vendidas', String(vendidas)),
      boton('Cambiar conteo', () => ir('cierre-conteo'), 'enlace')),
    tarjeta(el('h2', {}, 'Plata'), ...bolsillosSede().map((bo) => fila(bo.nombre, pesos(b.dinero[bo.id] ?? 0))),
      fila('Total', pesos(totalDinero), 'fila total'), fila('Base que dejas', pesos(b.baseDejada ?? conteo.base_esperada)),
      boton('Cambiar plata', () => ir('cierre-dinero'), 'enlace')),
    tarjeta(el('h2', {}, 'Ya registrado en el turno'), el('p', { clase: 'ayuda' }, 'No se puede cambiar aquí.'),
      fila('Salidas', pesos(sumaTipo(['gasto', 'pago_proveedor', 'pago_turno', 'vale', 'incentivo']))),
      fila('Fiados', pesos(sumaTipo(['fiado']))), fila('Ingresos de plata', pesos(sumaTipo(['entrada_base'])))),
    aviso('Al enviar, el cierre queda bloqueado. Solo el dueño puede corregirlo.', 'info'),
    cambio ? boton('Volver a contar', () => { b.version = conteo.version; guardarBorrador(t.turno, b); ir('cierre-conteo'); }) : enviarB.raiz);
  void c;
}

// ── Resultado light (FR-011a) ──
export function mostrarResultado(cont: HTMLElement, r: ResultadoLight): void {
  const cuadro = r.estado === 'cuadro';
  cont.replaceChildren(titulo('Resultado del cierre'),
    el('div', { clase: `resultado ${cuadro ? 'verde' : r.semaforo ?? 'rojo'}`, atributos: { role: 'status' } },
      el('span', { clase: 'icono-resultado', atributos: { 'aria-hidden': 'true' } }, cuadro ? '✓' : '!'),
      el('strong', {}, cuadro ? 'La caja cuadró' : `Falta ${pesos(r.falta)}`),
      cuadro ? null : el('span', {}, 'El dueño fue avisado.')),
    r.por_otra_persona ? aviso('Cerrado por otra persona.') : el('span'),
    tarjeta(el('h2', {}, 'Lo que declaraste'), ...r.dinero.map((d) => fila(d.bolsillo, pesos(d.valor))), fila('Base que dejaste', pesos(r.base_dejada))),
    tarjeta(el('h2', {}, 'Del turno'), fila('Salidas', pesos(r.salidas)), fila('Fiados', pesos(r.fiados))),
    tarjeta(el('h2', {}, 'Vendido'), ...(r.vendido.length ? r.vendido.map((v) => fila(v.producto, String(v.unidades))) : [vacio('Sin ventas registradas.')])),
    boton('Listo', () => ir('turno')));
}

export async function pantallaResultado(cont: HTMLElement): Promise<void> {
  cont.replaceChildren(cargando());
  const { data } = await conexion().from('turnos').select('id').eq('estado', 'cerrado').order('cerrado_en', { ascending: false }).limit(1);
  const turno = (data ?? [])[0] as { id: string } | undefined;
  if (!turno) { cont.replaceChildren(titulo('Resultado'), vacio('Todavía no hay cierres.')); return; }
  try {
    const r = await consultar<ResultadoLight | null>('resultado_cierre', { p_turno: turno.id });
    if (!r) { cont.replaceChildren(titulo('Resultado'), vacio('Todavía no hay cierres.')); return; }
    mostrarResultado(cont, r);
  } catch {
    cont.replaceChildren(titulo('Resultado'), vacio('El último cierre de la sede no es tuyo.'));
  }
}
