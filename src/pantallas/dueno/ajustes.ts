// Spec 005 · Configuración del dueño. Nada quemado: personas, productos y precios por sede, categorías,
// bolsillos, proveedores y parámetros. Lo que ya se usó se archiva, nunca se borra.
import { cargarCatalogo, catalogo, elegirSede, nombreSede, sedeActiva } from '../../app/catalogo';
import { consultar } from '../../app/envio';
import { mensajeError } from '../../app/errores';
import {
  areaTexto, aviso, avisoUnico, boton, botonConAviso, campo, campoMonto, el, fila, interruptor, pesos, selector, tarjeta, titulo, uuid, vacio,
} from '../../app/kit';
import { ESPACIOS, MENSAJES, llenar, type TipoRecibo } from '../../app/recibos';
import { ir } from '../../app/rutas';
import { bloquear, exigirYo, salirDelTodo } from '../../app/sesion';
import { conexion } from '../../datos/cliente';

const volverMas = () => ir('mas');

async function escribir(tabla: string, cambio: Record<string, unknown>, id?: string): Promise<void> {
  const q = id ? conexion().from(tabla).update(cambio).eq('id', id) : conexion().from(tabla).insert({ negocio_id: exigirYo().negocio, ...cambio });
  const { error } = await q;
  if (error) throw error;
  await cargarCatalogo();
}

export function pantallaMas(cont: HTMLElement): void {
  const items: [string, string][] = [
    ['turno', 'Operar un turno (abrir, registrar, cerrar)'],
    ['config-personas', 'Personas y usuarios'],
    ['config-productos', 'Productos y precios por sede'],
    ['config-categorias', 'Categorías de gastos'],
    ['config-bolsillos', 'Bolsillos'],
    ['config-proveedores', 'Proveedores'],
    ['config-parametros', 'Parámetros (semáforo, fiados, turnos)'],
    ['config-mensajes', 'Mensajes de WhatsApp (recibos)'],
    ['stock', 'Stock de la sede'],
  ];
  cont.replaceChildren(titulo('Más'),
    el('div', { clase: 'menu' }, ...items.map(([r, t]) => el('a', { clase: 'item-menu', atributos: { href: `#/${r}` } }, t))),
    boton('Salir', () => bloquear('salida'), 'boton secundario'),
    boton('Salir y olvidar este celular', () => salirDelTodo(), 'enlace discreto'));
}

function claveTemporal(): string {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => a[n % a.length]).join('');
}

// ── Personas ──
export function pantallaPersonas(cont: HTMLElement): void {
  const c = catalogo();
  const sedes = c.sedes.filter((s) => s.activa).map((s) => ({ valor: s.id, texto: s.nombre }));
  const nombre = campo('Nombre');
  const perfil = selector('Perfil', [{ valor: 'administradora', texto: 'Administradora (usa la app)' }, { valor: 'empleado', texto: 'Empleado (sin app)' }], 'empleado');
  const sede = selector('Sede', sedes, sedes[0]?.valor);
  const usuario = campo('Usuario (solo si usa la app)', { placeholder: 'ej. jenny' });
  usuario.input.autocapitalize = 'none';
  const valorTurno = campoMonto({ etiqueta: 'Valor del turno (vacío = el de parámetros)' });
  const temporal = claveTemporal();
  const crear = botonConAviso('Crear persona', async () => {
    if (!nombre.valor()) throw new Error('Escribe el nombre.');
    const conUsuario = perfil.valor() === 'administradora' && usuario.valor();
    await consultar('crear_persona', { p_id: uuid(), p_nombre: nombre.valor(), p_perfil: perfil.valor(), p_sede: sede.valor(),
      p_usuario: conUsuario ? usuario.valor().toLowerCase() : null, p_clave_temporal: conUsuario ? temporal : null, p_valor_turno: valorTurno.valor() });
    await cargarCatalogo();
    // Spec 006 FR-019: el aviso se pinta después de redibujar (antes se borraba al instante).
    pantallaPersonas(cont);
    avisoUnico(cont, conUsuario ? `✓ ${nombre.valor()} creada. Usuario: ${usuario.valor().toLowerCase()} · contraseña temporal: ${temporal} (anótala; al entrar la cambiará).` : `✓ ${nombre.valor()} creada.`, 'ok', true);
  });
  const lista = c.personas.filter((p) => p.perfil !== 'dueno').map((p) => {
    const caja = tarjeta(el('div', { clase: 'mov-cab' }, el('strong', {}, p.nombre), el('small', {}, `${p.perfil} · ${nombreSede(p.sede_id ?? '')}`)),
      el('p', { clase: 'ayuda' }, `${p.usuario ? `Usuario: ${p.usuario}` : 'Sin usuario'} · turno ${p.valor_turno ? pesos(p.valor_turno) : 'por defecto'}${p.activa ? '' : ' · DESACTIVADA'}`));
    const acciones = el('div', { clase: 'enlaces-discretos' });
    if (p.usuario) {
      acciones.append(boton('Nueva contraseña temporal', async () => {
        const nueva = claveTemporal();
        try {
          await consultar('reiniciar_clave', { p_persona: p.id, p_clave_temporal: nueva, p_usuario: null });
          avisoUnico(caja, `Contraseña temporal: ${nueva}. Sus celulares quedaron desconectados.`, 'ok');
        } catch (e) { avisoUnico(caja, mensajeError(e), 'alerta'); }
      }, 'enlace mini'));
    } else if (p.perfil === 'administradora') {
      const u = campo('Usuario nuevo', { placeholder: 'ej. jenny' });
      u.input.autocapitalize = 'none';
      const form = el('div', { atributos: { hidden: '' } }, u.raiz, botonConAviso('Crear usuario', async () => {
        const nueva = claveTemporal();
        await consultar('reiniciar_clave', { p_persona: p.id, p_clave_temporal: nueva, p_usuario: u.valor().toLowerCase() });
        await cargarCatalogo();
        form.replaceChildren(aviso(`Usuario ${u.valor().toLowerCase()} · contraseña temporal: ${nueva}`, 'ok'));
      }, 'boton secundario').raiz);
      acciones.append(boton('Darle usuario', () => { form.hidden = !form.hidden; }, 'enlace mini'));
      caja.append(form);
    }
    acciones.append(boton(p.activa ? 'Desactivar' : 'Activar', async () => {
      try { await consultar('cambiar_activa', { p_persona: p.id, p_activa: !p.activa }); await cargarCatalogo(); pantallaPersonas(cont); }
      catch (e) { avisoUnico(caja, mensajeError(e), 'alerta'); }
    }, 'enlace mini'));
    caja.append(acciones);
    return caja;
  });
  cont.replaceChildren(titulo('Personas', volverMas),
    el('details', { clase: 'tarjeta' }, el('summary', {}, '+ Nueva persona'), nombre.raiz, perfil.raiz, sede.raiz, usuario.raiz, valorTurno.raiz,
      el('p', { clase: 'ayuda' }, 'Si es administradora con usuario, se genera una contraseña temporal que verás al crearla.'), crear.raiz),
    ...(lista.length ? lista : [vacio('Sin personas.')]));
}

// ── Productos y precios por sede (D1) ──
export function pantallaProductos(cont: HTMLElement): void {
  const c = catalogo();
  const sede = sedeActiva();
  const sedes = c.sedes.filter((s) => s.activa);
  const cats = c.categoriasProducto.filter((x) => x.activa);
  const nombre = campo('Nombre del producto (las medias son productos aparte)');
  const categoria = selector('Categoría', cats.map((x) => ({ valor: x.id, texto: x.nombre })), cats[0]?.id);
  const precio = campoMonto({ etiqueta: `Precio en ${nombreSede(sede)}` });
  const paquetes = campo('Botones de paquete en compras (ej. 6, 24, 30)', { modo: 'numeric' });
  const leerPaquetes = (t: string) => [...new Set(t.split(/[^0-9]+/).map(Number).filter((n) => n > 1))];
  const crear = botonConAviso('Crear producto', async () => {
    if (!nombre.valor() || !categoria.valor() || !precio.valor()) throw new Error('Escribe nombre, categoría y precio.');
    const id = uuid();
    const neg = exigirYo().negocio;
    const r1 = await conexion().from('productos').insert({ id, negocio_id: neg, categoria_id: categoria.valor(), nombre: nombre.valor() });
    if (r1.error) throw r1.error;
    const r2 = await conexion().from('precios_sede').insert({ negocio_id: neg, producto_id: id, sede_id: sede, precio: precio.valor() });
    if (r2.error) throw r2.error;
    for (const n of leerPaquetes(paquetes.valor())) {
      await conexion().from('presentaciones').insert({ negocio_id: neg, producto_id: id, nombre: `Paquete x${n}`, unidades: n });
    }
    await cargarCatalogo();
    pantallaProductos(cont);
  });
  const otras = sedes.filter((s) => s.id !== sede);
  const importar = otras.length ? boton(`Importar productos de ${otras[0]!.nombre}`, async () => {
    const n = await consultar<number>('importar_precios', { p_desde: otras[0]!.id, p_hacia: sede });
    await cargarCatalogo();
    pantallaProductos(cont);
    avisoUnico(cont, `${n} productos importados con sus precios. Revisa y ajusta.`, 'ok', true);
  }, 'boton secundario') : null;

  const precios = c.precios.filter((p) => p.sede_id === sede);
  const buscador = el('input', { clase: 'texto', atributos: { type: 'search', placeholder: 'Buscar producto…', 'aria-label': 'Buscar producto' } });
  const lista = el('div');
  const pintar = () => {
    const q = buscador.value.trim().toLowerCase();
    lista.replaceChildren(...c.productos.filter((p) => !q || p.nombre.toLowerCase().includes(q)).map((p) => {
      const ps = precios.find((x) => x.producto_id === p.id);
      const caja = el('div', { clase: 'mov' });
      const m = campoMonto({ etiqueta: `${p.nombre}${p.activo ? '' : ' (archivado)'}`, valor: ps?.precio ?? null });
      const enSede = interruptor('Se vende en esta sede', ps?.activo_en_sede ?? false);
      const fav = interruptor('Favorito (arriba en el conteo)', ps?.favorito ?? false);
      const paq = campo('Paquetes', { valor: c.presentaciones.filter((x) => x.producto_id === p.id && x.activa).map((x) => x.unidades).join(', '), modo: 'numeric' });
      const guardar = botonConAviso('Guardar', async () => {
        const neg = exigirYo().negocio;
        const v = m.valor();
        const activo = (enSede.raiz.querySelector('input') as HTMLInputElement).checked;
        const favorito = (fav.raiz.querySelector('input') as HTMLInputElement).checked;
        if (ps) {
          const r = await conexion().from('precios_sede').update({ precio: v ?? ps.precio, activo_en_sede: activo, favorito }).eq('id', ps.id);
          if (r.error) throw r.error;
        } else if (v) {
          const r = await conexion().from('precios_sede').insert({ negocio_id: neg, producto_id: p.id, sede_id: sede, precio: v, activo_en_sede: activo, favorito });
          if (r.error) throw r.error;
        }
        const deseados = leerPaquetes(paq.valor());
        for (const pr of c.presentaciones.filter((x) => x.producto_id === p.id)) {
          const debe = deseados.includes(pr.unidades);
          if (pr.activa !== debe) await conexion().from('presentaciones').update({ activa: debe }).eq('id', pr.id);
        }
        for (const n of deseados.filter((n) => !c.presentaciones.some((x) => x.producto_id === p.id && x.unidades === n))) {
          await conexion().from('presentaciones').insert({ negocio_id: neg, producto_id: p.id, nombre: `Paquete x${n}`, unidades: n });
        }
        await cargarCatalogo();
        avisoUnico(caja, '✓ Guardado.', 'ok');
      }, 'boton secundario');
      caja.append(m.raiz, enSede.raiz, fav.raiz, paq.raiz, guardar.raiz);
      return caja;
    }));
  };
  buscador.addEventListener('input', pintar);
  pintar();
  cont.replaceChildren(titulo('Productos y precios', volverMas),
    el('div', { clase: 'chips' }, ...sedes.map((s) => el('button', { clase: `chip ${s.id === sede ? 'activo' : ''}`, atributos: { type: 'button' },
      al: { click: () => { elegirSede(s.id); pantallaProductos(cont); } } }, s.nombre))),
    el('details', { clase: 'tarjeta' }, el('summary', {}, '+ Nuevo producto'), nombre.raiz, categoria.raiz, precio.raiz, paquetes.raiz, crear.raiz),
    importar ?? el('span'),
    tarjeta(buscador, lista));
}

// ── Categorías de gastos (002 FR-014a/b) ──
export function pantallaCategorias(cont: HTMLElement): void {
  const c = catalogo();
  const grupos = c.grupos.filter((g) => !g.archivado);
  const nombre = campo('Nombre');
  const grupo = selector('Grupo', grupos.map((g) => ({ valor: g.id, texto: g.nombre })), grupos[0]?.id);
  const exige = interruptor('Exige concepto');
  const crear = botonConAviso('Crear categoría', async () => {
    if (!nombre.valor() || !grupo.valor()) throw new Error('Escribe el nombre y elige el grupo.');
    await escribir('categorias_salida', { grupo_id: grupo.valor(), nombre: nombre.valor(), exige_concepto: exige.valor() });
    pantallaCategorias(cont);
  });
  cont.replaceChildren(titulo('Categorías de gastos', volverMas),
    el('details', { clase: 'tarjeta' }, el('summary', {}, '+ Nueva categoría'), nombre.raiz, grupo.raiz, exige.raiz, crear.raiz),
    ...grupos.map((g) => tarjeta(el('h2', {}, g.nombre), ...c.categoriasSalida.filter((x) => x.grupo_id === g.id).map((x) => {
      const fijo = ['compra', 'pago_turno', 'vale'].includes(x.rol_sistema ?? '');
      const caja = el('div', { clase: 'fila' }, el('span', {}, x.nombre, x.archivada ? el('small', {}, 'archivada') : null, fijo ? el('small', {}, 'fija') : null));
      const renombrar = campo('Nuevo nombre', { valor: x.nombre });
      const form = el('div', { atributos: { hidden: '' } }, renombrar.raiz,
        botonConAviso('Guardar nombre', async () => { await escribir('categorias_salida', { nombre: renombrar.valor() }, x.id); pantallaCategorias(cont); }, 'boton secundario').raiz);
      caja.append(el('span', { clase: 'enlaces-discretos' },
        boton('Renombrar', () => { form.hidden = !form.hidden; }, 'enlace mini'),
        fijo ? null : boton(x.archivada ? 'Activar' : 'Archivar', async () => {
          try { await escribir('categorias_salida', { archivada: !x.archivada }, x.id); pantallaCategorias(cont); }
          catch (e) { avisoUnico(caja, mensajeError(e), 'alerta'); }
        }, 'enlace mini')));
      return el('div', {}, caja, form);
    }))));
}

// ── Bolsillos (005 FR-009a) ──
export function pantallaBolsillos(cont: HTMLElement): void {
  const c = catalogo();
  const opcionesSede = [{ valor: '', texto: 'Del negocio (tuyo, no entra al cierre)' }, ...c.sedes.map((s) => ({ valor: s.id, texto: s.nombre }))];
  const nombre = campo('Nombre (ej. Nequi 2)');
  const sede = selector('¿De dónde?', opcionesSede.slice(1), c.sedes[0]?.id);
  sede.select.prepend(el('option', { atributos: { value: 'negocio' } }, 'Del negocio (tuyo, no entra al cierre)'));
  const crear = botonConAviso('Crear bolsillo', async () => {
    if (!nombre.valor() || !sede.valor()) throw new Error('Escribe el nombre y elige de dónde es.');
    await escribir('bolsillos', { nombre: nombre.valor(), sede_id: sede.valor() === 'negocio' ? null : sede.valor(), orden: 99 });
    pantallaBolsillos(cont);
  });
  const grupos: [string | null, string][] = [[null, 'Del negocio'], ...c.sedes.map((s) => [s.id, s.nombre] as [string, string])];
  cont.replaceChildren(titulo('Bolsillos', volverMas),
    el('p', {}, 'El cierre pide exactamente los bolsillos activos de la sede.'),
    el('details', { clase: 'tarjeta' }, el('summary', {}, '+ Nuevo bolsillo'), nombre.raiz, sede.raiz, crear.raiz),
    ...grupos.map(([id, n]) => tarjeta(el('h2', {}, n), ...c.bolsillos.filter((b) => b.sede_id === id).map((b) => {
      const f = fila(`${b.nombre}${b.activo ? '' : ' (archivado)'}`, '');
      f.lastElementChild!.replaceChildren(boton(b.activo ? 'Archivar' : 'Activar', async () => { await escribir('bolsillos', { activo: !b.activo }, b.id); pantallaBolsillos(cont); }, 'enlace mini'));
      return f;
    }))));
}

// ── Proveedores (C2: días de crédito) ──
export function pantallaProveedores(cont: HTMLElement): void {
  const c = catalogo();
  const nombre = campo('Nombre');
  const cel = campo('Celular', { modo: 'tel' });
  const dias = campo('Días de crédito (0 = de contado)', { modo: 'numeric', valor: '0' });
  const crear = botonConAviso('Crear proveedor', async () => {
    if (!nombre.valor()) throw new Error('Escribe el nombre.');
    await escribir('proveedores', { nombre: nombre.valor(), celular: cel.valor() || null, dias_credito: Number(dias.valor() || 0) });
    pantallaProveedores(cont);
  });
  cont.replaceChildren(titulo('Proveedores', volverMas),
    el('details', { clase: 'tarjeta' }, el('summary', {}, '+ Nuevo proveedor'), nombre.raiz, cel.raiz, dias.raiz, crear.raiz),
    ...c.proveedores.map((p) => {
      const d = campo(`${p.nombre}${p.activo ? '' : ' (archivado)'} · días de crédito`, { valor: String(p.dias_credito), modo: 'numeric' });
      return tarjeta(d.raiz, el('div', { clase: 'enlaces-discretos' },
        boton('Guardar', async () => { await escribir('proveedores', { dias_credito: Number(d.valor() || 0) }, p.id); pantallaProveedores(cont); }, 'enlace mini'),
        boton(p.activo ? 'Archivar' : 'Activar', async () => { await escribir('proveedores', { activo: !p.activo }, p.id); pantallaProveedores(cont); }, 'enlace mini')));
    }));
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
    dueno: `a ${c.personas.find((x) => x.perfil === 'dueno')?.nombre.split(' ')[0] ?? 'Oscar'}`,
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
    el('p', {}, 'Valen para todo el negocio. Los envía la administradora después de un pago de turno o un vale.'),
    caja('pago_turno'), caja('vale'));
}
