-- Migración 7 · Funciones del turno: abrir, movimientos, compras, fiados, ajustes y cierre (Bloques D, E, F)
-- Las únicas puertas para escribir operación (C2). Ignoran negocio, sede, creador y hora del celular.
-- Errores con código corto en MAYÚSCULAS (el celular los traduce); nunca incluyen montos esperados (C1).

-- Las salidas netas pueden ser negativas si entra plata que no va a la base
alter table public.cierres drop constraint cierres_total_salidas_check;

-- ── Ayudas ────────────────────────────────────────────────────────────────
create function privado.alerta(p_negocio uuid, p_sede uuid, p_tipo text, p_tabla text, p_id uuid, p_datos jsonb default '{}')
returns void language sql security definer set search_path = '' as $$
  insert into public.alertas (negocio_id, sede_id, tipo, referencia_tabla, referencia_id, datos)
  values (p_negocio, p_sede, p_tipo, p_tabla, p_id, coalesce(p_datos, '{}'));
$$;

-- ¿Anulado por el dueño? (A7: lo vigente se deriva de correcciones)
create function privado.ultima_accion(p_tabla text, p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select accion from public.correcciones
  where referencia_tabla = p_tabla and referencia_id = p_id and accion in ('anular', 'aprobar', 'rechazar')
  order by creado_en desc limit 1
$$;

create function privado.vigente(p_tabla text, p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(privado.ultima_accion(p_tabla, p_id), '') <> 'anular'
$$;

-- Turno abierto sobre el que la persona puede operar (responsable o dueño), bloqueado
create function privado.turno_operable(p_turno uuid, p_bloquear boolean default true) returns public.turnos
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.yo();
  t public.turnos;
begin
  if p_bloquear then
    select * into t from public.turnos where id = p_turno and negocio_id = yo.negocio_id for update;
  else
    select * into t from public.turnos where id = p_turno and negocio_id = yo.negocio_id;
  end if;
  if not found then raise exception 'TURNO_NO_EXISTE' using errcode = '22023'; end if;
  if t.estado <> 'abierto' then raise exception 'TURNO_CERRADO' using errcode = '22023'; end if;
  if yo.perfil <> 'dueno' and t.responsable_id <> yo.id then
    raise exception 'NO_ES_TU_TURNO' using errcode = '42501';
  end if;
  return t;
end $$;

create function privado.validar_fotos(p_fotos text[], p_negocio uuid, p_sede uuid, p_minimo int) returns text[]
language plpgsql stable set search_path = '' as $$
declare f text;
begin
  if coalesce(array_length(p_fotos, 1), 0) < p_minimo then
    raise exception 'FALTA_FOTO' using errcode = '22023';
  end if;
  foreach f in array coalesce(p_fotos, '{}') loop
    if not privado.ruta_foto_valida(f) or f not like p_negocio::text || '/' || p_sede::text || '/%' then
      raise exception 'FOTO_INVALIDA' using errcode = '22023';
    end if;
  end loop;
  return coalesce(p_fotos, '{}');
end $$;

-- Existencias heredadas por producto para la próxima apertura de la sede
create function privado.existencias_heredadas(p_sede uuid)
returns table (producto_id uuid, existencia integer)
language sql stable security definer set search_path = '' as $$
  with ultimo as (
    select c.id, c.creado_en from public.cierres c join public.turnos t on t.id = c.turno_id
    where t.sede_id = p_sede order by c.creado_en desc limit 1
  ),
  base as (
    select cl.producto_id, cl.contado as existencia from public.cierre_lineas cl where cl.cierre_id = (select id from ultimo)
  ),
  dueno as (
    select al.producto_id, sum(al.diferencia_unidades)::int as dif
    from public.ajustes a join public.ajuste_lineas al on al.ajuste_id = a.id
    where a.sede_id = p_sede and a.momento = 'dueno' and al.tipo = 'producto'
      and a.creado_en > coalesce((select creado_en from ultimo), '-infinity')
      and privado.vigente('ajustes', a.id)
    group by al.producto_id
  )
  select ps.producto_id, (coalesce(b.existencia, 0) + coalesce(d.dif, 0))::int
  from public.precios_sede ps
  join public.productos p on p.id = ps.producto_id and p.activo
  left join base b on b.producto_id = ps.producto_id
  left join dueno d on d.producto_id = ps.producto_id
  where ps.sede_id = p_sede and ps.activo_en_sede
$$;

-- Sugerido del cierre por producto = existencia inicial + compras del turno ± ajustes durante el turno
create function privado.sugeridos(p_turno uuid)
returns table (producto_id uuid, existencia_inicial integer, compras integer, ajustes integer, sugerido integer, precio bigint)
language sql stable security definer set search_path = '' as $$
  select x.producto_id, x.existencia_inicial, x.compras, x.ajustes, x.existencia_inicial + x.compras + x.ajustes, x.precio
  from (
  select te.producto_id, te.existencia_inicial,
    coalesce((select sum(cl.unidades) from public.compra_lineas cl join public.facturas_proveedor f on f.id = cl.factura_id
              where f.turno_id = p_turno and cl.producto_id = te.producto_id and privado.vigente('facturas_proveedor', f.id)), 0)::int as compras,
    coalesce((select sum(al.diferencia_unidades) from public.ajuste_lineas al join public.ajustes a on a.id = al.ajuste_id
              where a.turno_id = p_turno and a.momento = 'durante' and al.producto_id = te.producto_id and privado.vigente('ajustes', a.id)), 0)::int as ajustes,
    te.precio
  from public.turno_existencias te where te.turno_id = p_turno
  ) x
$$;

-- Base esperada = base inicial + entradas que van a la base − salidas que salen de la base
create function privado.base_esperada(p_turno uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select t.base_inicial
    + coalesce((select sum(m.valor) from public.movimientos m where m.turno_id = t.id and m.va_a_base and privado.vigente('movimientos', m.id)), 0)
    - coalesce((select sum(m.valor) from public.movimientos m where m.turno_id = t.id and m.sale_de_base and privado.vigente('movimientos', m.id)), 0)
  from public.turnos t where t.id = p_turno
$$;

-- Salidas pagadas con plata del turno (bolsillos de la sede); el ingreso de plata que no va a la base resta
create function privado.salidas_turno(p_turno uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case when m.tipo = 'entrada_base' then -mp.valor else mp.valor end), 0)::bigint
  from public.movimientos m
  join public.movimiento_pagos mp on mp.movimiento_id = m.id
  join public.bolsillos b on b.id = mp.bolsillo_id and b.sede_id is not null
  where m.turno_id = p_turno and m.tipo <> 'fiado' and not m.sale_de_base and not m.va_a_base
    and privado.vigente('movimientos', m.id)
$$;

create function privado.fiados_turno(p_turno uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(m.valor), 0)::bigint from public.movimientos m
  where m.turno_id = p_turno and m.tipo = 'fiado' and privado.vigente('movimientos', m.id)
$$;

create function privado.semaforo(p_diferencia bigint, p_umbral bigint) returns text
language sql immutable set search_path = '' as $$
  select case when p_diferencia = 0 then 'verde' when abs(p_diferencia) <= p_umbral then 'amarillo' else 'rojo' end
$$;

-- Guarda los pagos (mixtos) de un movimiento; Σ partes = valor; bolsillos del negocio solo para el dueño
create function privado.guardar_pagos(p_mov public.movimientos, p_pagos jsonb, p_es_dueno boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  pago jsonb;
  suma bigint := 0;
begin
  for pago in select * from jsonb_array_elements(coalesce(p_pagos, '[]')) loop
    if (pago ->> 'valor')::bigint <= 0 then continue; end if;
    if not exists (select 1 from public.bolsillos b where b.id = (pago ->> 'bolsillo')::uuid and b.negocio_id = p_mov.negocio_id
                   and b.activo and (b.sede_id = p_mov.sede_id or (b.sede_id is null and p_es_dueno))) then
      raise exception 'BOLSILLO_INVALIDO' using errcode = '22023';
    end if;
    insert into public.movimiento_pagos (negocio_id, movimiento_id, bolsillo_id, valor)
    values (p_mov.negocio_id, p_mov.id, (pago ->> 'bolsillo')::uuid, (pago ->> 'valor')::bigint);
    suma := suma + (pago ->> 'valor')::bigint;
  end loop;
  if suma <> p_mov.valor then
    raise exception 'PAGOS_NO_SUMAN' using errcode = '22023', hint = 'La suma de los bolsillos debe ser igual al valor.';
  end if;
end $$;

-- ── Apertura (spec 001) ───────────────────────────────────────────────────
-- Lo que la administradora necesita para abrir: base que dejó el último cierre, quién y cuándo,
-- y las existencias registradas (cantidades; no hay pesos esperados aquí).
create function public.info_apertura(p_sede uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  yo public.personas := privado.yo();
  sede uuid := case when yo.perfil = 'dueno' then coalesce(p_sede, yo.sede_id) else yo.sede_id end;
  abierto public.turnos;
  ultimo record;
begin
  if not exists (select 1 from public.sedes where id = sede and negocio_id = yo.negocio_id) then
    raise exception 'SEDE_INVALIDA' using errcode = '22023';
  end if;
  select * into abierto from public.turnos where sede_id = sede and estado = 'abierto';
  select c.base_dejada, c.creado_en, t.responsable_id, pe.nombre into ultimo
  from public.cierres c join public.turnos t on t.id = c.turno_id join public.personas pe on pe.id = t.responsable_id
  where t.sede_id = sede order by c.creado_en desc limit 1;
  return jsonb_build_object(
    'sede', sede,
    'turno_abierto', case when abierto.id is null then null else jsonb_build_object(
        'id', abierto.id, 'responsable', abierto.responsable_id,
        'responsable_nombre', (select nombre from public.personas where id = abierto.responsable_id),
        'abierto_en', abierto.abierto_en, 'es_mio', abierto.responsable_id = yo.id) end,
    'base_registrada', coalesce(ultimo.base_dejada, 0),
    'entrego', ultimo.responsable_id, 'entrego_nombre', ultimo.nombre, 'cerrado_en', ultimo.creado_en,
    'existencias', coalesce((select jsonb_agg(jsonb_build_object('producto', producto_id, 'existencia', existencia))
                             from privado.existencias_heredadas(sede)), '[]'));
end $$;

-- p: {id, sede?, base, motivo?, fotos?[], lineas?[{producto, real}]}
create function public.abrir_turno(p jsonb) returns jsonb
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
    fotos := privado.validar_fotos(array(select jsonb_array_elements_text(coalesce(p -> 'fotos', '[]'))), yo.negocio_id, sede, 1);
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

-- Diferencia de inventario descubierta DURANTE el turno: queda a nombre de quien abrió (FR-014)
-- p: {id, turno, lineas[{producto, real}], motivo, fotos[]}
create function public.reportar_ajuste_durante(p jsonb) returns jsonb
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
  for l in select * from jsonb_array_elements(p -> 'lineas') loop
    select * into s from privado.sugeridos(t.id) x where x.producto_id = (l ->> 'producto')::uuid;
    if s.producto_id is null then raise exception 'PRODUCTO_INVALIDO' using errcode = '22023'; end if;
    insert into public.ajuste_lineas (negocio_id, ajuste_id, tipo, producto_id, registrado, real, diferencia_unidades, diferencia_pesos)
    values (t.negocio_id, v_id, 'producto', s.producto_id, s.sugerido, (l ->> 'real')::int,
            (l ->> 'real')::int - (s.sugerido),
            ((l ->> 'real')::int - (s.sugerido)) * s.precio);
  end loop;
  update public.turnos set version = version + 1 where id = t.id;
  perform privado.alerta(t.negocio_id, t.sede_id, 'ajuste_durante', 'ajustes', v_id, jsonb_build_object('quien', yo.nombre));
  return jsonb_build_object('ajuste', v_id);
end $$;

-- ── Movimientos (spec 002) ────────────────────────────────────────────────
-- p: {id, turno, tipo, categoria?, valor, pagos[{bolsillo, valor}], persona?, concepto?, sale_de_base?, va_a_base?,
--     fotos[], lat?, lon?, precision?, hora_celular?}
-- tipo: gasto | pago_turno | vale | incentivo | entrada_base  (compra y fiado tienen su propia función)
create function public.registrar_movimiento(p jsonb) returns jsonb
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
    if length(trim(coalesce(p ->> 'concepto', ''))) = 0 then raise exception 'FALTA_CONCEPTO' using errcode = '22023'; end if;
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
      select 1 from public.personas where id = (p ->> 'persona')::uuid and negocio_id = t.negocio_id and activa) then
    raise exception 'FALTA_PERSONA' using errcode = '22023';
  end if;

  insert into public.movimientos (id, negocio_id, turno_id, sede_id, tipo, categoria_salida_id, valor, persona_id, concepto,
    sale_de_base, va_a_base, fotos, lat, lon, precision_m, hora_celular, creado_por)
  values (v_id, t.negocio_id, t.id, t.sede_id, tipo, cat.id, (p ->> 'valor')::bigint,
    case when tipo in ('pago_turno', 'vale', 'incentivo') then (p ->> 'persona')::uuid end,
    nullif(trim(coalesce(p ->> 'concepto', '')), ''), sale, va,
    privado.validar_fotos(array(select jsonb_array_elements_text(coalesce(p -> 'fotos', '[]'))), t.negocio_id, t.sede_id,
                          case when tipo = 'entrada_base' then 0 else 1 end),
    (p ->> 'lat')::numeric, (p ->> 'lon')::numeric, (p ->> 'precision')::numeric, (p ->> 'hora_celular')::timestamptz, yo.id)
  returning * into m;

  -- Lo que sale de la base o entra a la base no pasa por los bolsillos
  if not sale and not va then
    perform privado.guardar_pagos(m, p -> 'pagos', yo.perfil = 'dueno');
  end if;
  update public.turnos set version = version + 1 where id = t.id;
  if tipo = 'vale' then
    perform privado.alerta(t.negocio_id, t.sede_id, 'vale', 'movimientos', m.id, jsonb_build_object('quien', yo.nombre));
  elsif sale then
    perform privado.alerta(t.negocio_id, t.sede_id, 'salida_base', 'movimientos', m.id, jsonb_build_object('quien', yo.nombre));
  end if;
  return jsonb_build_object('movimiento', m.id);
end $$;

-- Compra: factura del proveedor con líneas por unidad; lo pagado sale de los bolsillos y el resto queda por pagar
-- p: {id, turno, proveedor, numero?, fecha?, total, lineas[{producto, unidades, presentacion?, costo_linea}],
--     pagos[{bolsillo, valor}], fe_recibida?, envases_devueltos?, fotos[], lat?, lon?, precision?}
create function public.registrar_compra(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.yo();
  t public.turnos;
  v_id uuid := (p ->> 'id')::uuid;
  prov public.proveedores;
  total bigint := (p ->> 'total')::bigint;
  suma_lineas bigint := 0;
  pagado bigint := 0;
  l jsonb;
  pago jsonb;
  fecha date;
  fotos text[];
  mov public.movimientos;
  costo_ant numeric;
  pct int;
begin
  if exists (select 1 from public.facturas_proveedor where id = v_id and negocio_id = yo.negocio_id) then
    return jsonb_build_object('factura', v_id);
  end if;
  t := privado.turno_operable((p ->> 'turno')::uuid);
  select * into prov from public.proveedores where id = (p ->> 'proveedor')::uuid and negocio_id = t.negocio_id and activo;
  if not found then raise exception 'FALTA_PROVEEDOR' using errcode = '22023'; end if;
  if total is null or total <= 0 then raise exception 'VALOR_INVALIDO' using errcode = '22023'; end if;
  if jsonb_array_length(coalesce(p -> 'lineas', '[]')) = 0 then raise exception 'SIN_LINEAS' using errcode = '22023'; end if;
  fotos := privado.validar_fotos(array(select jsonb_array_elements_text(coalesce(p -> 'fotos', '[]'))), t.negocio_id, t.sede_id, 1);
  fecha := coalesce((p ->> 'fecha')::date, t.fecha_operativa);

  for pago in select * from jsonb_array_elements(coalesce(p -> 'pagos', '[]')) loop
    pagado := pagado + greatest(coalesce((pago ->> 'valor')::bigint, 0), 0);
  end loop;
  if pagado > total then raise exception 'PAGO_MAYOR_QUE_TOTAL' using errcode = '22023'; end if;

  if p ->> 'numero' is not null and exists (
      select 1 from public.facturas_proveedor where negocio_id = t.negocio_id and proveedor_id = prov.id and numero = p ->> 'numero') then
    perform privado.alerta(t.negocio_id, t.sede_id, 'factura_repetida', 'facturas_proveedor', v_id,
      jsonb_build_object('proveedor', prov.nombre, 'numero', p ->> 'numero'));
  end if;

  insert into public.facturas_proveedor (id, negocio_id, sede_id, turno_id, proveedor_id, numero, fecha, total, vence_el,
    fe_recibida, envases_devueltos, fotos, creado_por)
  values (v_id, t.negocio_id, t.sede_id, t.id, prov.id, nullif(trim(coalesce(p ->> 'numero', '')), ''), fecha, total,
    fecha + prov.dias_credito, coalesce((p ->> 'fe_recibida')::boolean, false),
    coalesce((p ->> 'envases_devueltos')::int, 0), fotos, yo.id);

  pct := coalesce((privado.param(t.negocio_id, t.sede_id, 'aviso_cambio_costo_pct'))::int, 10);
  for l in select * from jsonb_array_elements(p -> 'lineas') loop
    if not exists (select 1 from public.turno_existencias where turno_id = t.id and producto_id = (l ->> 'producto')::uuid) then
      raise exception 'PRODUCTO_INVALIDO' using errcode = '22023';
    end if;
    if coalesce((l ->> 'unidades')::int, 0) <= 0 or coalesce((l ->> 'costo_linea')::bigint, -1) < 0 then
      raise exception 'LINEA_INVALIDA' using errcode = '22023';
    end if;
    select cl.costo_unitario into costo_ant from public.compra_lineas cl join public.facturas_proveedor f on f.id = cl.factura_id
    where cl.negocio_id = t.negocio_id and cl.producto_id = (l ->> 'producto')::uuid order by f.creado_en desc limit 1;
    insert into public.compra_lineas (negocio_id, factura_id, producto_id, unidades, presentacion_id, costo_linea)
    values (t.negocio_id, v_id, (l ->> 'producto')::uuid, (l ->> 'unidades')::int,
      (select id from public.presentaciones where id = (l ->> 'presentacion')::uuid and producto_id = (l ->> 'producto')::uuid),
      (l ->> 'costo_linea')::bigint);
    suma_lineas := suma_lineas + (l ->> 'costo_linea')::bigint;
    if costo_ant is not null and costo_ant > 0
       and abs((l ->> 'costo_linea')::numeric / (l ->> 'unidades')::int - costo_ant) * 100 / costo_ant > pct then
      perform privado.alerta(t.negocio_id, t.sede_id, 'cambio_costo', 'facturas_proveedor', v_id,
        jsonb_build_object('producto', (select nombre from public.productos where id = (l ->> 'producto')::uuid),
          'antes', round(costo_ant), 'ahora', round((l ->> 'costo_linea')::numeric / (l ->> 'unidades')::int), 'proveedor', prov.nombre));
    end if;
  end loop;
  if suma_lineas <> total then raise exception 'LINEAS_NO_SUMAN' using errcode = '22023'; end if;

  if pagado > 0 then
    insert into public.movimientos (id, negocio_id, turno_id, sede_id, tipo, categoria_salida_id, valor, factura_id, fotos,
      lat, lon, precision_m, creado_por)
    values (gen_random_uuid(), t.negocio_id, t.id, t.sede_id, 'pago_proveedor',
      (select id from public.categorias_salida where negocio_id = t.negocio_id and rol_sistema = 'compra'),
      pagado, v_id, fotos, (p ->> 'lat')::numeric, (p ->> 'lon')::numeric, (p ->> 'precision')::numeric, yo.id)
    returning * into mov;
    perform privado.guardar_pagos(mov, p -> 'pagos', yo.perfil = 'dueno');
    insert into public.pagos_factura (negocio_id, factura_id, movimiento_id, valor) values (t.negocio_id, v_id, mov.id, pagado);
  end if;
  if pagado < total then
    perform privado.alerta(t.negocio_id, t.sede_id, case when prov.dias_credito = 0 then 'compra_credito_no_pactado' else 'compra_credito' end,
      'facturas_proveedor', v_id, jsonb_build_object('proveedor', prov.nombre, 'pendiente', total - pagado, 'vence', fecha + prov.dias_credito));
  end if;
  update public.turnos set version = version + 1 where id = t.id;
  return jsonb_build_object('factura', v_id, 'pendiente', total - pagado);
end $$;

-- Saldo de un cliente (se calcula, nunca se guarda): fiados vigentes no rechazados − abonos
create function privado.saldo_cliente(p_cliente uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(m.valor) from public.movimientos m where m.cliente_id = p_cliente and m.tipo = 'fiado'
                   and coalesce(privado.ultima_accion('movimientos', m.id), '') not in ('anular', 'rechazar')), 0)
       - coalesce((select sum(a.valor) from public.abonos_fiado a where a.cliente_id = p_cliente and privado.vigente('abonos_fiado', a.id)), 0)
$$;

-- Fiado como una venta: productos y cantidades; el valor lo calcula el servidor con los precios del turno (F4)
-- p: {id, turno, cliente, lineas[{producto?, concepto?, cantidad, precio?}]}
create function public.registrar_fiado(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.yo();
  t public.turnos;
  v_id uuid := (p ->> 'id')::uuid;
  cli public.clientes;
  l jsonb;
  precio bigint;
  total bigint := 0;
  plazo int;
  cupo bigint;
  m public.movimientos;
  calculadas jsonb := '[]';
begin
  if exists (select 1 from public.movimientos where id = v_id and negocio_id = yo.negocio_id) then
    return jsonb_build_object('movimiento', v_id);
  end if;
  t := privado.turno_operable((p ->> 'turno')::uuid);
  select * into cli from public.clientes where id = (p ->> 'cliente')::uuid and negocio_id = t.negocio_id and activo;
  if not found then raise exception 'FALTA_CLIENTE' using errcode = '22023'; end if;
  if jsonb_array_length(coalesce(p -> 'lineas', '[]')) = 0 then raise exception 'SIN_LINEAS' using errcode = '22023'; end if;

  -- F7: con deuda vencida no se fía más hasta que abone algo
  plazo := coalesce((privado.param(t.negocio_id, t.sede_id, 'plazo_fiado_dias'))::int, 15);
  if privado.saldo_cliente(cli.id) > 0 and exists (
      select 1 from public.movimientos m where m.cliente_id = cli.id and m.tipo = 'fiado'
        and m.creado_en < now() - make_interval(days => plazo)
        and coalesce(privado.ultima_accion('movimientos', m.id), '') not in ('anular', 'rechazar'))
     and not exists (select 1 from public.abonos_fiado a where a.cliente_id = cli.id and a.creado_en > now() - make_interval(days => plazo)) then
    raise exception 'CLIENTE_CON_DEUDA_VENCIDA' using errcode = '22023';
  end if;

  -- primero se calculan las líneas (precios del turno), luego se guarda todo de una vez
  for l in select * from jsonb_array_elements(p -> 'lineas') loop
    if coalesce((l ->> 'cantidad')::numeric, 0) <= 0 then raise exception 'CANTIDAD_INVALIDA' using errcode = '22023'; end if;
    if l ->> 'producto' is not null then
      select te.precio into precio from public.turno_existencias te where te.turno_id = t.id and te.producto_id = (l ->> 'producto')::uuid;
      if precio is null then raise exception 'PRODUCTO_INVALIDO' using errcode = '22023'; end if;
    else
      precio := (l ->> 'precio')::bigint;
      if precio is null or precio <= 0 or length(trim(coalesce(l ->> 'concepto', ''))) = 0 then
        raise exception 'LINEA_OTRO_INVALIDA' using errcode = '22023';
      end if;
    end if;
    calculadas := calculadas || jsonb_build_object('producto', l ->> 'producto', 'concepto', nullif(trim(coalesce(l ->> 'concepto', '')), ''),
      'cantidad', (l ->> 'cantidad')::numeric, 'precio', precio, 'valor', round((l ->> 'cantidad')::numeric * precio)::bigint);
    total := total + round((l ->> 'cantidad')::numeric * precio)::bigint;
  end loop;

  insert into public.movimientos (id, negocio_id, turno_id, sede_id, tipo, valor, cliente_id, creado_por)
  values (v_id, t.negocio_id, t.id, t.sede_id, 'fiado', total, cli.id, yo.id) returning * into m;
  insert into public.fiado_lineas (negocio_id, movimiento_id, producto_id, concepto, cantidad, precio_unitario, valor)
  select t.negocio_id, v_id, (x ->> 'producto')::uuid, x ->> 'concepto', (x ->> 'cantidad')::numeric,
         (x ->> 'precio')::bigint, (x ->> 'valor')::bigint
  from jsonb_array_elements(calculadas) x;
  update public.turnos set version = version + 1 where id = t.id;
  cupo := coalesce(cli.cupo, (privado.param(t.negocio_id, t.sede_id, 'cupo_fiado_defecto'))::bigint);
  perform privado.alerta(t.negocio_id, t.sede_id, 'fiado', 'movimientos', m.id,
    jsonb_build_object('quien', yo.nombre, 'cliente', cli.nombre, 'valor', total,
      'supera_cupo', cupo is not null and privado.saldo_cliente(cli.id) > cupo));
  return jsonb_build_object('movimiento', m.id, 'valor', total);
end $$;

-- Clientes y proveedores que puede crear la administradora (F5, D5)
create function public.crear_cliente(p_id uuid, p_nombre text, p_celular text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.yo();
begin
  if exists (select 1 from public.clientes where id = p_id and negocio_id = yo.negocio_id) then return p_id; end if;
  insert into public.clientes (id, negocio_id, nombre, celular, creado_por, revisado_por_dueno)
  values (p_id, yo.negocio_id, trim(p_nombre), nullif(regexp_replace(coalesce(p_celular, ''), '[^0-9+ ]', '', 'g'), ''), yo.id, yo.perfil = 'dueno');
  if yo.perfil <> 'dueno' then
    perform privado.alerta(yo.negocio_id, yo.sede_id, 'cliente_nuevo', 'clientes', p_id, jsonb_build_object('quien', yo.nombre, 'cliente', trim(p_nombre)));
  end if;
  return p_id;
end $$;

create function public.crear_proveedor(p_id uuid, p_nombre text, p_celular text default null, p_dias_credito int default 0) returns uuid
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.yo();
begin
  if exists (select 1 from public.proveedores where id = p_id and negocio_id = yo.negocio_id) then return p_id; end if;
  insert into public.proveedores (id, negocio_id, nombre, celular, dias_credito, creado_por)
  values (p_id, yo.negocio_id, trim(p_nombre), nullif(regexp_replace(coalesce(p_celular, ''), '[^0-9+ ]', '', 'g'), ''),
          greatest(coalesce(p_dias_credito, 0), 0), yo.id);
  if yo.perfil <> 'dueno' then
    perform privado.alerta(yo.negocio_id, yo.sede_id, 'proveedor_nuevo', 'proveedores', p_id, jsonb_build_object('quien', yo.nombre, 'proveedor', trim(p_nombre)));
  end if;
  return p_id;
end $$;

-- Pedir corrección (la administradora no edita ni borra: FR-010)
create function public.pedir_correccion(p_id uuid, p_tabla text, p_registro uuid, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.yo();
begin
  if p_tabla not in ('movimientos', 'facturas_proveedor', 'ajustes') then raise exception 'TABLA_INVALIDA' using errcode = '22023'; end if;
  if length(trim(coalesce(p_motivo, ''))) = 0 then raise exception 'FALTA_MOTIVO' using errcode = '22023'; end if;
  if exists (select 1 from public.solicitudes_correccion where id = p_id) then return; end if;
  insert into public.solicitudes_correccion (id, negocio_id, referencia_tabla, referencia_id, motivo, solicitada_por)
  values (p_id, yo.negocio_id, p_tabla, p_registro, trim(p_motivo), yo.id);
  perform privado.alerta(yo.negocio_id, yo.sede_id, 'correccion_pedida', p_tabla, p_registro, jsonb_build_object('quien', yo.nombre, 'motivo', trim(p_motivo)));
end $$;

-- ── Cierre (spec 003) ─────────────────────────────────────────────────────
-- Conteo: SOLO cantidades (ronda 9). Sin pesos de venta ni plata esperada.
create function public.conteo_cierre(p_turno uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  yo public.personas := privado.yo();
  t public.turnos;
begin
  select * into t from public.turnos where id = p_turno and negocio_id = yo.negocio_id;
  if not found or (yo.perfil <> 'dueno' and t.sede_id is distinct from yo.sede_id) then
    raise exception 'TURNO_NO_EXISTE' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'turno', t.id, 'version', t.version, 'estado', t.estado,
    'base_esperada', privado.base_esperada(t.id),   -- FR-007: se precarga la base que debe dejar
    'productos', coalesce((select jsonb_agg(jsonb_build_object('producto', s.producto_id, 'sugerido', s.sugerido)
                           order by s.producto_id) from privado.sugeridos(t.id) s), '[]'));
end $$;

-- Lo que ve la administradora después de enviar (FR-011a): nunca el sobrante ni la plata esperada
create function privado.resultado_admin(c public.cierres) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'estado', case when c.diferencia >= 0 then 'cuadro' else 'falta' end,
    'falta', case when c.diferencia < 0 then -c.diferencia end,
    'semaforo', case when c.diferencia < 0 then c.semaforo end,
    'enviado_en', c.creado_en,
    'por_otra_persona', c.por_otra_persona,
    'base_dejada', c.base_dejada,
    'dinero', (select coalesce(jsonb_agg(jsonb_build_object('bolsillo', b.nombre, 'valor', cd.valor) order by b.orden), '[]')
               from public.cierre_dinero cd join public.bolsillos b on b.id = cd.bolsillo_id where cd.cierre_id = c.id),
    'salidas', c.total_salidas,
    'fiados', c.total_fiados,
    'vendido', (select coalesce(jsonb_agg(jsonb_build_object('producto', pr.nombre, 'unidades', cl.venta) order by pr.nombre), '[]')
                from public.cierre_lineas cl join public.productos pr on pr.id = cl.producto_id
                where cl.cierre_id = c.id and cl.venta <> 0))
$$;

create function public.resultado_cierre(p_turno uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  yo public.personas := privado.yo();
  c public.cierres;
  t public.turnos;
begin
  select * into t from public.turnos where id = p_turno and negocio_id = yo.negocio_id;
  if not found or (yo.perfil <> 'dueno' and t.sede_id is distinct from yo.sede_id) then
    raise exception 'TURNO_NO_EXISTE' using errcode = '22023';
  end if;
  select * into c from public.cierres where turno_id = p_turno;
  if not found then return null; end if;
  -- La administradora solo ve el resultado de los turnos de los que responde o que ella cerró
  if yo.perfil <> 'dueno' and yo.id not in (t.responsable_id, c.cerrado_por) then
    raise exception 'SIN_PERMISO' using errcode = '42501';
  end if;
  return privado.resultado_admin(c);
end $$;

-- p: {id, turno, version, lineas[{producto, contado}] (solo las editadas), dinero[{bolsillo, valor}],
--     base_dejada, motivo_base?, evidencias?[] (obligatorias si cierra otra persona)}
create function public.enviar_cierre(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.yo();
  t public.turnos;
  c public.cierres;
  v_id uuid := (p ->> 'id')::uuid;
  otra boolean := false;
  evid text[] := '{}';
  base_esp bigint;
  base_dej bigint := (p ->> 'base_dejada')::bigint;
  venta_total bigint := 0;
  salidas bigint;
  fiados bigint;
  dinero_total bigint := 0;
  dif bigint;
  umbral bigint;
  s record;
  contado int;
  lineas jsonb := '[]';
  dinero jsonb;
begin
  select * into c from public.cierres where id = v_id and negocio_id = yo.negocio_id;
  if found then return privado.resultado_admin(c); end if;                     -- idempotente

  select * into t from public.turnos where id = (p ->> 'turno')::uuid and negocio_id = yo.negocio_id for update;
  if not found then raise exception 'TURNO_NO_EXISTE' using errcode = '22023'; end if;
  if t.estado <> 'abierto' then raise exception 'TURNO_CERRADO' using errcode = '22023'; end if;
  if yo.perfil <> 'dueno' and t.responsable_id <> yo.id then
    -- FR-013 / FR-018: otra persona de la sede cierra con evidencias (foto de la plata y del inventario)
    if yo.perfil <> 'administradora' or yo.sede_id <> t.sede_id then raise exception 'NO_ES_TU_TURNO' using errcode = '42501'; end if;
    otra := true;
    evid := privado.validar_fotos(array(select jsonb_array_elements_text(coalesce(p -> 'evidencias', '[]'))), t.negocio_id, t.sede_id, 2);
  end if;
  if (p ->> 'version')::int is distinct from t.version then
    raise exception 'TURNO_CAMBIO' using errcode = '40001', hint = 'Se registró algo mientras contabas; revisa.';
  end if;
  if base_dej is null or base_dej < 0 then raise exception 'BASE_INVALIDA' using errcode = '22023'; end if;
  base_esp := privado.base_esperada(t.id);
  if base_dej <> base_esp and length(trim(coalesce(p ->> 'motivo_base', ''))) = 0 then
    raise exception 'FALTA_MOTIVO_BASE' using errcode = '22023';
  end if;

  -- 1) líneas de inventario: lo no editado queda "sin cambio" (contado = sugerido, venta 0)
  for s in select * from privado.sugeridos(t.id) loop
    select (x ->> 'contado')::int into contado from jsonb_array_elements(coalesce(p -> 'lineas', '[]')) x
    where (x ->> 'producto')::uuid = s.producto_id limit 1;
    if contado is not null and contado < 0 then raise exception 'CANTIDAD_INVALIDA' using errcode = '22023'; end if;
    lineas := lineas || jsonb_build_object('producto', s.producto_id, 'sugerido', s.sugerido,
      'contado', coalesce(contado, greatest(s.sugerido, 0)), 'precio', s.precio, 'editado', contado is not null);
    venta_total := venta_total + (s.sugerido - coalesce(contado, greatest(s.sugerido, 0))) * s.precio;
  end loop;
  -- 2) plata declarada: una fila por bolsillo activo de la sede (lo no escrito = 0)
  select coalesce(jsonb_agg(jsonb_build_object('bolsillo', b.id,
           'valor', greatest(coalesce((select (x ->> 'valor')::bigint from jsonb_array_elements(coalesce(p -> 'dinero', '[]')) x
                                        where (x ->> 'bolsillo')::uuid = b.id limit 1), 0), 0))), '[]')
    into dinero from public.bolsillos b where b.sede_id = t.sede_id and b.activo;
  select coalesce(sum((x ->> 'valor')::bigint), 0) into dinero_total from jsonb_array_elements(dinero) x;
  -- 3) cuadre
  salidas := privado.salidas_turno(t.id);
  fiados := privado.fiados_turno(t.id);
  dif := (dinero_total + salidas + fiados + base_dej) - (venta_total + base_esp);
  umbral := coalesce((privado.param(t.negocio_id, t.sede_id, 'umbral_semaforo'))::bigint, 10000);

  insert into public.cierres (id, negocio_id, turno_id, cerrado_por, por_otra_persona, base_dejada, motivo_base, base_esperada,
    venta_inventario, total_salidas, total_fiados, diferencia, semaforo, evidencias)
  values (v_id, t.negocio_id, t.id, yo.id, otra, base_dej, nullif(trim(coalesce(p ->> 'motivo_base', '')), ''), base_esp,
    venta_total, salidas, fiados, dif, privado.semaforo(dif, umbral), evid)
  returning * into c;
  insert into public.cierre_lineas (negocio_id, cierre_id, producto_id, sugerido, contado, venta, precio, valor, editado)
  select t.negocio_id, v_id, (x ->> 'producto')::uuid, (x ->> 'sugerido')::int, (x ->> 'contado')::int,
         (x ->> 'sugerido')::int - (x ->> 'contado')::int, (x ->> 'precio')::bigint,
         ((x ->> 'sugerido')::int - (x ->> 'contado')::int) * (x ->> 'precio')::bigint, (x ->> 'editado')::boolean
  from jsonb_array_elements(lineas) x;
  insert into public.cierre_dinero (negocio_id, cierre_id, bolsillo_id, valor)
  select t.negocio_id, v_id, (x ->> 'bolsillo')::uuid, (x ->> 'valor')::bigint from jsonb_array_elements(dinero) x;

  update public.turnos set estado = 'cerrado', cerrado_en = now(), version = version + 1 where id = t.id;
  perform privado.alerta(t.negocio_id, t.sede_id, case when otra then 'cierre_otra_persona' else 'cierre' end, 'cierres', v_id,
    jsonb_build_object('responsable', (select nombre from public.personas where id = t.responsable_id),
                       'cerrado_por', yo.nombre, 'diferencia', dif, 'semaforo', c.semaforo));
  return privado.resultado_admin(c);
end $$;

-- ── Permisos ──────────────────────────────────────────────────────────────
revoke all on all functions in schema privado from public;
grant execute on function privado.mi_persona(), privado.mi_negocio(), privado.mi_sede(), privado.es_dueno(),
  privado.ruta_foto_valida(text) to authenticated;
grant execute on function
  public.info_apertura(uuid), public.abrir_turno(jsonb), public.reportar_ajuste_durante(jsonb),
  public.registrar_movimiento(jsonb), public.registrar_compra(jsonb), public.registrar_fiado(jsonb),
  public.crear_cliente(uuid, text, text), public.crear_proveedor(uuid, text, text, int),
  public.pedir_correccion(uuid, text, uuid, text), public.conteo_cierre(uuid),
  public.resultado_cierre(uuid), public.enviar_cierre(jsonb)
to authenticated;
