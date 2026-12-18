// Spec 002: Gasto, Pago de turno, Vale, Incentivo e Ingreso de plata. Pago mixto por bolsillos (FR-004).
import { bolsillosSede, catalogo, nombreSede, parametro, personasSede, sedeActiva } from '../app/catalogo';
import { consultar, enviar } from '../app/envio';
import { campoFirma } from '../app/firma';
import { textoRecibo, type TipoRecibo } from '../app/recibos';
import { fotos } from '../app/fotos';
import {
  areaTexto, aviso, boton, botonConAviso, botonesRadio, campo, campoMonto, el, interruptor, mosaicos, pesos, selector, tarjeta, titulo, uuid,
  type CampoMonto, type Opcion,
} from '../app/kit';
import { avisarGuardado, ir } from '../app/rutas';
import { conexion } from '../datos/cliente';

/** ¿De qué bolsillo salió la plata? Por defecto uno solo (Efectivo ya elegido); con un enlace para
 * repartir entre varios (R13-5). pagos() devuelve [{bolsillo, valor}] que suman el total. */
export function pagosMixtos(titulo: string, bolsillos = bolsillosSede(), alCambiar?: () => void) {
  let total = 0;
  let varios = false;
  let uno = bolsillos[0]?.id ?? '';
  const campos = new Map<string, CampoMonto>();
  const resumen = el('p', { clase: 'resumen-pagos', atributos: { 'aria-live': 'polite' } });
  const pintarResumen = () => {
    const suma = [...campos.values()].reduce((s, c) => s + (c.valor() ?? 0), 0);
    const dif = total - suma;
    resumen.textContent = !varios || dif === 0 ? '' : dif > 0 ? `Falta repartir ${pesos(dif)}` : `Te pasaste ${pesos(-dif)}`;
    resumen.className = `resumen-pagos ${varios && dif !== 0 ? 'mal' : ''}`;
    alCambiar?.();
  };
  for (const b of bolsillos) campos.set(b.id, campoMonto({ etiqueta: b.nombre, alCambiar: pintarResumen }));
  const chips = el('div', { clase: 'chips grandes', atributos: { role: 'radiogroup', 'aria-label': titulo } });
  const pintarChips = () => chips.replaceChildren(...bolsillos.map((b) => el('button', {
    clase: `chip ${b.id === uno ? 'activo' : ''}`, atributos: { type: 'button', role: 'radio', 'aria-checked': String(b.id === uno) },
    al: { click: () => { uno = b.id; pintarChips(); alCambiar?.(); } } }, b.nombre)));
  pintarChips();
  const rejilla = el('div', { clase: 'rejilla-pagos', atributos: { hidden: '' } }, ...[...campos.values()].map((c) => c.raiz));
  const alternar = el('button', { clase: 'enlace mini', atributos: { type: 'button' } }, 'Repartir entre varios bolsillos');
  alternar.addEventListener('click', () => {
    varios = !varios;
    rejilla.hidden = !varios;
    chips.hidden = varios;
    alternar.textContent = varios ? 'Pagar con un solo bolsillo' : 'Repartir entre varios bolsillos';
    if (varios) for (const [id, c] of campos) c.fijar(id === uno ? (total || null) : null);
    pintarResumen();
  });
  return {
    raiz: el('fieldset', { clase: 'pagos' }, el('legend', {}, titulo), chips, rejilla, resumen, alternar),
    fijarTotal(v: number | null) { total = v ?? 0; pintarResumen(); },
    pagos: () => varios
      ? [...campos].map(([bolsillo, c]) => ({ bolsillo, valor: c.valor() ?? 0 })).filter((p) => p.valor > 0)
      : total > 0 && uno ? [{ bolsillo: uno, valor: total }] : [],
  };
}

/** Las 4 categorías más usadas en la sede (ronda 10) */
async function categoriasFrecuentes(): Promise<string[]> {
  const { data } = await conexion().from('movimientos').select('categoria_salida_id')
    .eq('sede_id', sedeActiva()).eq('tipo', 'gasto').order('creado_en', { ascending: false }).limit(200);
  const cuenta = new Map<string, number>();
  for (const r of (data ?? []) as { categoria_salida_id: string | null }[]) {
    if (r.categoria_salida_id) cuenta.set(r.categoria_salida_id, (cuenta.get(r.categoria_salida_id) ?? 0) + 1);
  }
  return [...cuenta].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

const volverTurno = () => ir('turno');

// ── Gasto ──
export async function pantallaGasto(cont: HTMLElement, params: URLSearchParams): Promise<void> {
  const turno = params.get('turno')!;
  const c = catalogo();
  const grupos = new Map(c.grupos.map((g) => [g.id, g.nombre]));
  const orden = new Map(c.grupos.map((g) => [g.id, g.orden]));
  const opciones: Opcion[] = c.categoriasSalida
    .filter((x) => !x.archivada && !['compra', 'pago_turno', 'vale', 'incentivo', 'pago_proveedor'].includes(x.rol_sistema ?? ''))
    .sort((a, b) => (orden.get(a.grupo_id) ?? 99) - (orden.get(b.grupo_id) ?? 99))
    .map((x) => ({ valor: x.id, texto: x.nombre, detalle: grupos.get(x.grupo_id) }));
  const frecuentes = await categoriasFrecuentes().catch(() => []);
  const concepto = areaTexto('Concepto', 'Ej.: 2 bolsas de hielo');
  const conceptoObligatorio = el('span', { clase: 'ayuda', atributos: { hidden: '' } }, 'En esta categoría el concepto es obligatorio.');
  let saleDeBase = false;
  const categoria = mosaicos('Categoría', opciones, frecuentes, {
    alElegir: (o) => {
      const cs = c.categoriasSalida.find((x) => x.id === o.valor);
      conceptoObligatorio.hidden = !cs?.exige_concepto;
      base.raiz.hidden = cs?.rol_sistema !== 'retiro_dueno';
    },
  });
  const pagos = pagosMixtos('¿De dónde salió la plata?');
  const valor = campoMonto({ etiqueta: 'Valor', alCambiar: (v) => pagos.fijarTotal(v) });
  const base = interruptor('Sale de la base', false, (v) => { saleDeBase = v; pagos.raiz.hidden = v; });
  base.raiz.hidden = true;
  const foto = fotos('Foto del recibo', { minimo: 1 });
  const id = uuid();
  const guardar = botonConAviso('Guardar gasto', async () => {
    if (!categoria.valor()) throw new Error('FALTA_CATEGORIA');
    if (!valor.valor()) throw new Error('VALOR_INVALIDO');
    foto.validar();
    const u = foto.ubicacion();
    const r = await enviar('registrar_movimiento', { p: { id, turno, tipo: 'gasto', categoria: categoria.valor(), valor: valor.valor(),
      concepto: concepto.valor(), sale_de_base: saleDeBase, pagos: saleDeBase ? [] : pagos.pagos(), fotos: foto.rutas(),
      lat: u?.lat, lon: u?.lon, precision: u?.precision, hora_celular: new Date().toISOString() } },
      `Gasto ${categoria.elegido()?.texto ?? ''} ${pesos(valor.valor())}`);
    avisarGuardado(r.estado, `Gasto de ${pesos(valor.valor())} guardado.`, id);
    volverTurno();
  });
  cont.replaceChildren(titulo('Gasto', volverTurno),
    tarjeta(categoria.raiz), tarjeta(valor.raiz, concepto.raiz, conceptoObligatorio, base.raiz),
    tarjeta(pagos.raiz), tarjeta(foto.raiz), guardar.raiz);
}

// ── Pago de turno (FR-006) ──
/** Firma visible solo cuando la plata sale de un bolsillo de efectivo (rondas 18-19). */
function firmaSiEfectivo(pagos: () => { bolsillo: string; valor: number }[], nombre: () => string, valor: () => number) {
  const c = catalogo();
  const firma = campoFirma('Firma de quien recibe la plata');
  const caja = tarjeta(firma.raiz);
  const esEfectivo = () => pagos().some((x) => c.bolsillos.find((b) => b.id === x.bolsillo)?.es_efectivo);
  const pintar = () => {
    caja.hidden = !esEfectivo();
    firma.raiz.querySelector('label')!.textContent = `${nombre()}: firma que recibiste ${pesos(valor())}`;
  };
  return {
    caja, pintar,
    /** Valida y guarda la firma si hace falta; devuelve las rutas para `fotos`. */
    async rutas(): Promise<string[]> {
      if (!esEfectivo()) return [];
      if (!firma.firmado()) throw new Error('FALTA_FIRMA');
      return [await firma.guardar()];
    },
  };
}

const mediosDe = (pagos: { bolsillo: string }[]) =>
  pagos.map((x) => catalogo().bolsillos.find((b) => b.id === x.bolsillo)?.nombre).filter(Boolean).join(' y ');

/** Pago de turno y vale: misma pantalla con firma en efectivo y recibo por WhatsApp al guardar. */
function pantallaPagoPersona(cont: HTMLElement, params: URLSearchParams, tipo: TipoRecibo): void {
  const turno = params.get('turno')!;
  const esVale = tipo === 'vale';
  const defecto = Number(parametro('valor_turno_defecto', 60000));
  const personas = personasSede();
  const nombreDe = () => personas.find((x) => x.id === persona.valor())?.nombre.split(' ')[0] ?? 'Quien recibe';
  const pagos = pagosMixtos('¿De dónde salió la plata?', undefined, () => firma.pintar());
  const valor = campoMonto({ etiqueta: 'Valor', alCambiar: (v) => { pagos.fijarTotal(v); firma.pintar(); } });
  const firma = firmaSiEfectivo(() => pagos.pagos(), nombreDe, () => valor.valor() ?? 0);
  const persona = selector('¿A quién?', personas.map((p) => ({ valor: p.id, texto: p.nombre })));
  persona.select.addEventListener('change', () => {
    if (!esVale) {
      const v = personas.find((x) => x.id === persona.valor())?.valor_turno ?? defecto;
      valor.fijar(v);
      pagos.fijarTotal(v);
    }
    firma.pintar();
  });
  const concepto = esVale ? areaTexto('Motivo (opcional)') : null;
  const id = uuid();
  const nombreTipo = esVale ? 'Vale' : 'Pago de turno';
  const guardar = botonConAviso(esVale ? 'Guardar vale' : 'Guardar pago de turno', async () => {
    if (!persona.valor()) throw new Error('FALTA_PERSONA');
    if (!valor.valor()) throw new Error('VALOR_INVALIDO');
    const rutas = await firma.rutas();
    const r = await enviar('registrar_movimiento', { p: { id, turno, tipo, persona: persona.valor(), valor: valor.valor(),
      concepto: concepto?.valor(), pagos: pagos.pagos(), fotos: rutas } }, `${nombreTipo} ${pesos(valor.valor())}`);
    const p = personas.find((x) => x.id === persona.valor())!;
    pantallaRecibo(cont, { tipo, movimiento: id, enviado: r.estado === 'enviado', persona: p, valor: valor.valor()!, medios: mediosDe(pagos.pagos()) });
  });
  firma.pintar();
  cont.replaceChildren(titulo(nombreTipo, volverTurno),
    esVale ? aviso('El vale queda pendiente hasta que el dueño lo apruebe.') : el('span'),
    tarjeta(persona.raiz, valor.raiz, ...(concepto ? [concepto.raiz] : [])), tarjeta(pagos.raiz), firma.caja, guardar.raiz);
}

export function pantallaPagoTurno(cont: HTMLElement, params: URLSearchParams): void {
  pantallaPagoPersona(cont, params, 'pago_turno');
}

/** Después de guardar (o desde "sin recibo"): recibo por WhatsApp para quien recibió la plata. */
export function pantallaRecibo(cont: HTMLElement, d: { tipo: TipoRecibo; movimiento: string; enviado: boolean;
  persona: { id: string; nombre: string; celular: string | null }; valor: number; medios: string; fecha?: string;
  /** Fiado: quien recibe es un cliente (su celular se guarda en Clientes) y el detalle es lo que llevó. */
  cliente?: boolean; detalle?: string }): void {
  const c = catalogo();
  const nd = c.personas.find((x) => x.perfil === 'dueno')?.nombre.split(' ')[0];
  const primer = d.persona.nombre.split(' ')[0] ?? d.persona.nombre;
  const texto = textoRecibo(d.tipo, {
    nombre: primer, valor: pesos(d.valor), sede: nombreSede(sedeActiva()), medio: d.medios || 'Efectivo',
    fecha: new Date(d.fecha ?? Date.now()).toLocaleDateString('es-CO', { day: 'numeric', month: 'long' }),
    dueno: nd ? `a ${nd}` : 'al dueño', detalle: d.detalle ?? '',
  });
  const celular = campo(`Celular de ${primer}`, { modo: 'tel', valor: d.persona.celular ?? '' });
  const listo = el('div', { atributos: { hidden: '' } }, aviso('Si ya enviaste el mensaje en WhatsApp, vuelve al turno.', 'ok'));
  // Enlace real (no window.open después de esperar): Safari bloquea las ventanas abiertas tarde.
  const error = el('p', { clase: 'aviso-error', atributos: { role: 'alert', hidden: '' } });
  const abrir = el('a', { clase: 'boton whatsapp', atributos: { target: '_blank', rel: 'noopener' } }, 'Enviar recibo por WhatsApp');
  const numero = () => { const n = celular.valor().replace(/\D/g, ''); return n.length === 10 ? `57${n}` : n; };
  const actualizar = () => { abrir.setAttribute('href', `https://wa.me/${numero()}?text=${encodeURIComponent(texto)}`); };
  celular.input.addEventListener('input', actualizar);
  actualizar();
  abrir.addEventListener('click', (e) => {
    const limpio = celular.valor().replace(/\D/g, '');
    error.hidden = true;
    if (limpio.length < 7) { e.preventDefault(); error.textContent = 'Escribe el celular de la persona.'; error.hidden = false; return; }
    if (limpio !== (d.persona.celular ?? '').replace(/\D/g, '')) {
      d.persona.celular = limpio;
      void (d.cliente
        ? consultar('guardar_celular_cliente', { p_cliente: d.persona.id, p_celular: limpio })
        : consultar('guardar_celular', { p_persona: d.persona.id, p_celular: limpio })).catch(() => undefined);
    }
    if (d.enviado) void consultar('marcar_recibo', { p_movimiento: d.movimiento }).catch(() => undefined);
    listo.hidden = false;
  });
  const queFue = d.tipo === 'vale' ? 'Vale' : d.tipo === 'fiado' ? 'Fiado' : 'Pago de turno';
  const pendiente = (d.tipo === 'vale' || d.tipo === 'fiado') && !d.fecha;
  cont.replaceChildren(titulo(d.fecha ? `Recibo del ${queFue.toLowerCase()}` : `${queFue} guardado`, volverTurno),
    aviso(`${queFue} de ${pesos(d.valor)} para ${d.persona.nombre}.${pendiente ? ' Queda pendiente de aprobación del dueño.' : ''}`, 'ok'),
    tarjeta(el('h2', {}, 'Recibo por WhatsApp'), el('p', { clase: 'ayuda' }, d.cliente
      ? 'Así el cliente sabe exactamente lo que quedó debiendo. El dueño ve si se envió.'
      : 'Así la persona confirma que recibió la plata. El dueño ve si se envió.'),
      el('p', { clase: 'vista-mensaje' }, texto), celular.raiz, error, abrir, listo),
    boton('Volver al turno', volverTurno, 'boton secundario'));
}

// ── Vale: queda pendiente de aprobación (FR-007); firma en efectivo y recibo por WhatsApp (ronda 19) ──
export function pantallaVale(cont: HTMLElement, params: URLSearchParams): void {
  pantallaPagoPersona(cont, params, 'vale');
}

// ── Incentivo (FR-005b): empleado de la lista y foto del combo ──
export function pantallaIncentivo(cont: HTMLElement, params: URLSearchParams): void {
  const turno = params.get('turno')!;
  const personas = personasSede();
  const pagos = pagosMixtos('¿De dónde salió la plata?');
  const valor = campoMonto({ etiqueta: 'Valor', alCambiar: (v) => pagos.fijarTotal(v) });
  const persona = selector('¿Para quién?', personas.map((p) => ({ valor: p.id, texto: p.nombre })));
  const concepto = areaTexto('Combo o motivo', 'Ej.: combo de 3 cervezas por meta de ventas');
  const foto = fotos('Foto del combo', { minimo: 1 });
  const id = uuid();
  const guardar = botonConAviso('Guardar incentivo', async () => {
    if (!persona.valor()) throw new Error('FALTA_PERSONA');
    if (!valor.valor()) throw new Error('VALOR_INVALIDO');
    foto.validar();
    const u = foto.ubicacion();
    const r = await enviar('registrar_movimiento', { p: { id, turno, tipo: 'incentivo', persona: persona.valor(), valor: valor.valor(), concepto: concepto.valor(),
      pagos: pagos.pagos(), fotos: foto.rutas(), lat: u?.lat, lon: u?.lon, precision: u?.precision } }, `Incentivo ${pesos(valor.valor())}`);
    avisarGuardado(r.estado, `Incentivo de ${pesos(valor.valor())} guardado.`, id);
    volverTurno();
  });
  cont.replaceChildren(titulo('Incentivo', volverTurno), tarjeta(persona.raiz, concepto.raiz, valor.raiz), tarjeta(pagos.raiz), tarjeta(foto.raiz), guardar.raiz);
}

// ── Ingreso de plata (H6): ¿va a la base? Origen con botones que configura el dueño (006 FR-003) ──
export function pantallaIngreso(cont: HTMLElement, params: URLSearchParams): void {
  const turno = params.get('turno')!;
  const origenes = catalogo().categoriasIngreso.filter((x) => !x.archivada).sort((a, b) => a.orden - b.orden);
  let vaABase = true;
  const pagos = pagosMixtos('¿A qué bolsillo entró?');
  pagos.raiz.hidden = true;
  const valor = campoMonto({ etiqueta: 'Valor', alCambiar: (v) => pagos.fijarTotal(v) });
  const concepto = areaTexto('Nota (opcional)', 'Ej.: sencillo en billetes de $2.000');
  const pintarNota = (exige: boolean) => { concepto.raiz.querySelector('label')!.textContent = exige ? 'Nota (obligatoria para este origen)' : 'Nota (opcional)'; };
  const origen = botonesRadio('¿De dónde viene la plata?', origenes.map((o) => ({ valor: o.id, texto: o.nombre })),
    (o) => pintarNota(!!origenes.find((x) => x.id === o.valor)?.exige_concepto));
  const base = interruptor('Va a la base', true, (v) => { vaABase = v; pagos.raiz.hidden = v; });
  const foto = fotos('Foto (opcional)');
  const id = uuid();
  const guardar = botonConAviso('Guardar ingreso', async () => {
    if (!valor.valor()) throw new Error('VALOR_INVALIDO');
    const o = origenes.find((x) => x.id === origen.elegido()?.valor);
    if (origenes.length && !o) throw new Error('FALTA_ORIGEN');
    if ((!o || o.exige_concepto) && !concepto.valor()) throw new Error('FALTA_CONCEPTO');
    const r = await enviar('registrar_movimiento', { p: { id, turno, tipo: 'entrada_base', valor: valor.valor(), origen: o?.id, concepto: concepto.valor(),
      va_a_base: vaABase, pagos: vaABase ? [] : pagos.pagos(), fotos: foto.rutas() } }, `Ingreso de plata ${pesos(valor.valor())}`);
    avisarGuardado(r.estado, `Ingreso de ${pesos(valor.valor())} guardado.`, id);
    volverTurno();
  });
  if (!origenes.length) pintarNota(true);
  cont.replaceChildren(titulo('Ingreso de plata', volverTurno),
    el('p', {}, 'Plata que entra a la caja y no es venta.'),
    tarjeta(valor.raiz, origenes.length ? origen.raiz : el('span'), concepto.raiz, base.raiz), tarjeta(pagos.raiz), tarjeta(foto.raiz), guardar.raiz);
}
