// Spec 005/006 · Menú Más, parámetros y mensajes de WhatsApp. Las listas con ficha están en fichas.ts.
import { botonesCambiarBar } from '../../app/bares';
import { cargarCatalogo, catalogo, nombreSede, sedeActiva } from '../../app/catalogo';
import { mensajeError } from '../../app/errores';
import {
  areaTexto, aviso, avisoUnico, boton, botonConAviso, campo, campoMonto, el, pesos, tarjeta, titulo,
} from '../../app/kit';
import { ESPACIOS, MENSAJES, llenar, type TipoRecibo } from '../../app/recibos';
import { ir } from '../../app/rutas';
import { bloquear, exigirYo, salirDelTodo } from '../../app/sesion';
import { conexion } from '../../datos/cliente';

const volverMas = () => ir('mas');

export function pantallaMas(cont: HTMLElement): void {
  const items: [string, string][] = [
    ['turno', 'Operar un turno (abrir, registrar, cerrar)'],
    ['config-personas', 'Personas y usuarios'],
    ['config-clientes', 'Clientes (fiado)'],
    ['config-proveedores', 'Proveedores'],
    ['config-productos', 'Productos y precios por sede'],
    ['config-categorias', 'Categorías de gastos'],
    ['config-origenes', 'Orígenes del ingreso de plata'],
    ['config-bolsillos', 'Bolsillos'],
    ['config-parametros', 'Parámetros (semáforo, fiados, turnos)'],
    ['config-mensajes', 'Mensajes de WhatsApp (recibos)'],
    ['stock', 'Stock de la sede'],
  ];
  cont.replaceChildren(titulo('Más'),
    el('div', { clase: 'menu' }, ...items.map(([r, t]) => el('a', { clase: 'item-menu', atributos: { href: `#/${r}` } }, t))),
    ...botonesCambiarBar(),
    boton('Salir', () => bloquear('salida'), 'boton secundario'),
    boton('Salir y olvidar este celular', () => salirDelTodo(), 'enlace discreto'));
}

// ── Parámetros (nada quemado) ──
const PARAMETROS: [string, string, 'pesos' | 'numero'][] = [
  ['umbral_semaforo', 'Umbral del semáforo amarillo', 'pesos'],
  ['valor_turno_defecto', 'Valor del turno por defecto', 'pesos'],
  ['cupo_fiado_defecto', 'Cupo de fiado por cliente', 'pesos'],
  ['plazo_fiado_dias', 'Días para pagar un fiado', 'numero'],
  ['aviso_cambio_costo_pct', 'Avisar si el costo cambia más de (%)', 'numero'],
  ['minutos_inactividad', 'Minutos sin uso para pedir PIN', 'numero'],
];

export function pantallaParametros(cont: HTMLElement): void {
  const c = catalogo();
  const neg = exigirYo().negocio;
  cont.replaceChildren(titulo('Parámetros', volverMas), el('p', {}, 'Valen para todo el negocio.'),
    ...PARAMETROS.map(([clave, etiqueta, tipo]) => {
      const actual = c.parametros.find((p) => p.clave === clave && p.sede_id === null);
      const valor = Number(actual?.valor ?? 0);
      const control = tipo === 'pesos' ? campoMonto({ etiqueta, valor }) : null;
      const num = tipo === 'numero' ? campo(etiqueta, { valor: String(valor), modo: 'numeric' }) : null;
      const caja = tarjeta(control?.raiz ?? num!.raiz);
      caja.append(boton('Guardar', async () => {
        const v = control ? control.valor() : Number(num!.valor());
        if (v === null || Number.isNaN(v)) return;
        const { error } = await conexion().from('parametros').upsert({ negocio_id: neg, sede_id: null, clave, valor: v }, { onConflict: 'negocio_id,sede_id,clave' });
        if (error) { avisoUnico(caja, mensajeError(error), 'alerta'); return; }
        await cargarCatalogo();
        avisoUnico(caja, '✓ Guardado.', 'ok');
      }, 'enlace mini'));
      return caja;
    }));
}

// ── Mensajes de WhatsApp (ronda 19): un texto por negocio para cada recibo ──
export function pantallaMensajes(cont: HTMLElement): void {
  const c = catalogo();
  const neg = exigirYo().negocio;
  const ejemplo: Record<string, string> = {
    nombre: 'Paola', valor: pesos(60000), fecha: '18 de diciembre', sede: nombreSede(sedeActiva()) || 'Terreros', medio: 'Efectivo',
    dueno: `a ${c.personas.find((x) => x.perfil === 'dueno')?.nombre.split(' ')[0] ?? 'Oscar'}`, detalle: '2 Poker, 1 Aguila',
  };
  const caja = (tipo: TipoRecibo) => {
    const m = MENSAJES[tipo];
    const guardado = c.parametros.find((p) => p.clave === m.clave && p.sede_id === null)?.valor;
    const area = areaTexto('Texto del mensaje');
    area.input.rows = 5;
    area.input.value = typeof guardado === 'string' && guardado.trim() ? guardado : m.original;
    const vista = el('p', { clase: 'vista-mensaje' });
    const pintar = () => { vista.textContent = llenar(area.input.value, ejemplo); };
    area.input.addEventListener('input', pintar);
    pintar();
    const espacios = el('div', { clase: 'chips' }, ...ESPACIOS.map(([k, ayuda]) => el('button', {
      clase: 'chip', atributos: { type: 'button', title: ayuda, 'aria-label': `Insertar ${k}: ${ayuda}` },
      al: { click: () => {
        const i = area.input.selectionStart ?? area.input.value.length;
        area.input.setRangeText(k, i, area.input.selectionEnd ?? i, 'end');
        area.input.focus();
        pintar();
      } } }, k)));
    const guardar = botonConAviso('Guardar mensaje', async () => {
      const texto = area.input.value.trim();
      if (!texto) throw new Error('Escribe el mensaje.');
      const { error } = await conexion().from('parametros').upsert({ negocio_id: neg, sede_id: null, clave: m.clave, valor: texto }, { onConflict: 'negocio_id,sede_id,clave' });
      if (error) throw error;
      await cargarCatalogo();
      listo.hidden = false;
      setTimeout(() => { listo.hidden = true; }, 4000);
    });
    const listo = el('div', { atributos: { hidden: '' } }, aviso('Guardado. Los próximos recibos usan este texto.', 'ok'));
    return tarjeta(el('h2', {}, m.titulo), area.raiz,
      el('p', { clase: 'ayuda' }, 'Toca una palabra para ponerla donde está el cursor; la app la cambia por el dato real.'), espacios,
      el('p', { clase: 'etiqueta' }, 'Así le llega (ejemplo):'), vista, guardar.raiz, listo,
      boton('Volver al texto original', () => { area.input.value = m.original; pintar(); }, 'enlace mini'));
  };
  cont.replaceChildren(titulo('Mensajes de WhatsApp', volverMas),
    el('p', {}, 'Valen para todo el negocio. La administradora los envía después de un pago de turno, un vale o un fiado; el de cobro lo usas tú desde Cuentas.'),
    caja('pago_turno'), caja('vale'), caja('fiado'), caja('cobro_fiado'));
}
