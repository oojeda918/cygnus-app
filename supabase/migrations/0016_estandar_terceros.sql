-- Spec 006 · Fase 2 (revisión del arquitecto, 2026-12-18).
-- Terceros editables por funciones (con bitácora en auditoria), orígenes de ingreso configurables,
-- fotos opcionales y validadas, guardas de integridad y arreglos de seguridad. Nada se borra ni se rehace.

-- ── Celulares: una sola regla de limpieza para personas, clientes y proveedores ──
create function privado.normalizar_celular(p text) returns text
language sql immutable set search_path = '' as $$
  select case when length(regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g')) between 7 and 15
              then regexp_replace(coalesce(p, ''), '[^0-9+]', '', 'g') end
$$;
update public.clientes set celular = privado.normalizar_celular(celular) where celular is not null;
update public.proveedores set celular = privado.normalizar_celular(celular) where celular is not null;
update public.personas set celular = privado.normalizar_celular(celular) where celular is not null;
alter table public.clientes drop constraint if exists clientes_celular_check;
alter table public.proveedores drop constraint if exists proveedores_celular_check;
alter table public.personas drop constraint if exists personas_celular_check;
alter table public.clientes add constraint clientes_celular_check check (celular ~ '^\+?[0-9]{7,15}$');
alter table public.proveedores add constraint proveedores_celular_check check (celular ~ '^\+?[0-9]{7,15}$');
alter table public.personas add constraint personas_celular_check check (celular ~ '^\+?[0-9]{7,15}$');

-- ── Datos nuevos ──
alter table public.proveedores add column if not exists nit text check (nit ~ '^[0-9.-]{5,20}$');
alter table public.clientes add column if not exists plazo_dias integer check (plazo_dias > 0);  -- nulo = parámetro plazo_fiado_dias
create unique index if not exists clientes_nombre_unico on public.clientes (negocio_id, lower(trim(nombre)));

-- ── Clientes y proveedores se editan solo con funciones (antes el dueño podía reescribir creado_por/creado_en) ──
revoke update on public.clientes, public.proveedores from authenticated;

create or replace function public.editar_cliente(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.exigir_dueno(); c public.clientes;
begin
  select * into c from public.clientes where id = (p ->> 'id')::uuid and negocio_id = yo.negocio_id for update;
  if not found then raise exception 'NO_EXISTE' using errcode = '22023'; end if;
  if p ? 'nombre' and length(trim(coalesce(p ->> 'nombre', ''))) = 0 then raise exception 'FALTA_NOMBRE' using errcode = '22023'; end if;
  if p ? 'celular' and nullif(trim(p ->> 'celular'), '') is not null and privado.normalizar_celular(p ->> 'celular') is null then
    raise exception 'CELULAR_INVALIDO' using errcode = '22023';
  end if;
  update public.clientes set
    nombre = case when p ? 'nombre' then trim(p ->> 'nombre') else nombre end,
    celular = case when p ? 'celular' then privado.normalizar_celular(p ->> 'celular') else celular end,
    cupo = case when p ? 'cupo' then nullif((p ->> 'cupo')::bigint, 0) else cupo end,
    plazo_dias = case when p ? 'plazo_dias' then nullif((p ->> 'plazo_dias')::int, 0) else plazo_dias end,
    activo = case when p ? 'activo' then (p ->> 'activo')::boolean else activo end,
    revisado_por_dueno = true
  where id = c.id;
exception when unique_violation then raise exception 'NOMBRE_REPETIDO' using errcode = '22023';
end $$;

create or replace function public.editar_proveedor(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.exigir_dueno(); v public.proveedores;
begin
  select * into v from public.proveedores where id = (p ->> 'id')::uuid and negocio_id = yo.negocio_id for update;
  if not found then raise exception 'NO_EXISTE' using errcode = '22023'; end if;
  if p ? 'nombre' and length(trim(coalesce(p ->> 'nombre', ''))) = 0 then raise exception 'FALTA_NOMBRE' using errcode = '22023'; end if;
  if p ? 'celular' and nullif(trim(p ->> 'celular'), '') is not null and privado.normalizar_celular(p ->> 'celular') is null then
    raise exception 'CELULAR_INVALIDO' using errcode = '22023';
  end if;
  if p ? 'dias_credito' and coalesce((p ->> 'dias_credito')::int, -1) < 0 then raise exception 'VALOR_INVALIDO' using errcode = '22023'; end if;
  update public.proveedores set
    nombre = case when p ? 'nombre' then trim(p ->> 'nombre') else nombre end,
    celular = case when p ? 'celular' then privado.normalizar_celular(p ->> 'celular') else celular end,
    nit = case when p ? 'nit' then nullif(trim(p ->> 'nit'), '') else nit end,
    dias_credito = case when p ? 'dias_credito' then (p ->> 'dias_credito')::int else dias_credito end,
    activo = case when p ? 'activo' then (p ->> 'activo')::boolean else activo end
  where id = v.id;
exception
  when unique_violation then raise exception 'NOMBRE_REPETIDO' using errcode = '22023';
  when check_violation then raise exception 'DATO_INVALIDO' using errcode = '22023';
end $$;

-- Persona: cambia solo lo que llega. No se cambia sede ni perfil a quien tiene un turno abierto.
drop function if exists public.editar_persona(uuid, text, uuid, bigint);
create or replace function public.editar_persona(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.exigir_dueno(); x public.personas;
begin
  select * into x from public.personas where id = (p ->> 'id')::uuid and negocio_id = yo.negocio_id and perfil <> 'dueno' for update;
  if not found then raise exception 'PERSONA_INVALIDA' using errcode = '22023'; end if;
  if p ? 'nombre' and length(trim(coalesce(p ->> 'nombre', ''))) = 0 then raise exception 'FALTA_NOMBRE' using errcode = '22023'; end if;
  if p ? 'sede' and not exists (select 1 from public.sedes where id = (p ->> 'sede')::uuid and negocio_id = yo.negocio_id) then
    raise exception 'SEDE_INVALIDA' using errcode = '22023';
  end if;
  if p ? 'perfil' and p ->> 'perfil' not in ('administradora', 'empleado') then raise exception 'PERFIL_INVALIDO' using errcode = '22023'; end if;
  if ((p ? 'sede' and (p ->> 'sede')::uuid is distinct from x.sede_id) or (p ? 'perfil' and p ->> 'perfil' <> x.perfil))
     and exists (select 1 from public.turnos where responsable_id = x.id and estado = 'abierto') then
    raise exception 'TURNO_ABIERTO' using errcode = '22023';
  end if;
  if p ? 'celular' and nullif(trim(p ->> 'celular'), '') is not null and privado.normalizar_celular(p ->> 'celular') is null then
    raise exception 'CELULAR_INVALIDO' using errcode = '22023';
  end if;
  update public.personas set
    nombre = case when p ? 'nombre' then trim(p ->> 'nombre') else nombre end,
    sede_id = case when p ? 'sede' then (p ->> 'sede')::uuid else sede_id end,
    perfil = case when p ? 'perfil' then p ->> 'perfil' else perfil end,
    celular = case when p ? 'celular' then privado.normalizar_celular(p ->> 'celular') else celular end,
    valor_turno = case when p ? 'valor_turno' then nullif((p ->> 'valor_turno')::bigint, 0) else valor_turno end
  where id = x.id;
  if p ? 'activa' and (p ->> 'activa')::boolean <> x.activa then
    perform public.cambiar_activa(x.id, (p ->> 'activa')::boolean);
  end if;
end $$;
revoke all on function public.editar_persona(jsonb), public.editar_cliente(jsonb), public.editar_proveedor(jsonb) from public, anon;
grant execute on function public.editar_persona(jsonb), public.editar_cliente(jsonb), public.editar_proveedor(jsonb) to authenticated;

-- ── Historial de cambios de un registro (lee la bitácora; solo el dueño) ──
create or replace function public.historial_registro(p_tabla text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare yo public.personas := privado.exigir_dueno();
begin
  if p_tabla not in ('personas', 'clientes', 'proveedores', 'productos', 'bolsillos', 'categorias_salida', 'categorias_ingreso') then
    raise exception 'TABLA_INVALIDA' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('cuando', a.creado_en, 'accion', a.accion,
             'quien', (select nombre from public.personas where id = a.persona_id),
             'cambios', case when a.accion = 'UPDATE' then (
                select coalesce(jsonb_object_agg(k, jsonb_build_object('antes', a.datos -> 'antes' -> k, 'despues', a.datos -> 'despues' -> k)), '{}')
                from jsonb_object_keys(a.datos -> 'despues') k
                where (a.datos -> 'antes' -> k) is distinct from (a.datos -> 'despues' -> k)) end)
           order by a.creado_en desc)
    from public.auditoria a
    where a.negocio_id = yo.negocio_id and a.tabla = p_tabla and a.registro = p_id::text), '[]');
end $$;
revoke all on function public.historial_registro(text, uuid) from public, anon;
grant execute on function public.historial_registro(text, uuid) to authenticated;

-- ── Orígenes del ingreso de plata (FR-003): los configura el dueño ──
create table public.categorias_ingreso (
  id              uuid not null default gen_random_uuid(),
  negocio_id      uuid not null references public.negocios (id),
  nombre          text not null check (length(trim(nombre)) > 0),
  orden           integer not null default 0,
  exige_concepto  boolean not null default false,
  archivada       boolean not null default false,
  primary key (id),
  unique (negocio_id, id),
  unique (negocio_id, nombre)
);
alter table public.categorias_ingreso enable row level security;
grant select, insert, update on public.categorias_ingreso to authenticated;
create policy leer on public.categorias_ingreso for select to authenticated using (negocio_id = (select privado.mi_negocio()));
create policy dueno_crea on public.categorias_ingreso for insert to authenticated
  with check (negocio_id = (select privado.mi_negocio()) and (select privado.es_dueno()));
create policy dueno_cambia on public.categorias_ingreso for update to authenticated
  using (negocio_id = (select privado.mi_negocio()) and (select privado.es_dueno()))
  with check (negocio_id = (select privado.mi_negocio()) and (select privado.es_dueno()));
create trigger auditar after insert or update or delete on public.categorias_ingreso for each row execute function privado.auditar();
create trigger negocio_fijo before update on public.categorias_ingreso for each row execute function privado.negocio_fijo();
create trigger sin_truncate before truncate on public.categorias_ingreso for each statement execute function privado.bloquear_cambio();
create trigger sin_borrar before delete on public.categorias_ingreso for each row execute function privado.bloquear_cambio();

insert into public.categorias_ingreso (negocio_id, nombre, orden, exige_concepto)
select n.id, x.nombre, x.orden, x.exige from public.negocios n
cross join (values ('El dueño trajo sencillo', 1, false), ('Préstamo', 2, true), ('Devolución', 3, true), ('Otro', 4, true)) as x(nombre, orden, exige)
on conflict do nothing;

alter table public.movimientos add column if not exists categoria_ingreso_id uuid;
alter table public.movimientos add constraint movimientos_categoria_ingreso_fk
  foreign key (negocio_id, categoria_ingreso_id) references public.categorias_ingreso (negocio_id, id);
alter table public.movimientos add constraint movimientos_categoria_ingreso_tipo
  check (categoria_ingreso_id is null or tipo = 'entrada_base');

-- ── Mensajes de WhatsApp nuevos (editables en Ajustes) ──
insert into public.parametros (negocio_id, sede_id, clave, valor)
select n.id, null, x.clave, to_jsonb(x.texto) from public.negocios n
cross join (values ('mensaje_cobro_fiado', 'Hola {nombre}, te recordamos que tienes un fiado pendiente de {valor} en {sede}. Cuando puedas, pásate a pagarlo. Gracias.'), ('mensaje_recibo_fiado', 'Hola {nombre}, quedó registrado tu fiado de {valor} del {fecha} en {sede}: {detalle}. Si algo no está bien, avísale {dueno}.')) as x(clave, texto)
on conflict do nothing;

-- ── Guardas de integridad ──
create function privado.bolsillo_sede_fija() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.sede_id is distinct from old.sede_id then
    raise exception 'Un bolsillo no cambia de sede (reescribiría cierres pasados)' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger sede_fija before update on public.bolsillos for each row execute function privado.bolsillo_sede_fija();

create function privado.rol_sistema_fijo() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.rol_sistema is distinct from old.rol_sistema then
    raise exception 'El rol de una categoría del sistema no se cambia' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger rol_fijo before update on public.categorias_salida for each row execute function privado.rol_sistema_fijo();

-- Fotos sin sede (abonos de fiado): deben ser del negocio
create function privado.validar_fotos_negocio(p_fotos text[], p_negocio uuid) returns text[]
language plpgsql stable set search_path = '' as $$
declare f text;
begin
  foreach f in array coalesce(p_fotos, '{}') loop
    if not privado.ruta_foto_valida(f) or f not like p_negocio::text || '/%' then
      raise exception 'FOTO_INVALIDA' using errcode = '22023';
    end if;
  end loop;
  return coalesce(p_fotos, '{}');
end $$;

-- ── Funciones que cambian ──
create or replace function public.crear_cliente(p_id uuid, p_nombre text, p_celular text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.yo(); v_existente uuid;
begin
  if exists (select 1 from public.clientes where id = p_id and negocio_id = yo.negocio_id) then return p_id; end if;
  -- 006: sin duplicados por nombre; si ya existe, se usa el existente
  select id into v_existente from public.clientes where negocio_id = yo.negocio_id and lower(trim(nombre)) = lower(trim(p_nombre));
  if v_existente is not null then return v_existente; end if;
  insert into public.clientes (id, negocio_id, nombre, celular, creado_por, revisado_por_dueno)
  values (p_id, yo.negocio_id, trim(p_nombre), privado.normalizar_celular(p_celular), yo.id, yo.perfil = 'dueno');
  if yo.perfil <> 'dueno' then
    perform privado.alerta(yo.negocio_id, yo.sede_id, 'cliente_nuevo', 'clientes', p_id, jsonb_build_object('quien', yo.nombre, 'cliente', trim(p_nombre)));
  end if;
  return p_id;
end $$;

create or replace function public.guardar_celular(p_persona uuid, p_celular text) returns void
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.yo(); limpio text := privado.normalizar_celular(p_celular);
begin
  if limpio is null then raise exception 'CELULAR_INVALIDO' using errcode = '22023'; end if;
  update public.personas set celular = limpio
  where id = p_persona and negocio_id = yo.negocio_id
    and (yo.perfil = 'dueno' or (sede_id = yo.sede_id and (perfil = 'empleado' or id = yo.id)));  -- 006: no la de otra administradora
  if not found then raise exception 'FALTA_PERSONA' using errcode = '22023'; end if;
end $$;

create or replace function public.marcar_recibo(p_movimiento uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.yo();
begin
  if not exists (select 1 from public.movimientos where id = p_movimiento and negocio_id = yo.negocio_id
                 and (yo.perfil = 'dueno' or sede_id = yo.sede_id)) then
    raise exception 'REGISTRO_INVALIDO' using errcode = '22023';
  end if;
  insert into public.recibos (negocio_id, movimiento_id, abierto_por) values (yo.negocio_id, p_movimiento, yo.id)
  on conflict do nothing;
end $$;

create or replace function public.abrir_turno(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.yo();
  v_id uuid := (p ->> 'id')::uuid;
  sede uuid := case when yo.perfil = 'dueno' then coalesce((p ->> 'sede')::uuid, yo.sede_id) else yo.sede_id end;
  base bigint := (p ->> 'base')::bigint;
  info jsonb;
  registrada bigint;
  entrego uuid;
  fotos text[];
  lineas jsonb := coalesce(p -> 'lineas', '[]');
  l jsonb;
  hay_dif boolean;
  ajuste uuid;
  tz text;
  corte text;
  precio bigint;
  previa int;
begin
  if exists (select 1 from public.turnos where id = v_id and negocio_id = yo.negocio_id) then
    return jsonb_build_object('turno', v_id);                                  -- idempotente
  end if;
  if yo.perfil not in ('dueno', 'administradora') then raise exception 'SIN_PERMISO' using errcode = '42501'; end if;
  perform 1 from public.sedes where id = sede and negocio_id = yo.negocio_id and activa for update;
  if not found then raise exception 'SEDE_INVALIDA' using errcode = '22023'; end if;
  if exists (select 1 from public.turnos where sede_id = sede and estado = 'abierto') then
    raise exception 'TURNO_ABIERTO' using errcode = '23505',
      hint = (select pe.nombre from public.turnos t join public.personas pe on pe.id = t.responsable_id where t.sede_id = sede and t.estado = 'abierto');
  end if;
  if base is null or base < 0 then raise exception 'BASE_INVALIDA' using errcode = '22023'; end if;

  info := public.info_apertura(sede);
  registrada := (info ->> 'base_registrada')::bigint;
  entrego := (info ->> 'entrego')::uuid;
  hay_dif := base <> registrada or jsonb_array_length(lineas) > 0;
  if hay_dif then
    if length(trim(coalesce(p ->> 'motivo', ''))) = 0 then raise exception 'FALTA_MOTIVO' using errcode = '22023'; end if;
    fotos := privado.validar_fotos(array(select jsonb_array_elements_text(coalesce(p -> 'fotos', '[]'))), yo.negocio_id, sede, 0);  -- 006 FR-002: foto opcional
  end if;

  tz := coalesce(privado.param(yo.negocio_id, sede, 'zona_horaria') #>> '{}', 'America/Bogota');
  corte := coalesce(privado.param(yo.negocio_id, sede, 'hora_corte_dia') #>> '{}', '06:00');
  insert into public.turnos (id, negocio_id, sede_id, responsable_id, fecha_operativa, base_inicial)
  values (v_id, yo.negocio_id, sede, yo.id, ((now() at time zone tz) - corte::interval)::date, base);

  insert into public.turno_existencias (negocio_id, turno_id, producto_id, existencia_inicial, precio)
  select yo.negocio_id, v_id, e.producto_id,
         coalesce((select (x ->> 'real')::int from jsonb_array_elements(lineas) x where (x ->> 'producto')::uuid = e.producto_id limit 1), e.existencia),
         ps.precio
  from privado.existencias_heredadas(sede) e
  join public.precios_sede ps on ps.producto_id = e.producto_id and ps.sede_id = sede;

  if hay_dif then
    ajuste := gen_random_uuid();
    insert into public.ajustes (id, negocio_id, turno_id, sede_id, momento, turno_anterior_id, entrego_id, recibio_id, motivo, fotos, creado_por)
    values (ajuste, yo.negocio_id, v_id, sede, 'apertura',
            (select t.id from public.turnos t where t.sede_id = sede and t.estado = 'cerrado' order by t.cerrado_en desc limit 1),
            entrego, yo.id, trim(p ->> 'motivo'), fotos, yo.id);
    if base <> registrada then
      insert into public.ajuste_lineas (negocio_id, ajuste_id, tipo, registrado, real, diferencia_pesos)
      values (yo.negocio_id, ajuste, 'base', registrada, base, base - registrada);
    end if;
    for l in select * from jsonb_array_elements(lineas) loop
      select te.precio, e.existencia into precio, previa
      from public.turno_existencias te
      join privado.existencias_heredadas(sede) e on e.producto_id = te.producto_id
      where te.turno_id = v_id and te.producto_id = (l ->> 'producto')::uuid;
      if precio is null then raise exception 'PRODUCTO_INVALIDO' using errcode = '22023'; end if;
      if (l ->> 'real')::int < 0 then raise exception 'CANTIDAD_INVALIDA' using errcode = '22023'; end if;
      insert into public.ajuste_lineas (negocio_id, ajuste_id, tipo, producto_id, registrado, real, diferencia_unidades, diferencia_pesos)
      values (yo.negocio_id, ajuste, 'producto', (l ->> 'producto')::uuid, previa, (l ->> 'real')::int,
              (l ->> 'real')::int - previa, ((l ->> 'real')::int - previa) * precio);
    end loop;
    perform privado.alerta(yo.negocio_id, sede, 'ajuste_apertura', 'ajustes', ajuste,
      jsonb_build_object('quien', yo.nombre, 'entrego', info ->> 'entrego_nombre'));
  end if;
  return jsonb_build_object('turno', v_id);
end $$;

create or replace function public.reportar_ajuste_durante(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.yo();
  t public.turnos;
  v_id uuid := (p ->> 'id')::uuid;
  l jsonb;
  s record;
begin
  if exists (select 1 from public.ajustes where id = v_id and negocio_id = yo.negocio_id) then return jsonb_build_object('ajuste', v_id); end if;
  t := privado.turno_operable((p ->> 'turno')::uuid);
  if length(trim(coalesce(p ->> 'motivo', ''))) = 0 then raise exception 'FALTA_MOTIVO' using errcode = '22023'; end if;
  if jsonb_array_length(coalesce(p -> 'lineas', '[]')) = 0 then raise exception 'SIN_LINEAS' using errcode = '22023'; end if;
  insert into public.ajustes (id, negocio_id, turno_id, sede_id, momento, recibio_id, motivo, fotos, creado_por)
  values (v_id, t.negocio_id, t.id, t.sede_id, 'durante', t.responsable_id, trim(p ->> 'motivo'),
          privado.validar_fotos(array(select jsonb_array_elements_text(coalesce(p -> 'fotos', '[]'))), t.negocio_id, t.sede_id, 0), yo.id);
  if (select count(*) <> count(distinct x ->> 'producto') from jsonb_array_elements(p -> 'lineas') x) then
    raise exception 'PRODUCTO_REPETIDO' using errcode = '22023';
  end if;
  for l in select * from jsonb_array_elements(p -> 'lineas') loop
    select * into s from privado.sugeridos(t.id) x where x.producto_id = (l ->> 'producto')::uuid;
    if s.producto_id is null then raise exception 'PRODUCTO_INVALIDO' using errcode = '22023'; end if;
    if (l ->> 'real')::int is null or (l ->> 'real')::int < 0 then raise exception 'CANTIDAD_INVALIDA' using errcode = '22023'; end if;
    if (l ->> 'real')::int = s.sugerido then raise exception 'LINEA_SIN_DIFERENCIA' using errcode = '22023'; end if;
    insert into public.ajuste_lineas (negocio_id, ajuste_id, tipo, producto_id, registrado, real, diferencia_unidades, diferencia_pesos)
    values (t.negocio_id, v_id, 'producto', s.producto_id, s.sugerido, (l ->> 'real')::int,
            (l ->> 'real')::int - (s.sugerido),
            ((l ->> 'real')::int - (s.sugerido)) * s.precio);
  end loop;
  update public.turnos set version = version + 1 where id = t.id;
  perform privado.alerta(t.negocio_id, t.sede_id, 'ajuste_durante', 'ajustes', v_id, jsonb_build_object('quien', yo.nombre));
  return jsonb_build_object('ajuste', v_id);
end $$;

create or replace function public.registrar_abono(p_id uuid, p_cliente uuid, p_valor bigint, p_bolsillo uuid, p_fotos text[] default '{}') returns void
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.exigir_dueno();
begin
  if exists (select 1 from public.abonos_fiado where id = p_id) then return; end if;
  if not exists (select 1 from public.clientes where id = p_cliente and negocio_id = yo.negocio_id) then raise exception 'NO_EXISTE' using errcode = '22023'; end if;
  if not exists (select 1 from public.bolsillos where id = p_bolsillo and negocio_id = yo.negocio_id and activo) then raise exception 'BOLSILLO_INVALIDO' using errcode = '22023'; end if;
  if p_valor is null or p_valor <= 0 then raise exception 'VALOR_INVALIDO' using errcode = '22023'; end if;
  insert into public.abonos_fiado (id, negocio_id, cliente_id, valor, bolsillo_id, fotos, creado_por)
  values (p_id, yo.negocio_id, p_cliente, p_valor, p_bolsillo, privado.validar_fotos_negocio(p_fotos, yo.negocio_id), yo.id);
end $$;

create or replace function public.pagar_factura(p_id uuid, p_factura uuid, p_valor bigint, p_bolsillo uuid, p_fotos text[] default '{}') returns void
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.exigir_dueno();
  f public.facturas_proveedor;
  m public.movimientos;
begin
  if exists (select 1 from public.movimientos where id = p_id) then return; end if;
  select * into f from public.facturas_proveedor where id = p_factura and negocio_id = yo.negocio_id;
  if not found then raise exception 'NO_EXISTE' using errcode = '22023'; end if;
  if p_valor is null or p_valor <= 0 or p_valor > f.total - privado.pagado_factura(f.id) then
    raise exception 'VALOR_INVALIDO' using errcode = '22023';
  end if;
  insert into public.movimientos (id, negocio_id, turno_id, sede_id, tipo, categoria_salida_id, valor, factura_id, fotos, creado_por)
  values (p_id, yo.negocio_id, null, f.sede_id, 'pago_proveedor',
          (select id from public.categorias_salida where negocio_id = yo.negocio_id and rol_sistema = 'pago_proveedor'),
          p_valor, f.id, privado.validar_fotos(p_fotos, yo.negocio_id, f.sede_id, 0), yo.id) returning * into m;
  perform privado.guardar_pagos(m, jsonb_build_array(jsonb_build_object('bolsillo', p_bolsillo, 'valor', p_valor)), true);
  insert into public.pagos_factura (negocio_id, factura_id, movimiento_id, valor) values (yo.negocio_id, f.id, m.id, p_valor);
end $$;

create or replace function public.registrar_movimiento(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.yo();
  t public.turnos;
  m public.movimientos;
  v_id uuid := (p ->> 'id')::uuid;
  tipo text := p ->> 'tipo';
  rol text;
  cat public.categorias_salida;
  sale boolean := coalesce((p ->> 'sale_de_base')::boolean, false);
  va boolean := coalesce((p ->> 'va_a_base')::boolean, false);
  efectivo boolean;
  ori public.categorias_ingreso;
  dia date;
begin
  select * into m from public.movimientos where id = v_id and negocio_id = yo.negocio_id;
  if found then return jsonb_build_object('movimiento', m.id); end if;          -- idempotente
  if tipo not in ('gasto', 'pago_turno', 'vale', 'incentivo', 'entrada_base') then
    raise exception 'TIPO_INVALIDO' using errcode = '22023';
  end if;
  t := privado.turno_operable((p ->> 'turno')::uuid);
  if (p ->> 'valor')::bigint is null or (p ->> 'valor')::bigint <= 0 then raise exception 'VALOR_INVALIDO' using errcode = '22023'; end if;

  rol := case tipo when 'pago_turno' then 'pago_turno' when 'vale' then 'vale' when 'incentivo' then 'incentivo' else null end;
  if tipo = 'entrada_base' then
    sale := false;
    -- 006 FR-003: origen configurable; el concepto solo si el origen lo exige (o si no viene origen, como antes)
    if p ->> 'origen' is not null then
      select * into ori from public.categorias_ingreso where id = (p ->> 'origen')::uuid and negocio_id = t.negocio_id and not archivada;
      if not found then raise exception 'FALTA_ORIGEN' using errcode = '22023'; end if;
    end if;
    if (ori.id is null or ori.exige_concepto) and length(trim(coalesce(p ->> 'concepto', ''))) = 0 then
      raise exception 'FALTA_CONCEPTO' using errcode = '22023';
    end if;
  elsif rol is not null then
    select * into cat from public.categorias_salida where negocio_id = t.negocio_id and rol_sistema = rol;
    va := false;
  else
    select * into cat from public.categorias_salida
    where id = (p ->> 'categoria')::uuid and negocio_id = t.negocio_id and not archivada;
    if not found then raise exception 'FALTA_CATEGORIA' using errcode = '22023'; end if;
    if cat.rol_sistema in ('compra', 'pago_turno', 'vale', 'incentivo', 'pago_proveedor') then
      raise exception 'CATEGORIA_CON_FORMULARIO_PROPIO' using errcode = '22023';
    end if;
    if cat.exige_concepto and length(trim(coalesce(p ->> 'concepto', ''))) = 0 then
      raise exception 'FALTA_CONCEPTO' using errcode = '22023';
    end if;
    va := false;
  end if;
  if tipo in ('pago_turno', 'vale', 'incentivo') and not exists (
      select 1 from public.personas where id = (p ->> 'persona')::uuid and negocio_id = t.negocio_id and activa
        and (sede_id = t.sede_id or yo.perfil = 'dueno')) then  -- 006: solo personas de la sede del turno
    raise exception 'FALTA_PERSONA' using errcode = '22023';
  end if;

  efectivo := exists (select 1 from jsonb_array_elements(coalesce(p -> 'pagos', '[]')) x
                      join public.bolsillos b on b.id = (x ->> 'bolsillo')::uuid and b.es_efectivo
                      where (x ->> 'valor')::bigint > 0);
  if tipo in ('pago_turno', 'vale') and efectivo and jsonb_array_length(coalesce(p -> 'fotos', '[]')) = 0 then
    raise exception 'FALTA_FIRMA' using errcode = '22023';
  end if;

  insert into public.movimientos (id, negocio_id, turno_id, sede_id, tipo, categoria_salida_id, valor, persona_id, concepto,
    sale_de_base, va_a_base, fotos, lat, lon, precision_m, hora_celular, creado_por, categoria_ingreso_id)
  values (v_id, t.negocio_id, t.id, t.sede_id, tipo, cat.id, (p ->> 'valor')::bigint,
    case when tipo in ('pago_turno', 'vale', 'incentivo') then (p ->> 'persona')::uuid end,
    nullif(trim(coalesce(p ->> 'concepto', '')), ''), sale, va,
    privado.validar_fotos(array(select jsonb_array_elements_text(coalesce(p -> 'fotos', '[]'))), t.negocio_id, t.sede_id,
                          case when tipo = 'entrada_base' then 0
                               -- Rondas 18-19: pago de turno y vale no llevan foto; en efectivo llevan la firma de quien recibe (va en fotos)
                               when tipo in ('pago_turno', 'vale') then case when efectivo then 1 else 0 end
                               else 1 end),
    (p ->> 'lat')::numeric, (p ->> 'lon')::numeric, (p ->> 'precision')::numeric, (p ->> 'hora_celular')::timestamptz, yo.id, ori.id)
  returning * into m;

  -- Lo que sale de la base o entra a la base no pasa por los bolsillos
  if not sale and not va then
    perform privado.guardar_pagos(m, p -> 'pagos', yo.perfil = 'dueno');
  end if;
  update public.turnos set version = version + 1 where id = t.id;
  if tipo = 'pago_turno' then
    dia := t.fecha_operativa;
    if exists (select 1 from public.movimientos o join public.turnos ot on ot.id = o.turno_id
               where o.negocio_id = t.negocio_id and o.tipo = 'pago_turno' and o.persona_id = m.persona_id
                 and o.id <> m.id and ot.fecha_operativa = dia and privado.vigente('movimientos', o.id)) then
      perform privado.alerta(t.negocio_id, t.sede_id, 'pago_turno_doble', 'movimientos', m.id,
        jsonb_build_object('quien', yo.nombre, 'persona', (select nombre from public.personas where id = m.persona_id), 'valor', m.valor));
    end if;
    if m.persona_id = yo.id then
      perform privado.alerta(t.negocio_id, t.sede_id, 'pago_turno_propio', 'movimientos', m.id,
        jsonb_build_object('quien', yo.nombre, 'valor', m.valor));
    end if;
  end if;
  if tipo = 'vale' then
    perform privado.alerta(t.negocio_id, t.sede_id, 'vale', 'movimientos', m.id, jsonb_build_object('quien', yo.nombre));
  elsif sale then
    perform privado.alerta(t.negocio_id, t.sede_id, 'salida_base', 'movimientos', m.id, jsonb_build_object('quien', yo.nombre));
  end if;
  return jsonb_build_object('movimiento', m.id);
end $$;
