-- Spec 006 · Fase 5: el dueño corrige (no solo anula), las decisiones de diferencia piden motivo y son únicas,
-- y anular un vale/fiado ya decidido revierte su deuda.
-- Diseño: corregir = anular el original (con enlace al reemplazo) + crear el reemplazo. Todo lo que ya ignora
-- lo anulado (cuadre, saldos, Mi cuenta) sigue igual; en pantalla el original se ve "corregido".

alter table public.deudas drop constraint deudas_origen_check;
alter table public.deudas add constraint deudas_origen_check
  check (origen in ('vale_aprobado', 'vale_rechazado', 'fiado_rechazado', 'ajuste', 'cierre', 'reverso', 'correccion'));

alter table public.movimientos add column if not exists reemplaza_id uuid;
alter table public.movimientos add constraint movimientos_reemplaza_fk foreign key (negocio_id, reemplaza_id) references public.movimientos (negocio_id, id);
create unique index if not exists movimientos_reemplaza_unico on public.movimientos (reemplaza_id) where reemplaza_id is not null;

-- Deudas que generó un registro: se compensan (nunca se borran)
create function privado.revertir_deudas(p_tabla text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.deudas (negocio_id, persona_id, origen, referencia_tabla, referencia_id, valor)
  select d.negocio_id, d.persona_id, 'reverso', p_tabla, p_id, -sum(d.valor)
  from public.deudas d where d.referencia_tabla = p_tabla and d.referencia_id = p_id
  group by d.negocio_id, d.persona_id having sum(d.valor) <> 0;
end $$;

create or replace function privado.estado_mov(p_tipo text, p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when privado.ultima_accion('movimientos', p_id) = 'anular' then
      case when exists (select 1 from public.correcciones c where c.referencia_tabla = 'movimientos' and c.referencia_id = p_id
                        and c.accion = 'anular' and c.valores_nuevos ? 'reemplazado_por') then 'corregido' else 'anulado' end
    when privado.ultima_accion('movimientos', p_id) = 'rechazar' then 'rechazado'
    when privado.ultima_accion('movimientos', p_id) = 'aprobar' then 'aprobado'
    when p_tipo in ('vale', 'fiado') then 'pendiente'
    else 'vigente' end
$$;

create or replace function public.decidir(p_tabla text, p_registro uuid, p_accion text, p_motivo text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.exigir_dueno();
  m public.movimientos;
begin
  if p_tabla not in ('movimientos', 'facturas_proveedor', 'ajustes', 'abonos_fiado') then raise exception 'TABLA_INVALIDA' using errcode = '22023'; end if;
  if p_accion not in ('aprobar', 'rechazar', 'anular') then raise exception 'ACCION_INVALIDA' using errcode = '22023'; end if;
  if p_accion in ('rechazar', 'anular') and length(trim(coalesce(p_motivo, ''))) = 0 then raise exception 'FALTA_MOTIVO' using errcode = '22023'; end if;
  if p_tabla = 'movimientos' then
    select * into m from public.movimientos where id = p_registro and negocio_id = yo.negocio_id;
    if not found then raise exception 'NO_EXISTE' using errcode = '22023'; end if;
    if p_accion in ('aprobar', 'rechazar') and m.tipo not in ('vale', 'fiado') then raise exception 'ACCION_INVALIDA' using errcode = '22023'; end if;
    if privado.ultima_accion('movimientos', m.id) in ('aprobar', 'rechazar', 'anular') and p_accion <> 'anular' then
      raise exception 'YA_DECIDIDO' using errcode = '22023';
    end if;
  elsif p_accion <> 'anular' then                -- facturas, ajustes y abonos solo se anulan
    raise exception 'ACCION_INVALIDA' using errcode = '22023';
  end if;
  insert into public.correcciones (id, negocio_id, referencia_tabla, referencia_id, accion, motivo, hecha_por)
  values (gen_random_uuid(), yo.negocio_id, p_tabla, p_registro, p_accion, nullif(trim(coalesce(p_motivo, '')), ''), yo.id);
  -- 006 (error encontrado por el arquitecto): anular un vale o fiado ya decidido revierte las deudas que generó
  if p_tabla = 'movimientos' and p_accion = 'anular' then
    perform privado.revertir_deudas('movimientos', m.id);
  end if;
  if p_tabla = 'movimientos' then
    if m.tipo = 'vale' and p_accion = 'aprobar' then        -- el vale aprobado se descuenta de la nómina de quien lo recibió
      insert into public.deudas (negocio_id, persona_id, origen, referencia_tabla, referencia_id, valor)
      values (yo.negocio_id, m.persona_id, 'vale_aprobado', 'movimientos', m.id, m.valor);
    elsif m.tipo = 'vale' and p_accion = 'rechazar' then    -- rechazado: deuda de quien lo registró (002 FR-008)
      insert into public.deudas (negocio_id, persona_id, origen, referencia_tabla, referencia_id, valor)
      values (yo.negocio_id, m.creado_por, 'vale_rechazado', 'movimientos', m.id, m.valor);
    elsif m.tipo = 'fiado' and p_accion = 'rechazar' then
      insert into public.deudas (negocio_id, persona_id, origen, referencia_tabla, referencia_id, valor)
      values (yo.negocio_id, m.creado_por, 'fiado_rechazado', 'movimientos', m.id, m.valor);
    end if;
  end if;
end $$;

-- ── Corregir un movimiento (solo el dueño, con motivo) ──
-- p: {valor, persona?, categoria?, pagos?[{bolsillo, valor}]}. Aplica a gasto, pago de turno, vale, incentivo e ingreso.
-- Fiado, compra y pago a proveedor se anulan y se registran de nuevo.
create function public.corregir_movimiento(p_id uuid, p_mov uuid, p jsonb, p_motivo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.exigir_dueno();
  m public.movimientos;
  n public.movimientos;
  previa text;
  v_valor bigint := (p ->> 'valor')::bigint;
  v_persona uuid;
  v_categoria uuid;
  pagos jsonb;
  t public.turnos;
begin
  select * into n from public.movimientos where id = p_id and negocio_id = yo.negocio_id;
  if found then return jsonb_build_object('movimiento', n.id); end if;          -- idempotente
  if length(trim(coalesce(p_motivo, ''))) = 0 then raise exception 'FALTA_MOTIVO' using errcode = '22023'; end if;
  select * into m from public.movimientos where id = p_mov and negocio_id = yo.negocio_id;
  if not found then raise exception 'NO_EXISTE' using errcode = '22023'; end if;
  if m.tipo not in ('gasto', 'pago_turno', 'vale', 'incentivo', 'entrada_base') then raise exception 'SOLO_ANULAR' using errcode = '22023'; end if;
  previa := privado.ultima_accion('movimientos', m.id);
  if previa in ('anular', 'rechazar') then raise exception 'YA_DECIDIDO' using errcode = '22023'; end if;
  if v_valor is null or v_valor <= 0 then raise exception 'VALOR_INVALIDO' using errcode = '22023'; end if;
  v_persona := coalesce((p ->> 'persona')::uuid, m.persona_id);
  v_categoria := coalesce((p ->> 'categoria')::uuid, m.categoria_salida_id);
  if m.persona_id is not null and not exists (select 1 from public.personas where id = v_persona and negocio_id = yo.negocio_id) then
    raise exception 'FALTA_PERSONA' using errcode = '22023';
  end if;
  if m.tipo = 'gasto' and not exists (select 1 from public.categorias_salida where id = v_categoria and negocio_id = yo.negocio_id
                                      and rol_sistema is null) then
    raise exception 'FALTA_CATEGORIA' using errcode = '22023';
  end if;
  -- Bolsillos: si vienen se usan; si el original tenía uno solo, el nuevo valor va a ese mismo
  if m.sale_de_base or m.va_a_base then
    pagos := '[]';
  elsif p ? 'pagos' then
    pagos := p -> 'pagos';
  elsif (select count(*) from public.movimiento_pagos where movimiento_id = m.id) = 1 then
    pagos := (select jsonb_build_array(jsonb_build_object('bolsillo', bolsillo_id, 'valor', v_valor)) from public.movimiento_pagos where movimiento_id = m.id);
  elsif v_valor = m.valor then
    pagos := (select jsonb_agg(jsonb_build_object('bolsillo', bolsillo_id, 'valor', valor)) from public.movimiento_pagos where movimiento_id = m.id);
  else
    raise exception 'REPARTIR_PAGOS' using errcode = '22023';
  end if;

  -- 1) el original queda anulado, enlazado a su reemplazo, y sus deudas se compensan
  insert into public.correcciones (id, negocio_id, referencia_tabla, referencia_id, accion, valores_nuevos, motivo, hecha_por)
  values (gen_random_uuid(), yo.negocio_id, 'movimientos', m.id, 'anular',
          jsonb_build_object('reemplazado_por', p_id, 'antes', jsonb_build_object('valor', m.valor, 'persona', m.persona_id, 'categoria', m.categoria_salida_id),
                             'despues', jsonb_build_object('valor', v_valor, 'persona', v_persona, 'categoria', v_categoria)),
          trim(p_motivo), yo.id);
  perform privado.revertir_deudas('movimientos', m.id);

  -- 2) el reemplazo: mismo turno, sede, hora y quien lo registró (el hecho pasó entonces)
  insert into public.movimientos (id, negocio_id, turno_id, sede_id, tipo, categoria_salida_id, valor, persona_id, concepto,
    sale_de_base, va_a_base, fotos, lat, lon, precision_m, hora_celular, creado_por, creado_en, categoria_ingreso_id, reemplaza_id)
  values (p_id, m.negocio_id, m.turno_id, m.sede_id, m.tipo, v_categoria, v_valor, v_persona, m.concepto,
    m.sale_de_base, m.va_a_base, m.fotos, m.lat, m.lon, m.precision_m, m.hora_celular, m.creado_por, m.creado_en, m.categoria_ingreso_id, m.id)
  returning * into n;
  if not n.sale_de_base and not n.va_a_base then perform privado.guardar_pagos(n, pagos, true); end if;
  insert into public.correcciones (id, negocio_id, referencia_tabla, referencia_id, accion, valores_nuevos, motivo, hecha_por)
  values (gen_random_uuid(), yo.negocio_id, 'movimientos', n.id, 'corregir', jsonb_build_object('reemplaza', m.id), trim(p_motivo), yo.id);
  -- un vale ya aprobado sigue aprobado con el valor nuevo
  if m.tipo = 'vale' and previa = 'aprobar' then
    insert into public.correcciones (id, negocio_id, referencia_tabla, referencia_id, accion, motivo, hecha_por)
    values (gen_random_uuid(), yo.negocio_id, 'movimientos', n.id, 'aprobar', 'Aprobado por corrección', yo.id);
    insert into public.deudas (negocio_id, persona_id, origen, referencia_tabla, referencia_id, valor)
    values (yo.negocio_id, n.persona_id, 'correccion', 'movimientos', n.id, n.valor);
  end if;
  -- si el turno ya se cerró, el cierre guardado no cambia (es la foto del momento); queda una alerta
  select * into t from public.turnos where id = m.turno_id;
  if t.estado = 'abierto' then
    update public.turnos set version = version + 1 where id = t.id;
  elsif t.id is not null then
    perform privado.alerta(m.negocio_id, m.sede_id, 'correccion_turno_cerrado', 'movimientos', n.id,
      jsonb_build_object('quien', yo.nombre, 'antes', m.valor, 'despues', v_valor));
  end if;
  return jsonb_build_object('movimiento', n.id);
end $$;
revoke all on function public.corregir_movimiento(uuid, uuid, jsonb, text) from public, anon;
grant execute on function public.corregir_movimiento(uuid, uuid, jsonb, text) to authenticated;

-- ── Decisiones de diferencia: motivo obligatorio, a quién cargar, sobrantes, una sola por cierre/ajuste ──
alter table public.decisiones_diferencia drop constraint decisiones_diferencia_decision_check;
alter table public.decisiones_diferencia add constraint decisiones_diferencia_decision_check
  check (decision in ('cargar_nomina', 'asumir', 'cargar_persona', 'queda_en_caja', 'ajustar'));
alter table public.decisiones_diferencia add column if not exists persona_id uuid;
alter table public.decisiones_diferencia add column if not exists valor bigint;
alter table public.decisiones_diferencia add constraint decisiones_persona_fk foreign key (negocio_id, persona_id) references public.personas (negocio_id, id);
create unique index if not exists decisiones_un_cierre on public.decisiones_diferencia (cierre_id) where cierre_id is not null;
create unique index if not exists decisiones_un_ajuste on public.decisiones_diferencia (ajuste_id) where ajuste_id is not null;

drop function if exists public.decidir_diferencia(uuid, uuid, text, text);
create function public.decidir_diferencia(p_cierre uuid, p_ajuste uuid, p_decision text, p_motivo text, p_persona uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.exigir_dueno();
  quien uuid;
  valor bigint;       -- > 0 faltante (alguien debe), < 0 sobrante
begin
  if p_decision = 'cargar_nomina' then p_decision := 'cargar_persona'; end if;   -- nombre viejo
  if p_decision not in ('asumir', 'cargar_persona', 'queda_en_caja', 'ajustar') then raise exception 'ACCION_INVALIDA' using errcode = '22023'; end if;
  if length(trim(coalesce(p_motivo, ''))) = 0 then raise exception 'FALTA_MOTIVO' using errcode = '22023'; end if;
  if p_cierre is not null then
    select t.responsable_id, -c.diferencia into quien, valor from public.cierres c join public.turnos t on t.id = c.turno_id
    where c.id = p_cierre and c.negocio_id = yo.negocio_id;
  else
    select coalesce(a.entrego_id, a.recibio_id), -coalesce((select sum(al.diferencia_pesos) from public.ajuste_lineas al where al.ajuste_id = a.id), 0)
    into quien, valor from public.ajustes a where a.id = p_ajuste and a.negocio_id = yo.negocio_id;
  end if;
  if quien is null then raise exception 'NO_EXISTE' using errcode = '22023'; end if;
  if p_decision in ('asumir', 'cargar_persona') and valor <= 0 then raise exception 'NO_ES_FALTANTE' using errcode = '22023'; end if;
  if p_decision in ('queda_en_caja', 'ajustar') and valor >= 0 then raise exception 'NO_ES_SOBRANTE' using errcode = '22023'; end if;
  if p_decision = 'cargar_persona' then
    quien := coalesce(p_persona, quien);
    if not exists (select 1 from public.personas where id = quien and negocio_id = yo.negocio_id and perfil <> 'dueno') then
      raise exception 'FALTA_PERSONA' using errcode = '22023';
    end if;
  end if;
  begin
    insert into public.decisiones_diferencia (id, negocio_id, cierre_id, ajuste_id, decision, motivo, hecha_por, persona_id, valor)
    values (gen_random_uuid(), yo.negocio_id, p_cierre, p_ajuste, p_decision, trim(p_motivo), yo.id,
            case when p_decision = 'cargar_persona' then quien end, valor);
  exception when unique_violation then raise exception 'YA_DECIDIDO' using errcode = '22023';
  end;
  if p_decision = 'cargar_persona' then
    insert into public.deudas (negocio_id, persona_id, origen, referencia_tabla, referencia_id, valor)
    values (yo.negocio_id, quien, case when p_cierre is not null then 'cierre' else 'ajuste' end,
            case when p_cierre is not null then 'cierres' else 'ajustes' end, coalesce(p_cierre, p_ajuste), valor);
  end if;
end $$;
revoke all on function public.decidir_diferencia(uuid, uuid, text, text, uuid) from public, anon;
grant execute on function public.decidir_diferencia(uuid, uuid, text, text, uuid) to authenticated;

-- ── Alertas: marcar una por una ──
alter table public.alertas add column if not exists vista_en timestamptz;
alter table public.alertas add column if not exists vista_por uuid;
create or replace function privado.alerta_solo_vista() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - array['vista', 'vista_en', 'vista_por']) is distinct from (to_jsonb(old) - array['vista', 'vista_en', 'vista_por']) then
    raise exception 'En una alerta solo cambia "vista"' using errcode = '42501';
  end if;
  return new;
end $$;
