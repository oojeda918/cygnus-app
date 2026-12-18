// Spec 005 FR-009d/e · Lo que debo (facturas, vencimientos, facturas electrónicas pendientes) y Me deben (fiados).
import { bolsillosNegocio, catalogo } from '../../app/catalogo';
import { consultar } from '../../app/envio';
import { mensajeError } from '../../app/errores';
import {
 aviso, avisoUnico, boton, botonConAviso, campoMonto, cargando, el, fecha, fila, pesos, tarjeta, titulo, uuid, vacio } from '../../app/kit';
import { fotos } from '../../app/fotos';
import { textoRecibo } from '../../app/recibos';
import { avisarAlVolver, ir } from '../../app/rutas';

interface Debo {
  facturas: { factura: string; proveedor: string; celular: string | null; sede: string; numero: string | null; fecha: string; vence_el: string; total: number; pagado: number; saldo: number; vencida: boolean }[];
  fe_pendientes: { proveedor: string; cantidad: number; facturas: { factura: string; numero: string | null; fecha: string; total: number }[] }[];
}
interface Deben { cliente: string; nombre: string; celular: string | null; saldo: number; desde: string; vencido: boolean }

/** Bolsillos como botones de una sola elección, el primero ya elegido (006 E3/FR-016). */
function chipsBolsillo(etiqueta: string) {
  const ops = bolsillosParaPagar();
  let elegido = ops[0]?.valor ?? '';
  const grupo = el('div', { clase: 'chips grandes', atributos: { role: 'radiogroup', 'aria-label': etiqueta } });
  const pintar = () => grupo.replaceChildren(...ops.map((o) => el('button', {
    clase: `chip ${o.valor === elegido ? 'activo' : ''}`, atributos: { type: 'button', role: 'radio', 'aria-checked': String(o.valor === elegido), title: o.detalle ?? '' },
    al: { click: () => { elegido = o.valor; pintar(); } } }, o.texto)));
  pintar();
  return { raiz: el('div', { clase: 'campo' }, el('p', { clase: 'etiqueta' }, etiqueta), grupo), valor: () => elegido };
}

function bolsillosParaPagar() {
  const c = catalogo();
  const negocio = bolsillosNegocio();
  const lista = negocio.length ? negocio : c.bolsillos.filter((b) => b.activo);
  return lista.map((b) => ({ valor: b.id, texto: b.nombre, detalle: b.sede_id ? c.sedes.find((s) => s.id === b.sede_id)?.nombre : 'Del negocio' }));
}

export async function pantallaCuentas(cont: HTMLElement, params: URLSearchParams): Promise<void> {
  const vista = params.get('ver') ?? 'debo';
  cont.replaceChildren(cargando());
  const pestanas = el('div', { clase: 'chips' },
    el('button', { clase: `chip ${vista === 'debo' ? 'activo' : ''}`, atributos: { type: 'button' }, al: { click: () => ir('cuentas', { ver: 'debo' }) } }, 'Lo que debo'),
    el('button', { clase: `chip ${vista === 'deben' ? 'activo' : ''}`, atributos: { type: 'button' }, al: { click: () => ir('cuentas', { ver: 'deben' }) } }, 'Me deben'));
  if (vista === 'deben') return meDeben(cont, pestanas);
  const d = await consultar<Debo>('lo_que_debo');
  const totalDebo = d.facturas.reduce((s, f) => s + f.saldo, 0);
  const totalFe = d.fe_pendientes.reduce((s, f) => s + f.cantidad, 0);
  cont.replaceChildren(titulo('Cuentas'), pestanas,
    tarjeta(fila('Total por pagar', pesos(totalDebo), 'fila total'), fila('Vencidas', String(d.facturas.filter((f) => f.vencida).length)),
      fila('Facturas electrónicas por recibir', String(totalFe))),
    el('h2', {}, 'Facturas con saldo'),
    ...(d.facturas.length ? d.facturas.map((f) => {
      const caja = tarjeta(
        el('div', { clase: 'mov-cab' }, el('strong', {}, f.proveedor), el('span', { clase: `num ${f.vencida ? 'negativa' : ''}` }, pesos(f.saldo))),
        el('p', { clase: 'ayuda' }, `${f.sede} · Factura ${f.numero ?? 's/n'} del ${fecha(f.fecha)} · ${f.vencida ? 'VENCIDA' : 'vence'} ${fecha(f.vence_el)} · total ${pesos(f.total)}, pagado ${pesos(f.pagado)}`));
      const form = el('div', { atributos: { hidden: '' } });
      const valor = campoMonto({ etiqueta: 'Valor del abono', valor: f.saldo });
      const bolsillo = chipsBolsillo('¿De dónde sale la plata?');
      const foto = fotos('Foto del comprobante (opcional)');
      const id = uuid();
      form.append(valor.raiz, bolsillo.raiz, foto.raiz, botonConAviso('Registrar pago', async () => {
        if (!bolsillo.valor()) throw new Error('BOLSILLO_INVALIDO');
        await consultar('pagar_factura', { p_id: id, p_factura: f.factura, p_valor: valor.valor(), p_bolsillo: bolsillo.valor(), p_fotos: foto.rutas() });
        avisarAlVolver(`✓ Pago de ${pesos(valor.valor() ?? 0)} a ${f.proveedor} registrado.`);
        ir('cuentas', { ver: 'debo' });
      }).raiz);
      caja.append(boton('Registrar pago', () => { form.hidden = !form.hidden; }, 'enlace'), form);
      return caja;
    }) : [vacio('No debes nada.')]),
    el('h2', {}, 'Facturas electrónicas por recibir'),
    ...(d.fe_pendientes.length ? d.fe_pendientes.map((p) => tarjeta(el('strong', {}, `${p.proveedor} · ${p.cantidad}`),
      ...p.facturas.map((f) => {
        const linea = el('div', { clase: 'fila' }, el('span', {}, `${f.numero ?? 's/n'} · ${fecha(f.fecha)} · ${pesos(f.total)}`));
        linea.append(boton('Llegó', async () => {
          try { await consultar('marcar_fe_recibida', { p_factura: f.factura, p_numero: null }); linea.replaceChildren(aviso('Marcada como recibida', 'ok')); }
          catch (e) { avisoUnico(linea, mensajeError(e), 'alerta'); }
        }, 'enlace mini'));
        return linea;
      }))) : [vacio('Todas las facturas electrónicas llegaron.')]));
}

async function meDeben(cont: HTMLElement, pestanas: HTMLElement): Promise<void> {
  const lista = await consultar<Deben[]>('me_deben');
  const total = lista.reduce((s, c) => s + c.saldo, 0);
  cont.replaceChildren(titulo('Cuentas'), pestanas,
    tarjeta(fila('Total que me deben', pesos(total), 'fila total'), fila('Clientes con fiado vencido', String(lista.filter((c) => c.vencido).length))),
    ...(lista.length ? lista.map((c) => {
      const caja = tarjeta(
        el('div', { clase: 'mov-cab' }, el('strong', {}, c.nombre), el('span', { clase: `num ${c.vencido ? 'negativa' : ''}` }, pesos(c.saldo))),
        el('p', { clase: 'ayuda' }, `Desde ${fecha(c.desde)}${c.vencido ? ' · VENCIDO' : ''}`));
      const numero = (c.celular ?? '').replace(/\D/g, '');
      if (numero) {
        const texto = textoRecibo('cobro_fiado', { nombre: c.nombre.split(' ')[0] ?? c.nombre, valor: pesos(c.saldo), sede: catalogo().sedes.filter((x) => x.activa).map((x) => x.nombre).join(' o '), fecha: fecha(c.desde), medio: '', dueno: '', detalle: '' });
        caja.append(el('a', { clase: 'enlace', atributos: { href: `https://wa.me/${numero.length === 10 ? `57${numero}` : numero}?text=${encodeURIComponent(texto)}`, target: '_blank', rel: 'noopener' } }, 'Recordar por WhatsApp'));
      } else {
        caja.append(el('p', { clase: 'ayuda' }, 'Sin celular: anótalo en Más → Clientes para poder recordarle por WhatsApp.'));
      }
      const form = el('div', { atributos: { hidden: '' } });
      const valor = campoMonto({ etiqueta: 'Valor del abono', valor: c.saldo });
      const bolsillo = chipsBolsillo('¿A dónde entró la plata?');
      const foto = fotos('Foto del comprobante (opcional)');
      const id = uuid();
      form.append(valor.raiz, bolsillo.raiz, foto.raiz, botonConAviso('Registrar abono', async () => {
        if (!bolsillo.valor()) throw new Error('BOLSILLO_INVALIDO');
        await consultar('registrar_abono', { p_id: id, p_cliente: c.cliente, p_valor: valor.valor(), p_bolsillo: bolsillo.valor(), p_fotos: foto.rutas() });
        avisarAlVolver(`✓ Abono de ${pesos(valor.valor() ?? 0)} de ${c.nombre} registrado.`);
        ir('cuentas', { ver: 'deben' });
      }).raiz);
      caja.append(boton('Registrar abono', () => { form.hidden = !form.hidden; }, 'enlace'), form);
      return caja;
    }) : [vacio('Nadie te debe.')]));
}
