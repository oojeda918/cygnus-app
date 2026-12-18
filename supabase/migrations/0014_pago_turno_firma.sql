-- Ronda 18 (Oscar + panel de expertos): el pago de turno deja la foto.
-- Efectivo: firma del trabajador en el celular + recibo por WhatsApp. Transferencia: solo recibo por WhatsApp.
-- Alertas al dueño: pago doble el mismo día (se permite) y la administradora pagándose a sí misma.

alter table public.personas add column if not exists celular text check (celular ~ '^[0-9+ ]{7,20}$');
alter table public.bolsillos add column if not exists es_efectivo boolean not null default false;
update public.bolsillos set es_efectivo = true where nombre ilike 'efectivo%';

-- Recibo por WhatsApp: la app registra que se abrió (no puede saber si se envió).
create table if not exists public.recibos (
  negocio_id     uuid not null,
  movimiento_id  uuid not null,
  abierto_en     timestamptz not null default now(),
  abierto_por    uuid not null,
  primary key (negocio_id, movimiento_id),
  foreign key (negocio_id, movimiento_id) references public.movimientos (negocio_id, id)
);
alter table public.recibos enable row level security;
revoke all on public.recibos from anon, authenticated;
grant select on public.recibos to authenticated;
create policy leer on public.recibos for select to authenticated using (negocio_id = privado.mi_negocio());

create function public.marcar_recibo(p_movimiento uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.yo();
begin
  if not exists (select 1 from public.movimientos where id = p_movimiento and negocio_id = yo.negocio_id) then
    raise exception 'REGISTRO_INVALIDO' using errcode = '22023';
  end if;
  insert into public.recibos (negocio_id, movimiento_id, abierto_por) values (yo.negocio_id, p_movimiento, yo.id)
  on conflict do nothing;
end $$;
revoke all on function public.marcar_recibo(uuid) from public, anon;
grant execute on function public.marcar_recibo(uuid) to authenticated;

-- La administradora puede anotar el celular de un empleado de su sede para enviarle el recibo.
create function public.guardar_celular(p_persona uuid, p_celular text) returns void
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.yo(); limpio text := regexp_replace(coalesce(p_celular, ''), '[^0-9+]', '', 'g');
begin
  if length(limpio) < 7 then raise exception 'CELULAR_INVALIDO' using errcode = '22023'; end if;
  update public.personas set celular = limpio
  where id = p_persona and negocio_id = yo.negocio_id and (yo.perfil = 'dueno' or sede_id = yo.sede_id);
  if not found then raise exception 'FALTA_PERSONA' using errcode = '22023'; end if;
end $$;
revoke all on function public.guardar_celular(uuid, text) from public, anon;
grant execute on function public.guardar_celular(uuid, text) to authenticated;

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

  efectivo := exists (select 1 from jsonb_array_elements(coalesce(p -> 'pagos', '[]')) x
                      join public.bolsillos b on b.id = (x ->> 'bolsillo')::uuid and b.es_efectivo
                      where (x ->> 'valor')::bigint > 0);
  if tipo = 'pago_turno' and efectivo and jsonb_array_length(coalesce(p -> 'fotos', '[]')) = 0 then
    raise exception 'FALTA_FIRMA' using errcode = '22023';
  end if;

  insert into public.movimientos (id, negocio_id, turno_id, sede_id, tipo, categoria_salida_id, valor, persona_id, concepto,
    sale_de_base, va_a_base, fotos, lat, lon, precision_m, hora_celular, creado_por)
  values (v_id, t.negocio_id, t.id, t.sede_id, tipo, cat.id, (p ->> 'valor')::bigint,
    case when tipo in ('pago_turno', 'vale', 'incentivo') then (p ->> 'persona')::uuid end,
    nullif(trim(coalesce(p ->> 'concepto', '')), ''), sale, va,
    privado.validar_fotos(array(select jsonb_array_elements_text(coalesce(p -> 'fotos', '[]'))), t.negocio_id, t.sede_id,
                          case when tipo = 'entrada_base' then 0
                               -- Ronda 18: el pago de turno no lleva foto; en efectivo lleva la firma del trabajador (va en fotos)
                               when tipo = 'pago_turno' then case when efectivo then 1 else 0 end
                               else 1 end),
    (p ->> 'lat')::numeric, (p ->> 'lon')::numeric, (p ->> 'precision')::numeric, (p ->> 'hora_celular')::timestamptz, yo.id)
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
