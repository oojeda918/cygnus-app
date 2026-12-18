-- Migración 4 · Disparadores de auditoría (T012)
-- Las tablas 🔒 ya son su propio registro (no cambian y guardan creado_por / creado_en).
-- Aquí se registra todo cambio en las tablas que sí cambian: configuración, personas,
-- dispositivos (sin el hash del PIN ni la clave), turnos y alertas.

create function privado.auditar() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  fila   jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  antes  jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  datos  jsonb;
begin
  -- nunca guardar secretos
  fila  := fila  - array['pin_hash', 'k_disp'];
  antes := antes - array['pin_hash', 'k_disp'];
  datos := case
    when tg_op = 'UPDATE' then jsonb_build_object('antes', antes, 'despues', fila)
    else fila
  end;
  insert into public.auditoria (negocio_id, tabla, registro, accion, persona_id, auth_uid, datos)
  values (
    case when tg_table_name = 'negocios' then (fila ->> 'id')::uuid else (fila ->> 'negocio_id')::uuid end,
    tg_table_name,
    coalesce(fila ->> 'id', fila ->> 'producto_id'),
    tg_op,
    privado.mi_persona(),
    auth.uid(),
    datos
  );
  return null;
end $$;
revoke all on function privado.auditar() from public;

do $$
declare t text;
begin
  foreach t in array array['negocios', 'sedes', 'personas', 'parametros', 'dispositivos', 'bolsillos',
    'categorias_producto', 'productos', 'precios_sede', 'presentaciones', 'grupos_salida',
    'categorias_salida', 'motivos_frecuentes', 'proveedores', 'clientes', 'tipos_envase',
    'producto_envase', 'turnos', 'alertas']
  loop
    execute format('create trigger auditar after insert or update or delete on public.%I
      for each row execute function privado.auditar()', t);
  end loop;
end $$;
