// Spec 002: Gasto, Pago de turno, Vale, Incentivo e Ingreso de plata. Pago mixto por bolsillos (FR-004).
import { bolsillosSede, catalogo, nombreSede, parametro, personasSede, sedeActiva } from '../app/catalogo';
import { consultar, enviar } from '../app/envio';
import { campoFirma } from '../app/firma';
import { fotos } from '../app/fotos';
import {
  areaTexto, aviso, boton, botonConAviso, campo, campoMonto, el, interruptor, mosaicos, pesos, selector, tarjeta, titulo, uuid,
  type CampoMonto, type Opcion,
} from '../app/kit';
import { ir } from '../app/rutas';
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
    await enviar('registrar_movimiento', { p: { id, turno, tipo: 'gasto', categoria: categoria.valor(), valor: valor.valor(),
      concepto: concepto.valor(), sale_de_base: saleDeBase, pagos: saleDeBase ? [] : pagos.pagos(), fotos: foto.rutas(),
      lat: u?.lat, lon: u?.lon, precision: u?.precision, hora_celular: new Date().toISOString() } },
      `Gasto ${categoria.elegido()?.texto ?? ''} ${pesos(valor.valor())}`);
    volverTurno();
  });
  cont.replaceChildren(titulo('Gasto', volverTurno),
    tarjeta(categoria.raiz), tarjeta(valor.raiz, concepto.raiz, conceptoObligatorio, base.raiz),
    tarjeta(pagos.raiz), tarjeta(foto.raiz), guardar.raiz);
}

// ── Pago de turno (FR-006) ──
export function pantallaPagoTurno(cont: HTMLElement, params: URLSearchParams): void {
  // Ronda 18: sin foto. En efectivo firma quien recibe; al guardar se le envía el recibo por WhatsApp.
  const turno = params.get('turno')!;
  const c = catalogo();
  const defecto = Number(parametro('valor_turno_defecto', 60000));
  const personas = personasSede();
  const esEfectivo = () => pagos.pagos().some((x) => c.bolsillos.find((b) => b.id === x.bolsillo)?.es_efectivo);
  const nombreDe = () => personas.find((x) => x.id === persona.valor())?.nombre.split(' ')[0] ?? 'quien recibe';
  const firma = campoFirma('Firma de quien recibe la plata');
  const cajaFirma = tarjeta(firma.raiz);
  const pintarFirma = () => {
    cajaFirma.hidden = !esEfectivo();
    firma.raiz.querySelector('label')!.textContent = `${nombreDe()}: firma que recibiste ${pesos(valor.valor() ?? 0)}`;
  };
  const pagos = pagosMixtos('¿De dónde salió la plata?', undefined, () => pintarFirma());
  const valor = campoMonto({ etiqueta: 'Valor', alCambiar: (v) => pagos.fijarTotal(v) });
  const persona = selector('¿A quién?', personas.map((p) => ({ valor: p.id, texto: p.nombre })));
  persona.select.addEventListener('change', () => {
    const p = personas.find((x) => x.id === persona.valor());
    const v = p?.valor_turno ?? defecto;
    valor.fijar(v);
    pagos.fijarTotal(v);
  });
  const id = uuid();
  const guardar = botonConAviso('Guardar pago de turno', async () => {
    if (!persona.valor()) throw new Error('FALTA_PERSONA');
    if (!valor.valor()) throw new Error('VALOR_INVALIDO');
    const efectivo = esEfectivo();
    if (efectivo && !firma.firmado()) throw new Error('FALTA_FIRMA');
    const rutas = efectivo ? [await firma.guardar()] : [];
    const r = await enviar('registrar_movimiento', { p: { id, turno, tipo: 'pago_turno', persona: persona.valor(), valor: valor.valor(),
      pagos: pagos.pagos(), fotos: rutas } }, `Pago de turno ${pesos(valor.valor())}`);
    const p = personas.find((x) => x.id === persona.valor())!;
    const medios = pagos.pagos().map((x) => c.bolsillos.find((b) => b.id === x.bolsillo)?.nombre).filter(Boolean).join(' y ');
    pantallaRecibo(cont, { movimiento: id, enviado: r.estado === 'enviado', persona: p, valor: valor.valor()!, medios });
  });
  pintarFirma();
  cont.replaceChildren(titulo('Pago de turno', volverTurno), tarjeta(persona.raiz, valor.raiz), tarjeta(pagos.raiz), cajaFirma, guardar.raiz);
}

/** Después de guardar: recibo por WhatsApp para quien recibió el pago (ronda 18). */
export function pantallaRecibo(cont: HTMLElement, d: { movimiento: string; enviado: boolean; persona: { id: string; nombre: string; celular: string | null }; valor: number; medios: string; fecha?: string }): void {
  const c = catalogo();
  const nd = c.personas.find((x) => x.perfil === 'dueno')?.nombre.split(' ')[0];
  const dueno = nd ? `a ${nd}` : 'al dueño';
  const hoy = new Date(d.fecha ?? Date.now()).toLocaleDateString('es-CO', { day: 'numeric', month: 'long' });
  const texto = `Hola ${d.persona.nombre.split(' ')[0]}, te pagamos ${pesos(d.valor)} por tu turno del ${hoy} en ${nombreSede(sedeActiva())}`
    + `${d.medios ? ` (${d.medios})` : ''}. Si algo no está bien, avísale ${dueno}. Gracias.`;
  const celular = campo(`Celular de ${d.persona.nombre.split(' ')[0]}`, { modo: 'tel', valor: d.persona.celular ?? '' });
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
      void consultar('guardar_celular', { p_persona: d.persona.id, p_celular: limpio }).catch(() => undefined);
    }
    if (d.enviado) void consultar('marcar_recibo', { p_movimiento: d.movimiento }).catch(() => undefined);
    listo.hidden = false;
  });
  cont.replaceChildren(titulo(d.fecha ? 'Recibo del pago' : 'Pago guardado', volverTurno),
    aviso(`Pago de turno de ${pesos(d.valor)} para ${d.persona.nombre}.`, 'ok'),
    tarjeta(el('h2', {}, 'Recibo por WhatsApp'), el('p', { clase: 'ayuda' }, 'Así la persona confirma que recibió la plata. El dueño ve si se envió.'),
      el('p', { clase: 'vista-mensaje' }, texto), celular.raiz, error, abrir, listo),
    boton('Volver al turno', volverTurno, 'boton secundario'));
}

// ── Vale (queda pendiente de aprobación, FR-007) ──
export function pantallaVale(cont: HTMLElement, params: URLSearchParams): void {
  const turno = params.get('turno')!;
  const personas = personasSede();
  const pagos = pagosMixtos('¿De dónde salió la plata?');
  const valor = campoMonto({ etiqueta: 'Valor', alCambiar: (v) => pagos.fijarTotal(v) });
  const persona = selector('¿A quién?', personas.map((p) => ({ valor: p.id, texto: p.nombre })));
  const concepto = areaTexto('Motivo (opcional)');
  const foto = fotos('Foto del vale firmado', { minimo: 1 });
  const id = uuid();
  const guardar = botonConAviso('Guardar vale', async () => {
    if (!persona.valor()) throw new Error('FALTA_PERSONA');
    if (!valor.valor()) throw new Error('VALOR_INVALIDO');
    foto.validar();
    const u = foto.ubicacion();
    await enviar('registrar_movimiento', { p: { id, turno, tipo: 'vale', persona: persona.valor(), valor: valor.valor(), concepto: concepto.valor(),
      pagos: pagos.pagos(), fotos: foto.rutas(), lat: u?.lat, lon: u?.lon, precision: u?.precision } }, `Vale ${pesos(valor.valor())}`);
    volverTurno();
  });
  cont.replaceChildren(titulo('Vale', volverTurno), aviso('El vale queda pendiente hasta que el dueño lo apruebe.'),
    tarjeta(persona.raiz, valor.raiz, concepto.raiz), tarjeta(pagos.raiz), tarjeta(foto.raiz), guardar.raiz);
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
    await enviar('registrar_movimiento', { p: { id, turno, tipo: 'incentivo', persona: persona.valor(), valor: valor.valor(), concepto: concepto.valor(),
      pagos: pagos.pagos(), fotos: foto.rutas(), lat: u?.lat, lon: u?.lon, precision: u?.precision } }, `Incentivo ${pesos(valor.valor())}`);
    volverTurno();
  });
  cont.replaceChildren(titulo('Incentivo', volverTurno), tarjeta(persona.raiz, concepto.raiz, valor.raiz), tarjeta(pagos.raiz), tarjeta(foto.raiz), guardar.raiz);
}

// ── Ingreso de plata (H6): ¿va a la base? ──
export function pantallaIngreso(cont: HTMLElement, params: URLSearchParams): void {
  const turno = params.get('turno')!;
  let vaABase = true;
  const pagos = pagosMixtos('¿A qué bolsillo entró?');
  pagos.raiz.hidden = true;
  const valor = campoMonto({ etiqueta: 'Valor', alCambiar: (v) => pagos.fijarTotal(v) });
  const concepto = areaTexto('¿De dónde viene?', 'Ej.: el dueño trajo sencillo');
  const base = interruptor('Va a la base', true, (v) => { vaABase = v; pagos.raiz.hidden = v; });
  const foto = fotos('Foto (opcional)');
  const id = uuid();
  const guardar = botonConAviso('Guardar ingreso', async () => {
    if (!valor.valor()) throw new Error('VALOR_INVALIDO');
    if (!concepto.valor()) throw new Error('FALTA_CONCEPTO');
    await enviar('registrar_movimiento', { p: { id, turno, tipo: 'entrada_base', valor: valor.valor(), concepto: concepto.valor(),
      va_a_base: vaABase, pagos: vaABase ? [] : pagos.pagos(), fotos: foto.rutas() } }, `Ingreso de plata ${pesos(valor.valor())}`);
    volverTurno();
  });
  cont.replaceChildren(titulo('Ingreso de plata', volverTurno),
    el('p', {}, 'Plata que entra a la caja y no es venta.'),
    tarjeta(valor.raiz, concepto.raiz, base.raiz), tarjeta(pagos.raiz), tarjeta(foto.raiz), guardar.raiz);
}
