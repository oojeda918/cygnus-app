-- Primer turno de una sede: sin cierre anterior, la base sale del parámetro base_inicial (carga inicial, T058).
create or replace function public.info_apertura(p_sede uuid default null) returns jsonb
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
    'base_registrada', coalesce(ultimo.base_dejada, (privado.param(yo.negocio_id, sede, 'base_inicial') #>> '{}')::bigint, 0),
    'entrego', ultimo.responsable_id, 'entrego_nombre', ultimo.nombre, 'cerrado_en', ultimo.creado_en,
    'existencias', coalesce((select jsonb_agg(jsonb_build_object('producto', producto_id, 'existencia', existencia))
                             from privado.existencias_heredadas(sede)), '[]'));
end $$;
