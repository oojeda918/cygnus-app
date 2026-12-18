-- Migración 3 · Reglas de seguridad (T011)
-- A6 aislamiento por negocio · C1 lecturas protegidas · C2 nadie escribe directo
-- Regla 3 inmutables · "Ninguna tabla permite borrar".

-- ── Quién soy (se lee de personas por auth.uid(), nunca de user_metadata) ──
create function privado.mi_persona() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.personas p where p.auth_user_id = auth.uid() and p.activa
$$;

create function privado.mi_negocio() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.negocio_id from public.personas p where p.auth_user_id = auth.uid() and p.activa
$$;

create function privado.mi_sede() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.sede_id from public.personas p where p.auth_user_id = auth.uid() and p.activa
$$;

create function privado.es_dueno() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select p.perfil = 'dueno' from public.personas p where p.auth_user_id = auth.uid() and p.activa),
    false)
$$;

revoke all on all functions in schema privado from public;
grant usage on schema privado to authenticated;
grant execute on function privado.mi_persona(), privado.mi_negocio(), privado.mi_sede(), privado.es_dueno()
  to authenticated;

-- ── Sin permisos por defecto: todo se concede a mano ──────────────────────
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges for role postgres in schema privado revoke execute on functions from public;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

-- RLS en todas las tablas (también en las que no tienen permiso: defensa en profundidad)
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ── Lectura ───────────────────────────────────────────────────────────────
-- C1: SIN lectura para authenticated: cierres, cierre_dinero, cierre_lineas, deudas,
-- decisiones_diferencia, alertas, correcciones, auditoria, dispositivos.
-- Se leen solo con funciones según el perfil (bloques siguientes).

grant select on
  public.negocios, public.sedes, public.personas, public.parametros, public.bolsillos,
  public.categorias_producto, public.productos, public.precios_sede, public.presentaciones,
  public.grupos_salida, public.categorias_salida, public.motivos_frecuentes,
  public.proveedores, public.clientes, public.tipos_envase, public.producto_envase,
  public.turnos, public.turno_existencias, public.ajustes, public.ajuste_lineas,
  public.facturas_proveedor, public.compra_lineas, public.movimientos, public.movimiento_pagos,
  public.pagos_factura, public.fiado_lineas, public.envase_movimientos,
  public.solicitudes_correccion, public.abonos_fiado, public.ingresos_app
to authenticated;

create policy leer on public.negocios for select to authenticated
  using (id = (select privado.mi_negocio()));

create policy leer on public.sedes for select to authenticated
  using (negocio_id = (select privado.mi_negocio())
         and ((select privado.es_dueno()) or id = (select privado.mi_sede())));

create policy leer on public.personas for select to authenticated
  using (negocio_id = (select privado.mi_negocio())
         and ((select privado.es_dueno()) or sede_id = (select privado.mi_sede())
              or id = (select privado.mi_persona())));

create policy leer on public.parametros for select to authenticated
  using (negocio_id = (select privado.mi_negocio())
         and (sede_id is null or (select privado.es_dueno()) or sede_id = (select privado.mi_sede())));

-- Catálogos del negocio: todos los del negocio los ven
do $$
declare t text;
begin
  foreach t in array array['categorias_producto', 'productos', 'presentaciones', 'grupos_salida',
    'categorias_salida', 'motivos_frecuentes', 'proveedores', 'clientes', 'tipos_envase', 'producto_envase']
  loop
    execute format($p$create policy leer on public.%I for select to authenticated
      using (negocio_id = (select privado.mi_negocio()))$p$, t);
  end loop;
end $$;

-- Por sede: el dueño ve todas; los demás solo la suya.
-- Bolsillos sin sede (del negocio) solo los ve el dueño.
do $$
declare t text;
begin
  foreach t in array array['bolsillos', 'precios_sede', 'turnos', 'ajustes',
    'facturas_proveedor', 'movimientos', 'envase_movimientos']
  loop
    execute format($p$create policy leer on public.%I for select to authenticated
      using (negocio_id = (select privado.mi_negocio())
             and ((select privado.es_dueno()) or sede_id = (select privado.mi_sede())))$p$, t);
  end loop;
end $$;

-- Líneas: se ven si se ve el registro padre (la regla del padre aplica dentro del exists)
create policy leer on public.turno_existencias for select to authenticated
  using (negocio_id = (select privado.mi_negocio())
         and exists (select 1 from public.turnos p where p.negocio_id = turno_existencias.negocio_id and p.id = turno_existencias.turno_id));
create policy leer on public.ajuste_lineas for select to authenticated
  using (negocio_id = (select privado.mi_negocio())
         and exists (select 1 from public.ajustes p where p.negocio_id = ajuste_lineas.negocio_id and p.id = ajuste_lineas.ajuste_id));
create policy leer on public.compra_lineas for select to authenticated
  using (negocio_id = (select privado.mi_negocio())
         and exists (select 1 from public.facturas_proveedor p where p.negocio_id = compra_lineas.negocio_id and p.id = compra_lineas.factura_id));
create policy leer on public.pagos_factura for select to authenticated
  using (negocio_id = (select privado.mi_negocio())
         and exists (select 1 from public.facturas_proveedor p where p.negocio_id = pagos_factura.negocio_id and p.id = pagos_factura.factura_id));
create policy leer on public.movimiento_pagos for select to authenticated
  using (negocio_id = (select privado.mi_negocio())
         and exists (select 1 from public.movimientos p where p.negocio_id = movimiento_pagos.negocio_id and p.id = movimiento_pagos.movimiento_id));
create policy leer on public.fiado_lineas for select to authenticated
  using (negocio_id = (select privado.mi_negocio())
         and exists (select 1 from public.movimientos p where p.negocio_id = fiado_lineas.negocio_id and p.id = fiado_lineas.movimiento_id));

create policy leer on public.solicitudes_correccion for select to authenticated
  using (negocio_id = (select privado.mi_negocio())
         and ((select privado.es_dueno()) or solicitada_por = (select privado.mi_persona())));

-- Solo el dueño
create policy leer on public.abonos_fiado for select to authenticated
  using (negocio_id = (select privado.mi_negocio()) and (select privado.es_dueno()));
create policy leer on public.ingresos_app for select to authenticated
  using (negocio_id = (select privado.mi_negocio()) and (select privado.es_dueno()));

-- ── Escritura de configuración: solo el dueño, dentro de su negocio ───────
-- Sin DELETE para nadie: lo usado se archiva (activo = false).
-- personas, negocios y dispositivos: solo por la Edge Function y funciones del servidor.
do $$
declare t text;
begin
  foreach t in array array['sedes', 'parametros', 'bolsillos', 'categorias_producto', 'productos',
    'precios_sede', 'presentaciones', 'grupos_salida', 'categorias_salida', 'motivos_frecuentes',
    'proveedores', 'clientes', 'tipos_envase', 'producto_envase']
  loop
    execute format('grant insert, update on public.%I to authenticated', t);
    execute format($p$create policy dueno_crea on public.%I for insert to authenticated
      with check (negocio_id = (select privado.mi_negocio()) and (select privado.es_dueno()))$p$, t);
    execute format($p$create policy dueno_cambia on public.%I for update to authenticated
      using (negocio_id = (select privado.mi_negocio()) and (select privado.es_dueno()))
      with check (negocio_id = (select privado.mi_negocio()) and (select privado.es_dueno()))$p$, t);
  end loop;
end $$;

-- ── Inmutables 🔒: ni el rol de servicio los cambia ni los borra ──────────
create function privado.bloquear_cambio() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'No se puede % en % (registro inmutable)', lower(tg_op), tg_table_name
    using errcode = '42501', hint = 'Para corregir, el dueño registra una corrección.';
end $$;

do $$
declare t text;
begin
  foreach t in array array['turno_existencias', 'ajustes', 'ajuste_lineas', 'facturas_proveedor',
    'compra_lineas', 'movimientos', 'movimiento_pagos', 'pagos_factura', 'fiado_lineas', 'abonos_fiado',
    'envase_movimientos', 'cierres', 'cierre_dinero', 'cierre_lineas', 'deudas', 'decisiones_diferencia',
    'solicitudes_correccion', 'correcciones', 'auditoria', 'ingresos_app']
  loop
    execute format('create trigger inmutable before update or delete on public.%I
      for each row execute function privado.bloquear_cambio()', t);
  end loop;
end $$;

-- Ninguna tabla se vacía con TRUNCATE
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('create trigger sin_truncate before truncate on public.%I
      for each statement execute function privado.bloquear_cambio()', t);
  end loop;
end $$;

-- Tablas que cambian pero no se borran
do $$
declare t text;
begin
  foreach t in array array['negocios', 'sedes', 'personas', 'dispositivos', 'turnos', 'alertas']
  loop
    execute format('create trigger sin_borrar before delete on public.%I
      for each row execute function privado.bloquear_cambio()', t);
  end loop;
end $$;

-- Turnos: solo cambian estado, cerrado_en y version; un turno cerrado no se reabre
create function privado.turno_solo_estado() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - array['estado', 'cerrado_en', 'version'])
     is distinct from (to_jsonb(old) - array['estado', 'cerrado_en', 'version']) then
    raise exception 'En un turno solo cambian el estado y la versión' using errcode = '42501';
  end if;
  if old.estado = 'cerrado' then
    raise exception 'Un turno cerrado no se reabre' using errcode = '42501';
  end if;
  if new.version < old.version then
    raise exception 'La versión del turno no retrocede' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger solo_estado before update on public.turnos
  for each row execute function privado.turno_solo_estado();

-- Alertas: solo cambia "vista"
create function privado.alerta_solo_vista() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - 'vista') is distinct from (to_jsonb(old) - 'vista') then
    raise exception 'En una alerta solo cambia "vista"' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger solo_vista before update on public.alertas
  for each row execute function privado.alerta_solo_vista();

-- Nadie mueve un registro de negocio
create function privado.negocio_fijo() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.negocio_id is distinct from old.negocio_id or new.id is distinct from old.id then
    raise exception 'No se puede cambiar el negocio ni el id' using errcode = '42501';
  end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['sedes', 'personas', 'parametros', 'dispositivos', 'bolsillos',
    'categorias_producto', 'productos', 'precios_sede', 'presentaciones', 'grupos_salida',
    'categorias_salida', 'motivos_frecuentes', 'proveedores', 'clientes', 'tipos_envase']
  loop
    execute format('create trigger negocio_fijo before update on public.%I
      for each row execute function privado.negocio_fijo()', t);
  end loop;
end $$;
