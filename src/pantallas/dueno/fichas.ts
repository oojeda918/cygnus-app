// Spec 006 · Fase 3 · Configuración del dueño con fila corta + ficha al tocar (E13).
// Personas, clientes y proveedores se editan con funciones del servidor (quedan en la bitácora);
// el resto con escritura directa protegida por RLS y guardas. Nada se borra: se archiva.
import { cargarCatalogo, catalogo, elegirSede, nombreSede, sedeActiva } from '../../app/catalogo';
import { consultar } from '../../app/envio';
import { mensajeError } from '../../app/errores';
import {
  avisoUnico, boton, botonConAviso, campo, campoMonto, el, interruptor, listaConFicha, pesos, selector, titulo, uuid,
} from '../../app/kit';
import { ir } from '../../app/rutas';
import { exigirYo } from '../../app/sesion';
import { conexion } from '../../datos/cliente';

const volverMas = () => ir('mas');
type Pantalla = (cont: HTMLElement) => void;

export async function escribir(tabla: string, cambio: Record<string, unknown>, id?: string): Promise<void> {
  const q = id ? conexion().from(tabla).update(cambio).eq('id', id) : conexion().from(tabla).insert({ negocio_id: exigirYo().negocio, ...cambio });
  const { error } = await q;
  if (error) throw error;
}

/** Después de guardar: recarga, vuelve a pintar, aviso verde arriba y la fila iluminada (E7). */
async function listo(cont: HTMLElement, pantalla: Pantalla, texto: string, id?: string): Promise<void> {
  await cargarCatalogo();
  pantalla(cont);
  avisoUnico(cont, texto, 'ok', true);
  if (id) cont.querySelector(`.fila-ficha[data-id="${CSS.escape(id)}"]`)?.classList.add('recien');
}

const celularLimpio = (t: string) => t.replace(/[^0-9+]/g, '') || null;
const entero = (t: string) => (t.trim() === '' ? null : Number(t.replace(/\D/g, '')));

/** "Ver cambios": lee la bitácora del registro (quién cambió qué y cuándo). */
function verCambios(tabla: string, id: string): HTMLElement {
  const caja = el('div', { clase: 'cambios', atributos: { hidden: '' } });
  const b = boton('Ver cambios', async () => {
    if (!caja.hidden) { caja.hidden = true; return; }
    try {
      const h = await consultar<{ cuando: string; accion: string; quien: string | null; cambios: Record<string, { antes: unknown; despues: unknown }> | null }[]>(
        'historial_registro', { p_tabla: tabla, p_id: id });
      const txt = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'boolean' ? (v ? 'sí' : 'no') : String(v));
      // Guardados sin cambios reales no se muestran
      const reales = h.filter((x) => x.accion !== 'UPDATE' || Object.keys(x.cambios ?? {}).length > 0);
      caja.replaceChildren(...(reales.length ? reales.slice(0, 15).map((x) => el('p', {},
        el('strong', {}, new Date(x.cuando).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })),
        ` · ${x.quien ?? 'sistema'} · `,
        x.accion === 'INSERT' ? 'lo creó' : Object.entries(x.cambios ?? {}).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${txt(v.antes)} → ${txt(v.despues)}`).join(' · ')))
        : [el('p', {}, 'Sin cambios registrados.')]));
    } catch (e) { caja.replaceChildren(el('p', {}, mensajeError(e))); }
    caja.hidden = false;
  }, 'enlace mini');
  return el('div', {}, b, caja);
}

// ── Personas ──
export function claveTemporal(): string {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => a[n % a.length]).join('');
}

export function pantallaPersonas(cont: HTMLElement): void {
  const c = catalogo();
  const sedes = c.sedes.filter((s) => s.activa).map((s) => ({ valor: s.id, texto: s.nombre }));
  const perfiles = [{ valor: 'administradora', texto: 'Administradora (usa la app)' }, { valor: 'empleado', texto: 'Empleado (sin app)' }];
  const defecto = Number(c.parametros.find((p) => p.clave === 'valor_turno_defecto' && p.sede_id === null)?.valor ?? 60000);
  // Crear
  const nombre = campo('Nombre');
  const perfil = selector('Perfil', perfiles, 'empleado');
  const sede = selector('Sede', sedes, sedes[0]?.valor);
  const usuario = campo('Usuario (solo si usa la app)', { placeholder: 'ej. jenny' });
  usuario.input.autocapitalize = 'none';
  const cel = campo('Celular (para el recibo por WhatsApp)', { modo: 'tel' });
  const valorTurno = campoMonto({ etiqueta: `Valor del turno (vacío = ${pesos(defecto)})` });
  const temporal = claveTemporal();
  const crear = botonConAviso('Crear persona', async () => {
    if (!nombre.valor()) throw new Error('FALTA_NOMBRE');
    const conUsuario = perfil.valor() === 'administradora' && usuario.valor();
    const id = uuid();
    await consultar('crear_persona', { p_id: id, p_nombre: nombre.valor(), p_perfil: perfil.valor(), p_sede: sede.valor(),
      p_usuario: conUsuario ? usuario.valor().toLowerCase() : null, p_clave_temporal: conUsuario ? temporal : null, p_valor_turno: valorTurno.valor() });
    if (cel.valor()) await consultar('editar_persona', { p: { id, celular: cel.valor() } });
    await listo(cont, pantallaPersonas, conUsuario
      ? `✓ ${nombre.valor()} creada. Usuario: ${usuario.valor().toLowerCase()} · contraseña temporal: ${temporal} (anótala; al entrar la cambiará).`
      : `✓ ${nombre.valor()} creada.`, id);
  });
  const personas = c.personas.filter((p) => p.perfil !== 'dueno')
    .sort((a, b) => (nombreSede(a.sede_id ?? '')).localeCompare(nombreSede(b.sede_id ?? '')) || Number(b.activa) - Number(a.activa) || a.nombre.localeCompare(b.nombre));
  const lista = listaConFicha(personas, {
    buscar: 'Buscar persona…',
    fila: (p) => ({ id: p.id, grupo: nombreSede(p.sede_id ?? ''), apagado: !p.activa,
      titulo: p.nombre, detalle: [p.perfil === 'administradora' ? 'Administradora' : 'Empleado', `turno ${pesos(p.valor_turno ?? defecto)}`,
        p.celular ?? 'sin celular', p.activa ? '' : 'desactivada'].filter(Boolean).join(' · ') }),
    ficha: (p) => {
      const n = campo('Nombre', { valor: p.nombre });
      const pf = selector('Perfil', perfiles, p.perfil);
      const sd = selector('Sede', sedes, p.sede_id ?? undefined);
      const ce = campo('Celular', { modo: 'tel', valor: p.celular ?? '' });
      const vt = campoMonto({ etiqueta: `Valor del turno (vacío = ${pesos(defecto)})`, valor: p.valor_turno });
      const ac = interruptor('Activa (si la desactivas, no entra y sus celulares se desconectan)', p.activa);
      const guardar = botonConAviso('Guardar cambios', async () => {
        if (!n.valor()) throw new Error('FALTA_NOMBRE');
        await consultar('editar_persona', { p: { id: p.id, nombre: n.valor(), perfil: pf.valor(), sede: sd.valor(),
          celular: ce.valor(), valor_turno: vt.valor() ?? 0, activa: ac.valor() } });
        await listo(cont, pantallaPersonas, `✓ ${n.valor()}: cambios guardados.`, p.id);
      });
      const claves = el('div', { clase: 'enlaces-discretos' });
      const caja = el('div', {}, n.raiz, pf.raiz, sd.raiz, ce.raiz, vt.raiz, ac.raiz, guardar.raiz, claves, verCambios('personas', p.id));
      if (p.usuario) {
        claves.append(el('span', {}, `Usuario: ${p.usuario}`), boton('Nueva contraseña temporal', async () => {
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
          form.replaceChildren(el('div', { clase: 'nota nota-ok' }, `Usuario ${u.valor().toLowerCase()} · contraseña temporal: ${nueva}`));
        }, 'boton secundario').raiz);
        claves.append(boton('Darle usuario', () => { form.hidden = !form.hidden; }, 'enlace mini'), form);
      }
      return caja;
    },
  });
  cont.replaceChildren(titulo('Personas', volverMas),
    el('details', { clase: 'tarjeta' }, el('summary', {}, '+ Nueva persona'), nombre.raiz, perfil.raiz, sede.raiz, usuario.raiz, cel.raiz, valorTurno.raiz,
      el('p', { clase: 'ayuda' }, 'Si es administradora con usuario, se genera una contraseña temporal que verás al crearla.'), crear.raiz),
    lista);
}

// ── Clientes (fiado) ──
export function pantallaClientes(cont: HTMLElement): void {
  const c = catalogo();
  const cupoDef = Number(c.parametros.find((p) => p.clave === 'cupo_fiado_defecto' && p.sede_id === null)?.valor ?? 0);
  const plazoDef = Number(c.parametros.find((p) => p.clave === 'plazo_fiado_dias' && p.sede_id === null)?.valor ?? 0);
  const nombre = campo('Nombre');
  const cel = campo('Celular', { modo: 'tel' });
  const crear = botonConAviso('Crear cliente', async () => {
    if (!nombre.valor()) throw new Error('FALTA_NOMBRE');
    const id = await consultar<string>('crear_cliente', { p_id: uuid(), p_nombre: nombre.valor(), p_celular: cel.valor() || null });
    await listo(cont, pantallaClientes, `✓ Cliente ${nombre.valor()} listo.`, id);
  });
  const clientes = [...c.clientes].sort((a, b) => Number(b.activo) - Number(a.activo) || a.nombre.localeCompare(b.nombre));
  cont.replaceChildren(titulo('Clientes', volverMas),
    el('p', {}, 'Los que pueden llevar fiado. Cupo y plazo vacíos usan los de Parámetros.'),
    el('details', { clase: 'tarjeta' }, el('summary', {}, '+ Nuevo cliente'), nombre.raiz, cel.raiz, crear.raiz),
    listaConFicha(clientes, {
      buscar: 'Buscar cliente…', vacio: 'Todavía no hay clientes.',
      fila: (x) => ({ id: x.id, titulo: x.nombre, apagado: !x.activo,
        detalle: [x.celular ?? 'sin celular', `cupo ${pesos(x.cupo ?? cupoDef)}`, `${x.plazo_dias ?? plazoDef} días`, x.activo ? '' : 'archivado'].filter(Boolean).join(' · ') }),
      ficha: (x) => {
        const n = campo('Nombre', { valor: x.nombre });
        const ce = campo('Celular', { modo: 'tel', valor: x.celular ?? '' });
        const cu = campoMonto({ etiqueta: `Cupo de fiado (vacío = ${pesos(cupoDef)})`, valor: x.cupo });
        const pl = campo(`Días para pagar (vacío = ${plazoDef})`, { modo: 'numeric', valor: x.plazo_dias ? String(x.plazo_dias) : '' });
        const ac = interruptor('Activo (puede llevar fiado)', x.activo);
        const guardar = botonConAviso('Guardar cambios', async () => {
          await consultar('editar_cliente', { p: { id: x.id, nombre: n.valor(), celular: ce.valor(), cupo: cu.valor() ?? 0, plazo_dias: entero(pl.valor()) ?? 0, activo: ac.valor() } });
          await listo(cont, pantallaClientes, `✓ ${n.valor()}: cambios guardados.`, x.id);
        });
        return el('div', {}, n.raiz, ce.raiz, cu.raiz, pl.raiz, ac.raiz, guardar.raiz, verCambios('clientes', x.id));
      },
    }));
}

// ── Proveedores ──
export function pantallaProveedores(cont: HTMLElement): void {
  const c = catalogo();
  const nombre = campo('Nombre');
  const cel = campo('Celular', { modo: 'tel' });
  const nit = campo('NIT (opcional)', { modo: 'numeric' });
  const dias = campo('Días de crédito (0 = de contado)', { modo: 'numeric', valor: '0' });
  const crear = botonConAviso('Crear proveedor', async () => {
    if (!nombre.valor()) throw new Error('FALTA_NOMBRE');
    const id = uuid();
    await escribir('proveedores', { id, nombre: nombre.valor(), celular: celularLimpio(cel.valor()), nit: nit.valor() || null, dias_credito: entero(dias.valor()) ?? 0 });
    await listo(cont, pantallaProveedores, `✓ Proveedor ${nombre.valor()} creado.`, id);
  });
  const lista = [...c.proveedores].sort((a, b) => Number(b.activo) - Number(a.activo) || a.nombre.localeCompare(b.nombre));
  cont.replaceChildren(titulo('Proveedores', volverMas),
    el('details', { clase: 'tarjeta' }, el('summary', {}, '+ Nuevo proveedor'), nombre.raiz, cel.raiz, nit.raiz, dias.raiz, crear.raiz),
    listaConFicha(lista, {
      buscar: 'Buscar proveedor…', vacio: 'Todavía no hay proveedores.',
      fila: (p) => ({ id: p.id, titulo: p.nombre, apagado: !p.activo,
        detalle: [p.dias_credito ? `${p.dias_credito} días de crédito` : 'de contado', p.celular ?? 'sin celular', p.nit ? `NIT ${p.nit}` : '', p.activo ? '' : 'archivado'].filter(Boolean).join(' · ') }),
      ficha: (p) => {
        const n = campo('Nombre', { valor: p.nombre });
        const ce = campo('Celular', { modo: 'tel', valor: p.celular ?? '' });
        const ni = campo('NIT', { modo: 'numeric', valor: p.nit ?? '' });
        const di = campo('Días de crédito (0 = de contado)', { modo: 'numeric', valor: String(p.dias_credito) });
        const ac = interruptor('Activo (aparece en las compras)', p.activo);
        const guardar = botonConAviso('Guardar cambios', async () => {
          await consultar('editar_proveedor', { p: { id: p.id, nombre: n.valor(), celular: ce.valor(), nit: ni.valor(), dias_credito: entero(di.valor()) ?? 0, activo: ac.valor() } });
          await listo(cont, pantallaProveedores, `✓ ${n.valor()}: cambios guardados.`, p.id);
        });
        return el('div', {}, n.raiz, ce.raiz, ni.raiz, di.raiz, ac.raiz, guardar.raiz, verCambios('proveedores', p.id));
      },
    }));
}

// ── Productos y precios por sede ──
const leerPaquetes = (t: string) => [...new Set(t.split(/[^0-9]+/).map(Number).filter((n) => n > 1))];

export function pantallaProductos(cont: HTMLElement): void {
  const c = catalogo();
  const sede = sedeActiva();
  const sedes = c.sedes.filter((s) => s.activa);
  const cats = c.categoriasProducto.filter((x) => x.activa);
  const opCats = cats.map((x) => ({ valor: x.id, texto: x.nombre }));
  const neg = exigirYo().negocio;
  const nombre = campo('Nombre del producto (las medias son productos aparte)');
  const categoria = selector('Categoría', opCats, cats[0]?.id);
  const precio = campoMonto({ etiqueta: `Precio en ${nombreSede(sede)}` });
  const paquetes = campo('Botones de paquete en compras (ej. 6, 24, 30)', { modo: 'numeric' });
  const crear = botonConAviso('Crear producto', async () => {
    if (!nombre.valor() || !categoria.valor() || !precio.valor()) throw new Error('Escribe nombre, categoría y precio.');
    const id = uuid();
    const r1 = await conexion().from('productos').insert({ id, negocio_id: neg, categoria_id: categoria.valor(), nombre: nombre.valor() });
    if (r1.error) throw r1.error;
    const r2 = await conexion().from('precios_sede').insert({ negocio_id: neg, producto_id: id, sede_id: sede, precio: precio.valor() });
    if (r2.error) throw r2.error;
    for (const n of leerPaquetes(paquetes.valor())) {
      await conexion().from('presentaciones').insert({ negocio_id: neg, producto_id: id, nombre: `Paquete x${n}`, unidades: n });
    }
    await listo(cont, pantallaProductos, `✓ ${nombre.valor()} creado.`, id);
  });
  const otras = sedes.filter((s) => s.id !== sede);
  const avisoImp = el('div');
  const importar = otras.map((o) => boton(`Copiar productos de ${o.nombre}`, async () => {
    try {
      const n = await consultar<number>('importar_precios', { p_desde: o.id, p_hacia: sede });
      await listo(cont, pantallaProductos, `✓ ${n} productos copiados de ${o.nombre} con sus precios. Revisa y ajusta.`);
    } catch (e) { avisoUnico(avisoImp, mensajeError(e), 'alerta'); }
  }, 'boton secundario'));
  const precios = c.precios.filter((p) => p.sede_id === sede);
  const nombreCat = (id: string) => cats.find((x) => x.id === id)?.nombre ?? 'Sin categoría';
  const orden = cats.map((x) => x.id);
  const productos = [...c.productos].sort((a, b) => orden.indexOf(a.categoria_id) - orden.indexOf(b.categoria_id) || Number(b.activo) - Number(a.activo) || a.nombre.localeCompare(b.nombre));
  cont.replaceChildren(titulo('Productos y precios', volverMas),
    el('div', { clase: 'chips' }, ...sedes.map((s) => el('button', { clase: `chip ${s.id === sede ? 'activo' : ''}`, atributos: { type: 'button', 'aria-pressed': String(s.id === sede) },
      al: { click: () => { elegirSede(s.id); pantallaProductos(cont); } } }, s.nombre))),
    el('details', { clase: 'tarjeta' }, el('summary', {}, '+ Nuevo producto'), nombre.raiz, categoria.raiz, precio.raiz, paquetes.raiz, crear.raiz),
    ...importar, avisoImp,
    listaConFicha(productos, {
      buscar: 'Buscar producto…',
      fila: (p) => {
        const ps = precios.find((x) => x.producto_id === p.id);
        return { id: p.id, grupo: nombreCat(p.categoria_id), titulo: p.nombre, apagado: !p.activo,
          detalle: [ps ? pesos(ps.precio) : 'sin precio aquí', ps && !ps.activo_en_sede ? 'no se vende aquí' : '', ps?.favorito ? '★ favorito' : '', p.activo ? '' : 'archivado'].filter(Boolean).join(' · ') };
      },
      ficha: (p) => {
        const ps = precios.find((x) => x.producto_id === p.id);
        const n = campo('Nombre', { valor: p.nombre });
        const ca = selector('Categoría', opCats, p.categoria_id);
        const m = campoMonto({ etiqueta: `Precio en ${nombreSede(sede)}`, valor: ps?.precio ?? null });
        const enSede = interruptor(`Se vende en ${nombreSede(sede)}`, ps?.activo_en_sede ?? true);
        const fav = interruptor('Favorito (sale arriba en el conteo)', ps?.favorito ?? false);
        const paq = campo('Paquetes para compras (ej. 6, 24)', { valor: c.presentaciones.filter((x) => x.producto_id === p.id && x.activa).map((x) => x.unidades).join(', '), modo: 'numeric' });
        const ac = interruptor('Activo (si lo archivas, deja de salir en todas las sedes)', p.activo);
        const guardar = botonConAviso('Guardar cambios', async () => {
          if (!n.valor()) throw new Error('FALTA_NOMBRE');
          const r0 = await conexion().from('productos').update({ nombre: n.valor(), categoria_id: ca.valor(), activo: ac.valor() }).eq('id', p.id);
          if (r0.error) throw r0.error.code === '23505' ? new Error('NOMBRE_REPETIDO') : r0.error;
          const v = m.valor();
          if (ps) {
            const r = await conexion().from('precios_sede').update({ precio: v ?? ps.precio, activo_en_sede: enSede.valor(), favorito: fav.valor() }).eq('id', ps.id);
            if (r.error) throw r.error;
          } else if (v) {
            const r = await conexion().from('precios_sede').insert({ negocio_id: neg, producto_id: p.id, sede_id: sede, precio: v, activo_en_sede: enSede.valor(), favorito: fav.valor() });
            if (r.error) throw r.error;
          }
          const deseados = leerPaquetes(paq.valor());
          for (const pr of c.presentaciones.filter((x) => x.producto_id === p.id)) {
            const debe = deseados.includes(pr.unidades);
            if (pr.activa !== debe) await conexion().from('presentaciones').update({ activa: debe }).eq('id', pr.id);
          }
          for (const k of deseados.filter((k) => !c.presentaciones.some((x) => x.producto_id === p.id && x.unidades === k))) {
            await conexion().from('presentaciones').insert({ negocio_id: neg, producto_id: p.id, nombre: `Paquete x${k}`, unidades: k });
          }
          await listo(cont, pantallaProductos, `✓ ${n.valor()}: cambios guardados.`, p.id);
        });
        return el('div', {}, n.raiz, ca.raiz, m.raiz, enSede.raiz, fav.raiz, paq.raiz, ac.raiz, guardar.raiz, verCambios('productos', p.id));
      },
    }));
}

// ── Bolsillos ──
export function pantallaBolsillos(cont: HTMLElement): void {
  const c = catalogo();
  const opcionesSede = [...c.sedes.map((s) => ({ valor: s.id, texto: s.nombre })), { valor: 'negocio', texto: 'Del negocio (tuyo, no entra al cierre)' }];
  const nombre = campo('Nombre (ej. Nequi 2)');
  const sede = selector('¿De dónde?', opcionesSede, c.sedes[0]?.id);
  const efectivo = interruptor('Es efectivo (pide la firma de quien recibe la plata)');
  const crear = botonConAviso('Crear bolsillo', async () => {
    if (!nombre.valor()) throw new Error('FALTA_NOMBRE');
    const id = uuid();
    await escribir('bolsillos', { id, nombre: nombre.valor(), sede_id: sede.valor() === 'negocio' ? null : sede.valor(), orden: 99, es_efectivo: efectivo.valor() });
    await listo(cont, pantallaBolsillos, `✓ Bolsillo ${nombre.valor()} creado.`, id);
  });
  const grupo = (b: { sede_id: string | null }) => (b.sede_id ? nombreSede(b.sede_id) : 'Del negocio');
  const lista = [...c.bolsillos].sort((a, b) => grupo(a).localeCompare(grupo(b)) || a.orden - b.orden);
  cont.replaceChildren(titulo('Bolsillos', volverMas),
    el('p', {}, 'El cierre pide los bolsillos activos de la sede, en este orden. Un bolsillo no cambia de sede.'),
    el('details', { clase: 'tarjeta' }, el('summary', {}, '+ Nuevo bolsillo'), nombre.raiz, sede.raiz, efectivo.raiz, crear.raiz),
    listaConFicha(lista, {
      fila: (b) => ({ id: b.id, grupo: grupo(b), titulo: b.nombre, apagado: !b.activo,
        detalle: [b.es_efectivo ? 'Efectivo · pide firma' : 'No es efectivo', `orden ${b.orden}`, b.activo ? '' : 'archivado'].filter(Boolean).join(' · ') }),
      ficha: (b) => {
        const n = campo('Nombre', { valor: b.nombre });
        const ef = interruptor('Es efectivo (pide la firma de quien recibe la plata)', b.es_efectivo);
        const or = campo('Orden (1 sale primero)', { modo: 'numeric', valor: String(b.orden) });
        const ac = interruptor('Activo', b.activo);
        const guardar = botonConAviso('Guardar cambios', async () => {
          if (!n.valor()) throw new Error('FALTA_NOMBRE');
          await escribir('bolsillos', { nombre: n.valor(), es_efectivo: ef.valor(), orden: entero(or.valor()) ?? b.orden, activo: ac.valor() }, b.id);
          await listo(cont, pantallaBolsillos, `✓ ${n.valor()}: cambios guardados.`, b.id);
        });
        return el('div', {}, n.raiz, ef.raiz, or.raiz, ac.raiz, guardar.raiz, verCambios('bolsillos', b.id));
      },
    }));
}

// ── Categorías de gastos ──
export function pantallaCategorias(cont: HTMLElement): void {
  const c = catalogo();
  const grupos = c.grupos.filter((g) => !g.archivado);
  const opGrupos = grupos.map((g) => ({ valor: g.id, texto: g.nombre }));
  const nombre = campo('Nombre');
  const grupo = selector('Grupo', opGrupos, grupos[0]?.id);
  const exige = interruptor('Exige escribir el concepto');
  const crear = botonConAviso('Crear categoría', async () => {
    if (!nombre.valor() || !grupo.valor()) throw new Error('Escribe el nombre y elige el grupo.');
    const id = uuid();
    await escribir('categorias_salida', { id, grupo_id: grupo.valor(), nombre: nombre.valor(), exige_concepto: exige.valor() });
    await listo(cont, pantallaCategorias, `✓ Categoría ${nombre.valor()} creada.`, id);
  });
  const orden = grupos.map((g) => g.id);
  const lista = [...c.categoriasSalida].sort((a, b) => orden.indexOf(a.grupo_id) - orden.indexOf(b.grupo_id) || Number(a.archivada) - Number(b.archivada) || a.nombre.localeCompare(b.nombre));
  cont.replaceChildren(titulo('Categorías de gastos', volverMas),
    el('details', { clase: 'tarjeta' }, el('summary', {}, '+ Nueva categoría'), nombre.raiz, grupo.raiz, exige.raiz, crear.raiz),
    listaConFicha(lista, {
      buscar: 'Buscar categoría…',
      fila: (x) => ({ id: x.id, grupo: grupos.find((g) => g.id === x.grupo_id)?.nombre ?? 'Otro', titulo: x.nombre, apagado: x.archivada,
        detalle: [x.rol_sistema ? 'fija del sistema' : '', x.exige_concepto ? 'pide concepto' : '', x.archivada ? 'archivada' : ''].filter(Boolean).join(' · ') || undefined }),
      ficha: (x) => {
        const fija = !!x.rol_sistema;
        const n = campo('Nombre', { valor: x.nombre });
        const g = selector('Grupo', opGrupos, x.grupo_id);
        const ex = interruptor('Exige escribir el concepto', x.exige_concepto);
        const ac = interruptor('Activa (si la archivas deja de salir en Gasto)', !x.archivada);
        const guardar = botonConAviso('Guardar cambios', async () => {
          if (!n.valor()) throw new Error('FALTA_NOMBRE');
          await escribir('categorias_salida', { nombre: n.valor(), grupo_id: g.valor(), exige_concepto: ex.valor(), ...(fija ? {} : { archivada: !ac.valor() }) }, x.id);
          await listo(cont, pantallaCategorias, `✓ ${n.valor()}: cambios guardados.`, x.id);
        });
        return el('div', {}, n.raiz, g.raiz, ex.raiz, fija ? el('p', { clase: 'ayuda' }, 'Es fija del sistema: se puede renombrar, no archivar.') : ac.raiz, guardar.raiz, verCambios('categorias_salida', x.id));
      },
    }));
}

// ── Orígenes del ingreso de plata (006 FR-003) ──
export function pantallaOrigenes(cont: HTMLElement): void {
  const c = catalogo();
  const nombre = campo('Nombre (ej. El dueño trajo sencillo)');
  const exige = interruptor('Pide escribir una nota');
  const crear = botonConAviso('Crear origen', async () => {
    if (!nombre.valor()) throw new Error('FALTA_NOMBRE');
    const id = uuid();
    await escribir('categorias_ingreso', { id, nombre: nombre.valor(), exige_concepto: exige.valor(), orden: c.categoriasIngreso.length + 1 });
    await listo(cont, pantallaOrigenes, `✓ Origen ${nombre.valor()} creado.`, id);
  });
  const lista = [...c.categoriasIngreso].sort((a, b) => Number(a.archivada) - Number(b.archivada) || a.orden - b.orden);
  cont.replaceChildren(titulo('Orígenes del ingreso de plata', volverMas),
    el('p', {}, 'Son los botones que ve la administradora cuando entra plata a la caja.'),
    el('details', { clase: 'tarjeta' }, el('summary', {}, '+ Nuevo origen'), nombre.raiz, exige.raiz, crear.raiz),
    listaConFicha(lista, {
      vacio: 'Todavía no hay orígenes.',
      fila: (x) => ({ id: x.id, titulo: x.nombre, apagado: x.archivada,
        detalle: [`orden ${x.orden}`, x.exige_concepto ? 'pide nota' : '', x.archivada ? 'archivado' : ''].filter(Boolean).join(' · ') }),
      ficha: (x) => {
        const n = campo('Nombre', { valor: x.nombre });
        const ex = interruptor('Pide escribir una nota', x.exige_concepto);
        const or = campo('Orden (1 sale primero)', { modo: 'numeric', valor: String(x.orden) });
        const ac = interruptor('Activo', !x.archivada);
        const guardar = botonConAviso('Guardar cambios', async () => {
          if (!n.valor()) throw new Error('FALTA_NOMBRE');
          await escribir('categorias_ingreso', { nombre: n.valor(), exige_concepto: ex.valor(), orden: entero(or.valor()) ?? x.orden, archivada: !ac.valor() }, x.id);
          await listo(cont, pantallaOrigenes, `✓ ${n.valor()}: cambios guardados.`, x.id);
        });
        return el('div', {}, n.raiz, ex.raiz, or.raiz, ac.raiz, guardar.raiz, verCambios('categorias_ingreso', x.id));
      },
    }));
}

