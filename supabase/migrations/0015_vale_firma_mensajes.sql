-- Ronda 19: el vale cambia la foto por la firma (efectivo) y el recibo por WhatsApp.
-- Textos de los recibos editables por el dueño (uno por negocio), con espacios {nombre} {valor} {fecha} {sede} {medio} {dueno}.

insert into public.parametros (negocio_id, sede_id, clave, valor)
select n.id, null, x.clave, to_jsonb(x.texto)
from public.negocios n
cross join (values ('mensaje_recibo_turno', 'Hola {nombre}, te pagamos {valor} por tu turno del {fecha} en {sede} ({medio}). Si algo no está bien, avísale {dueno}. Gracias.'), ('mensaje_recibo_vale', 'Hola {nombre}, te dimos un adelanto (vale) de {valor} el {fecha} en {sede} ({medio}). Se descuenta de tu pago. Si algo no está bien, avísale {dueno}.')) as x(clave, texto)
on conflict do nothing;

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
  if tipo in ('pago_turno', 'vale') and efectivo and jsonb_array_length(coalesce(p -> 'fotos', '[]')) = 0 then
    raise exception 'FALTA_FIRMA' using errcode = '22023';
  end if;

  insert into public.movimientos (id, negocio_id, turno_id, sede_id, tipo, categoria_salida_id, valor, persona_id, concepto,
    sale_de_base, va_a_base, fotos, lat, lon, precision_m, hora_celular, creado_por)
  values (v_id, t.negocio_id, t.id, t.sede_id, tipo, cat.id, (p ->> 'valor')::bigint,
    case when tipo in ('pago_turno', 'vale', 'incentivo') then (p ->> 'persona')::uuid end,
    nullif(trim(coalesce(p ->> 'concepto', '')), ''), sale, va,
    privado.validar_fotos(array(select jsonb_array_elements_text(coalesce(p -> 'fotos', '[]'))), t.negocio_id, t.sede_id,
                          case when tipo = 'entrada_base' then 0
                               -- Rondas 18-19: pago de turno y vale no llevan foto; en efectivo llevan la firma de quien recibe (va en fotos)
                               when tipo in ('pago_turno', 'vale') then case when efectivo then 1 else 0 end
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
