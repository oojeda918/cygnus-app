// T007 · Seguridad base contra cygnus-pruebas.
// Todo corre en UNA transacción que al final se deshace: no queda ningún dato.
// Se actúa "como" una persona fijando el rol authenticated y el sub del JWT, igual que hace Supabase.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { urlPruebas } from './conexion';

const url = urlPruebas();
const d = url ? describe : describe.skip;

const id = () => randomUUID();
const N = { A: id(), B: id() };
const S = { A1: id(), A2: id(), B1: id() };
const U = { duenoA: id(), adminA1: id(), adminA2: id(), duenoB: id(), adminB1: id(), inactivaA1: id() };
const P = { duenoA: id(), adminA1: id(), adminA2: id(), duenoB: id(), adminB1: id(), inactivaA1: id() };

// Tablas que authenticated no puede leer de ninguna forma (C1)
const PROTEGIDAS = [
  'cierres', 'cierre_dinero', 'cierre_lineas', 'deudas', 'decisiones_diferencia',
  'alertas', 'correcciones', 'auditoria', 'dispositivos',
];
// Tablas con sede_id y una fila por sede en los datos de prueba
const POR_SEDE = ['turnos', 'movimientos', 'facturas_proveedor', 'precios_sede', 'ajustes', 'envase_movimientos'];

let db: pg.Client;
let legibles: string[] = []; // tablas que authenticated puede consultar (con RLS)

/** Privilegios de un rol sobre todas las tablas públicas: devuelve las tablas donde SÍ lo tiene. */
async function conPrivilegio(rol: 'anon' | 'authenticated', privilegio: string): Promise<string[]> {
  const r = await db.query<{ t: string }>(
    `select tablename as t from pg_tables where schemaname = 'public'
       and has_table_privilege($1, 'public.' || quote_ident(tablename), $2) order by 1`, [rol, privilegio]);
  return r.rows.map((x) => x.t);
}

/** Cuenta, en un solo viaje, las filas que la persona ve en cada tabla legible y devuelve las que no dan 0. */
async function visibles(quien: Quien, filtro: (t: string) => string, params: unknown[] = []) {
  const partes = legibles.map((t) => `select '${t}' as tabla, count(*) as n from public.${t} where ${filtro(t)}`);
  const r = await como<{ tabla: string; n: string }>(quien,
    `select tabla, n from (${partes.join(' union all ')}) x where n > 0`, params);
  if (r.error) throw new Error(r.error.message);
  return r.filas.map((f) => `${f.tabla}:${f.n}`);
}

type Quien = keyof typeof U | 'anon';

/** Ejecuta `sql` como la persona indicada y deshace todo lo que haga. */
async function como<T extends pg.QueryResultRow = pg.QueryResultRow>(
  quien: Quien, sql: string, params: unknown[] = [],
): Promise<{ filas: T[]; error: { code?: string; message: string } | null }> {
  // savepoint + rol + JWT en un solo viaje (los valores son uuid propios, no entrada externa)
  const claims = quien === 'anon'
    ? '{"role":"anon"}'
    : JSON.stringify({ sub: U[quien], role: 'authenticated' });
  await db.query(`savepoint prueba; set local role ${quien === 'anon' ? 'anon' : 'authenticated'};
    select set_config('request.jwt.claims', '${claims}', true)`);
  try {
    const r = await db.query<T>(sql, params);
    return { filas: r.rows, error: null };
  } catch (e) {
    const err = e as { code?: string; message: string };
    return { filas: [], error: { code: err.code, message: err.message } };
  } finally {
    await db.query('rollback to savepoint prueba');
  }
}

/** Ejecuta como postgres (el dueño de las tablas) y deshace. */
async function comoServidor(sql: string) {
  await db.query('savepoint srv');
  try {
    await db.query(sql);
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? 'error';
  } finally {
    await db.query('rollback to savepoint srv');
  }
}

async function crearDatos() {
  const q = (sql: string, p: unknown[] = []) => db.query(sql, p);
  const sufijo = id().slice(0, 8);
  for (const [k, uid] of Object.entries(U)) {
    await q(`insert into auth.users (id, email, aud, role) values ($1, $2, 'authenticated', 'authenticated')`,
      [uid, `${k.toLowerCase()}-${sufijo}@prueba.cygnus.invalid`]);
  }
  await q(`insert into negocios (id, nombre, codigo) values ($1, 'Prueba A', $3), ($2, 'Prueba B', $4)`,
    [N.A, N.B, `pa-${sufijo}`, `pb-${sufijo}`]);
  await q(`insert into sedes (id, negocio_id, nombre) values ($1, $4, 'A1'), ($2, $4, 'A2'), ($3, $5, 'B1')`,
    [S.A1, S.A2, S.B1, N.A, N.B]);
  const personas: [keyof typeof P, string, string | null, string, boolean][] = [
    ['duenoA', N.A, null, 'dueno', true],
    ['adminA1', N.A, S.A1, 'administradora', true],
    ['adminA2', N.A, S.A2, 'administradora', true],
    ['inactivaA1', N.A, S.A1, 'administradora', false],
    ['duenoB', N.B, null, 'dueno', true],
    ['adminB1', N.B, S.B1, 'administradora', true],
  ];
  for (const [k, neg, sede, perfil, activa] of personas) {
    await q(`insert into personas (id, negocio_id, sede_id, nombre, perfil, usuario, auth_user_id, activa)
             values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [P[k], neg, sede, k, perfil, k.toLowerCase(), U[k], activa]);
  }
  // Catálogo y operación en cada sede
  for (const [neg, sede, admin] of [[N.A, S.A1, P.adminA1], [N.A, S.A2, P.adminA2], [N.B, S.B1, P.adminB1]] as const) {
    const cat = id(), prod = id(), bol = id(), grupo = id(), catSal = id(), prov = id(), cli = id(),
      turno = id(), mov = id(), fiado = id(), fac = id(), cierre = id(), ajuste = id(), env = id();
    await q(`insert into categorias_producto (id, negocio_id, nombre) values ($1, $2, $3)`, [cat, neg, `Cervezas ${sede}`]);
    await q(`insert into productos (id, negocio_id, categoria_id, nombre) values ($1, $2, $3, $4)`, [prod, neg, cat, `Cerveza ${sede}`]);
    await q(`insert into precios_sede (negocio_id, producto_id, sede_id, precio) values ($1, $2, $3, 4000)`, [neg, prod, sede]);
    await q(`insert into presentaciones (negocio_id, producto_id, nombre, unidades) values ($1, $2, 'Canasta', 30)`, [neg, prod]);
    await q(`insert into bolsillos (id, negocio_id, sede_id, nombre) values ($1, $2, $3, 'Efectivo')`, [bol, neg, sede]);
    await q(`insert into grupos_salida (id, negocio_id, nombre) values ($1, $2, $3)`, [grupo, neg, `Compras ${sede}`]);
    await q(`insert into categorias_salida (id, negocio_id, grupo_id, nombre) values ($1, $2, $3, $4)`, [catSal, neg, grupo, `Hielo ${sede}`]);
    await q(`insert into motivos_frecuentes (negocio_id, uso, texto) values ($1, 'ajuste', 'Se rompió')`, [neg]);
    await q(`insert into proveedores (id, negocio_id, nombre, dias_credito) values ($1, $2, $3, 8)`, [prov, neg, `Proveedor ${sede}`]);
    await q(`insert into clientes (id, negocio_id, nombre) values ($1, $2, $3)`, [cli, neg, `Cliente ${sede}`]);
    await q(`insert into tipos_envase (id, negocio_id, nombre) values ($1, $2, $3)`, [env, neg, `Envase ${sede}`]);
    await q(`insert into producto_envase (negocio_id, producto_id, tipo_envase_id) values ($1, $2, $3)`, [neg, prod, env]);
    await q(`insert into parametros (negocio_id, sede_id, clave, valor) values ($1, $2, 'umbral_semaforo', '10000')`, [neg, sede]);
    await q(`insert into dispositivos (negocio_id, persona_id, nombre, pin_hash, k_disp)
             values ($1, $2, 'Celular', 'x', gen_random_bytes(32))`, [neg, admin]);
    await q(`insert into turnos (id, negocio_id, sede_id, responsable_id, fecha_operativa, base_inicial)
             values ($1, $2, $3, $4, current_date, 200000)`, [turno, neg, sede, admin]);
    await q(`insert into turno_existencias (negocio_id, turno_id, producto_id, existencia_inicial, precio)
             values ($1, $2, $3, 24, 4000)`, [neg, turno, prod]);
    await q(`insert into ajustes (id, negocio_id, turno_id, sede_id, momento, motivo, creado_por)
             values ($1, $2, $3, $4, 'apertura', 'Faltó una', $5)`, [ajuste, neg, turno, sede, admin]);
    await q(`insert into ajuste_lineas (negocio_id, ajuste_id, tipo, producto_id, registrado, real, diferencia_unidades, diferencia_pesos)
             values ($1, $2, 'producto', $3, 24, 23, -1, -4000)`, [neg, ajuste, prod]);
    await q(`insert into facturas_proveedor (id, negocio_id, sede_id, turno_id, proveedor_id, numero, fecha, total, vence_el, creado_por)
             values ($1, $2, $3, $4, $5, 'F-1', current_date, 120000, current_date + 8, $6)`, [fac, neg, sede, turno, prov, admin]);
    await q(`insert into compra_lineas (negocio_id, factura_id, producto_id, unidades, costo_linea)
             values ($1, $2, $3, 30, 120000)`, [neg, fac, prod]);
    await q(`insert into movimientos (id, negocio_id, turno_id, sede_id, tipo, valor, factura_id, creado_por)
             values ($1, $2, $3, $4, 'pago_proveedor', 50000, $5, $6)`, [mov, neg, turno, sede, fac, admin]);
    await q(`insert into movimiento_pagos (negocio_id, movimiento_id, bolsillo_id, valor) values ($1, $2, $3, 50000)`, [neg, mov, bol]);
    await q(`insert into pagos_factura (negocio_id, factura_id, movimiento_id, valor) values ($1, $2, $3, 50000)`, [neg, fac, mov]);
    await q(`insert into movimientos (id, negocio_id, turno_id, sede_id, tipo, valor, cliente_id, creado_por)
             values ($1, $2, $3, $4, 'fiado', 8000, $5, $6)`, [fiado, neg, turno, sede, cli, admin]);
    await q(`insert into fiado_lineas (negocio_id, movimiento_id, producto_id, cantidad, precio_unitario, valor)
             values ($1, $2, $3, 2, 4000, 8000)`, [neg, fiado, prod]);
    await q(`insert into abonos_fiado (id, negocio_id, cliente_id, valor, bolsillo_id, creado_por)
             values ($1, $2, $3, 8000, $4, $5)`, [id(), neg, cli, bol, admin]);
    await q(`insert into envase_movimientos (id, negocio_id, tipo_envase_id, sede_id, tipo, cantidad, creado_por)
             values ($1, $2, $3, $4, 'inicial', 30, $5)`, [id(), neg, env, sede, admin]);
    await q(`insert into cierres (id, negocio_id, turno_id, cerrado_por, base_dejada, base_esperada, venta_inventario,
             total_salidas, total_fiados, diferencia, semaforo)
             values ($1, $2, $3, $4, 200000, 200000, 620900, 0, 0, 0, 'verde')`, [cierre, neg, turno, admin]);
    await q(`insert into cierre_dinero (negocio_id, cierre_id, bolsillo_id, valor) values ($1, $2, $3, 162900)`, [neg, cierre, bol]);
    await q(`insert into cierre_lineas (negocio_id, cierre_id, producto_id, sugerido, contado, venta, precio, valor)
             values ($1, $2, $3, 24, 20, 4, 4000, 16000)`, [neg, cierre, prod]);
    await q(`insert into deudas (negocio_id, persona_id, origen, referencia_tabla, referencia_id, valor)
             values ($1, $2, 'cierre', 'cierres', $3, 5000)`, [neg, admin, cierre]);
    await q(`insert into decisiones_diferencia (id, negocio_id, cierre_id, decision, hecha_por)
             values ($1, $2, $3, 'asumir', $4)`, [id(), neg, cierre, admin]);
    await q(`insert into alertas (negocio_id, sede_id, tipo) values ($1, $2, 'prueba')`, [neg, sede]);
    await q(`insert into solicitudes_correccion (id, negocio_id, referencia_tabla, referencia_id, motivo, solicitada_por)
             values ($1, $2, 'movimientos', $3, 'Me equivoqué', $4)`, [id(), neg, mov, admin]);
    await q(`insert into correcciones (id, negocio_id, referencia_tabla, referencia_id, accion, hecha_por)
             values ($1, $2, 'movimientos', $3, 'aprobar', $4)`, [id(), neg, mov, admin]);
    await q(`insert into ingresos_app (negocio_id, persona_id, resultado) values ($1, $2, 'ok')`, [neg, admin]);
  }
  // Un bolsillo del negocio (del dueño), sin sede
  await q(`insert into bolsillos (negocio_id, sede_id, nombre) values ($1, null, 'Nequi del dueño')`, [N.A]);
}

d('Seguridad base (T007)', { timeout: 180_000 }, () => {
  beforeAll(async () => {
    db = new pg.Client({ connectionString: url!.replace(/\?.*$/, ''), ssl: { ca: readFileSync('supabase/supabase-ca-2021.crt', 'utf8') } });
    await db.connect();
    await db.query('begin');
    await crearDatos();
    legibles = await conPrivilegio('authenticated', 'SELECT');
  }, 60_000);

  afterAll(async () => {
    if (db) {
      await db.query('rollback');
      await db.end();
    }
  });

  it('todas las tablas tienen negocio_id y RLS activo', async () => {
    const r = await db.query<{ tablename: string; rls: boolean; tiene_negocio: boolean }>(`
      select t.tablename, c.relrowsecurity as rls,
             exists (select 1 from information_schema.columns k
                     where k.table_schema = 'public' and k.table_name = t.tablename
                       and k.column_name = 'negocio_id') as tiene_negocio
      from pg_tables t join pg_class c on c.oid = ('public.' || t.tablename)::regclass
      where t.schemaname = 'public'`);
    expect(r.rows.length).toBeGreaterThan(30);
    for (const f of r.rows) {
      expect(f.rls, `RLS en ${f.tablename}`).toBe(true);
      if (f.tablename !== 'negocios') expect(f.tiene_negocio, `negocio_id en ${f.tablename}`).toBe(true);
    }
  });

  it('una persona del negocio A no ve nada del negocio B, en ninguna tabla', async () => {
    const filtro = (t: string) => `${t === 'negocios' ? 'id' : 'negocio_id'} = $1`;
    expect(await visibles('duenoA', filtro, [N.B])).toEqual([]);
    expect(await visibles('adminA1', filtro, [N.B])).toEqual([]);
    // y sí ve lo suyo (la prueba no pasa "por no ver nada")
    expect((await visibles('adminA1', filtro, [N.A])).length).toBeGreaterThan(15);
  });

  it('nadie puede borrar ni vaciar ninguna tabla (dueño, administradora, anónimo)', async () => {
    for (const rol of ['authenticated', 'anon'] as const) {
      expect(await conPrivilegio(rol, 'DELETE'), `${rol} con DELETE`).toEqual([]);
      expect(await conPrivilegio(rol, 'TRUNCATE'), `${rol} con TRUNCATE`).toEqual([]);
    }
    for (const quien of ['duenoA', 'adminA1', 'anon'] as const) {
      for (const t of ['productos', 'movimientos', 'cierres']) {
        expect((await como(quien, `delete from public.${t}`)).error?.code, `${quien} borra ${t}`).toBe('42501');
      }
    }
  });

  it('ni siquiera el servidor cambia o borra un registro inmutable', async () => {
    expect(await comoServidor(`update public.movimientos set valor = 1 where negocio_id = '${N.A}'`)).toBe('42501');
    expect(await comoServidor(`delete from public.cierres where negocio_id = '${N.A}'`)).toBe('42501');
    expect(await comoServidor(`update public.cierre_dinero set valor = 0 where negocio_id = '${N.A}'`)).toBe('42501');
    expect(await comoServidor(`delete from public.auditoria where negocio_id = '${N.A}'`)).toBe('42501');
    expect(await comoServidor(`truncate public.movimientos cascade`)).toBe('42501');
  });

  it('un turno solo cambia de estado y un turno cerrado no se reabre', async () => {
    expect(await comoServidor(`update public.turnos set base_inicial = 1 where sede_id = '${S.A1}'`)).toBe('42501');
    expect(await comoServidor(`update public.turnos set estado = 'cerrado', cerrado_en = now(), version = version + 1
                               where sede_id = '${S.A1}'`)).toBeNull();
    await db.query('savepoint t');
    await db.query(`update public.turnos set estado = 'cerrado', cerrado_en = now() where sede_id = '${S.A1}'`);
    const code = await comoServidor(`update public.turnos set estado = 'abierto', cerrado_en = null where sede_id = '${S.A1}'`);
    await db.query('rollback to savepoint t');
    expect(code).toBe('42501');
  });

  it('solo puede haber un turno abierto por sede', async () => {
    const code = await comoServidor(`insert into public.turnos (negocio_id, sede_id, responsable_id, fecha_operativa, base_inicial)
      values ('${N.A}', '${S.A1}', '${P.adminA1}', current_date, 0)`);
    expect(code).toBe('23505');
  });

  it('no se puede enlazar un registro con otro negocio (claves compuestas)', async () => {
    const code = await comoServidor(`insert into public.precios_sede (negocio_id, producto_id, sede_id, precio)
      select '${N.A}', p.id, '${S.A1}', 1000 from public.productos p where p.negocio_id = '${N.B}' limit 1`);
    expect(code).toBe('23503');
  });

  it('una administradora no ve otra sede; el dueño ve todas', async () => {
    for (const t of POR_SEDE) {
      const ajena = await como<{ n: string }>('adminA1', `select count(*) as n from public.${t} where sede_id = $1`, [S.A2]);
      expect(Number(ajena.filas[0]?.n), `adminA1 ve ${t} de A2`).toBe(0);
      const propia = await como<{ n: string }>('adminA1', `select count(*) as n from public.${t} where sede_id = $1`, [S.A1]);
      expect(Number(propia.filas[0]?.n), `adminA1 ve ${t} de A1`).toBeGreaterThan(0);
      const dueno = await como<{ n: string }>('duenoA', `select count(distinct sede_id) as n from public.${t}`);
      expect(Number(dueno.filas[0]?.n), `duenoA ve ${t} de sus dos sedes`).toBe(2);
    }
    const sedes = await como<{ id: string }>('adminA1', 'select id from public.sedes');
    expect(sedes.filas.map((s) => s.id)).toEqual([S.A1]);
    const lineas = await como<{ n: string }>('adminA1', 'select count(*) as n from public.movimiento_pagos');
    expect(Number(lineas.filas[0]?.n)).toBe(1);
  });

  it('la administradora no ve los bolsillos del negocio (del dueño)', async () => {
    const admin = await como<{ n: string }>('adminA1', 'select count(*) as n from public.bolsillos where sede_id is null');
    expect(Number(admin.filas[0]?.n)).toBe(0);
    const dueno = await como<{ n: string }>('duenoA', 'select count(*) as n from public.bolsillos where sede_id is null');
    expect(Number(dueno.filas[0]?.n)).toBe(1);
  });

  it('nadie lee directo el resultado del cierre, alertas, deudas, auditoría ni dispositivos (C1)', async () => {
    for (const t of PROTEGIDAS) expect(legibles, `authenticated lee ${t}`).not.toContain(t);
    expect(await conPrivilegio('anon', 'SELECT'), 'anon lee alguna tabla').toEqual([]);
    for (const quien of ['duenoA', 'adminA1'] as const) {
      expect((await como(quien, 'select * from public.cierres limit 1')).error?.code).toBe('42501');
    }
  });

  it('la administradora no ve abonos de fiados ni ingresos a la app', async () => {
    for (const t of ['abonos_fiado', 'ingresos_app']) {
      const r = await como<{ n: string }>('adminA1', `select count(*) as n from public.${t}`);
      expect(Number(r.filas[0]?.n), t).toBe(0);
    }
  });

  it('nadie escribe directo en las tablas de operación (C2)', async () => {
    const configuracion = ['sedes', 'parametros', 'bolsillos', 'categorias_producto', 'productos', 'precios_sede',
      'presentaciones', 'grupos_salida', 'categorias_salida', 'motivos_frecuentes', 'proveedores', 'clientes',
      'tipos_envase', 'producto_envase', 'categorias_ingreso'];
    // Spec 006: clientes y proveedores se crean directo, pero solo se editan con funciones (editar_cliente/editar_proveedor)
    const soloCrear = ['clientes', 'proveedores'];
    // Solo la configuración (con regla de dueño) admite escribir; nada más, ni para anon
    expect(await conPrivilegio('authenticated', 'INSERT')).toEqual([...configuracion].sort());
    expect(await conPrivilegio('authenticated', 'UPDATE')).toEqual(configuracion.filter((t) => !soloCrear.includes(t)).sort());
    expect(await conPrivilegio('anon', 'INSERT')).toEqual([]);
    expect(await conPrivilegio('anon', 'UPDATE')).toEqual([]);
    for (const quien of ['duenoA', 'adminA1'] as const) {
      for (const t of ['movimientos', 'cierres', 'turnos', 'personas']) {
        expect((await como(quien, `insert into public.${t} default values`)).error?.code, `${quien} inserta ${t}`).toBe('42501');
      }
    }
  });

  it('la configuración la cambia solo el dueño y solo en su negocio', async () => {
    const admin = await como('adminA1', `update public.productos set nombre = nombre || '!' returning id`);
    expect(admin.filas.length).toBe(0);
    const adminCrea = await como('adminA1',
      `insert into public.categorias_producto (negocio_id, nombre) values ($1, 'X')`, [N.A]);
    expect(adminCrea.error?.code).toBe('42501');
    const dueno = await como('duenoA', `update public.productos set nombre = nombre || '!' returning id`);
    expect(dueno.filas.length).toBe(2);
    const otroNegocio = await como('duenoA',
      `insert into public.categorias_producto (negocio_id, nombre) values ($1, 'X')`, [N.B]);
    expect(otroNegocio.error?.code).toBe('42501');
    const mover = await como('duenoA', `update public.productos set negocio_id = $1`, [N.B]);
    expect(mover.error?.code).toBe('42501');
  });

  it('una persona desactivada no ve nada', async () => {
    expect(await visibles('inactivaA1', () => 'true')).toEqual([]);
  });

  it('los cambios de configuración quedan en la auditoría, sin secretos', async () => {
    await db.query('savepoint aud');
    await db.query(`update public.productos set activo = false where negocio_id = '${N.A}'`);
    const r = await db.query<{ n: string }>(
      `select count(*) as n from public.auditoria where negocio_id = $1 and tabla = 'productos' and accion = 'UPDATE'`, [N.A]);
    const secretos = await db.query<{ n: string }>(
      `select count(*) as n from public.auditoria where tabla = 'dispositivos' and (datos ? 'pin_hash' or datos ? 'k_disp')`);
    await db.query('rollback to savepoint aud');
    expect(Number(r.rows[0]?.n)).toBe(2);
    expect(Number(secretos.rows[0]?.n)).toBe(0);
  });

  describe('fotos (T013)', () => {
    const ruta = (neg: string, sede: string) => `${neg}/${sede}/2026-12/${randomUUID()}.webp`;
    const subir = (quien: Quien, nombre: string) =>
      como(quien, `insert into storage.objects (bucket_id, name, owner_id) values ('fotos', $1, auth.uid()::text)`, [nombre]);

    it('la administradora sube fotos solo a su negocio y su sede', async () => {
      expect((await subir('adminA1', ruta(N.A, S.A1))).error).toBeNull();
      expect((await subir('adminA1', ruta(N.A, S.A2))).error?.code).toBe('42501');
      expect((await subir('adminA1', ruta(N.B, S.B1))).error?.code).toBe('42501');
      expect((await subir('adminA1', `${N.A}/${S.A1}/foto.png`)).error?.code).toBe('42501');
      expect((await subir('anon', ruta(N.A, S.A1))).error).not.toBeNull();
    });

    it('el dueño sube a cualquier sede de su negocio, nunca a otro negocio', async () => {
      expect((await subir('duenoA', ruta(N.A, S.A2))).error).toBeNull();
      expect((await subir('duenoA', ruta(N.B, S.B1))).error?.code).toBe('42501');
    });

    it('nadie ve fotos de otra sede u otro negocio, ni las cambia o borra', async () => {
      await db.query('savepoint fotos');
      const nombre = ruta(N.A, S.A2);
      await db.query(`insert into storage.objects (bucket_id, name) values ('fotos', $1)`, [nombre]);
      const admin = await como<{ n: string }>('adminA1', `select count(*) as n from storage.objects where name = $1`, [nombre]);
      const otro = await como<{ n: string }>('duenoB', `select count(*) as n from storage.objects where name = $1`, [nombre]);
      const dueno = await como<{ n: string }>('duenoA', `select count(*) as n from storage.objects where name = $1`, [nombre]);
      const borrar = await como('duenoA', `delete from storage.objects where name = $1 returning name`, [nombre]);
      const cambiar = await como('duenoA', `update storage.objects set name = name || 'x' where name = $1 returning name`, [nombre]);
      await db.query('rollback to savepoint fotos');
      expect(Number(admin.filas[0]?.n)).toBe(0);
      expect(Number(otro.filas[0]?.n)).toBe(0);
      expect(Number(dueno.filas[0]?.n)).toBe(1);
      expect(borrar.filas.length).toBe(0);
      expect(cambiar.filas.length).toBe(0);
    });
  });
});
