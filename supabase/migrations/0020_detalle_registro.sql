-- Spec 006 FR-010: la alerta se toca y abre el registro completo (fotos, firma, recibo, historial de correcciones).
create function public.detalle_registro(p_tabla text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare yo public.personas := privado.exigir_dueno();
begin
  if p_tabla = 'movimientos' then
    return (select jsonb_build_object(
      'tabla', 'movimientos', 'id', m.id, 'tipo', m.tipo, 'valor', m.valor, 'fecha', m.creado_en, 'sede', s.nombre,
      'estado', privado.estado_mov(m.tipo, m.id), 'registro', pr.nombre, 'persona_id', m.persona_id, 'persona', pe.nombre,
      'cliente', cl.nombre, 'categoria_id', m.categoria_salida_id, 'categoria', cs.nombre, 'origen', ci.nombre, 'concepto', m.concepto,
      'sale_de_base', m.sale_de_base, 'va_a_base', m.va_a_base, 'fotos', m.fotos, 'turno_abierto', t.estado = 'abierto',
      'recibo', exists (select 1 from public.recibos r where r.movimiento_id = m.id),
      'reemplaza', m.reemplaza_id,
      'reemplazado_por', (select c.valores_nuevos ->> 'reemplazado_por' from public.correcciones c
                          where c.referencia_tabla = 'movimientos' and c.referencia_id = m.id and c.valores_nuevos ? 'reemplazado_por' limit 1),
      'pagos', (select jsonb_agg(jsonb_build_object('bolsillo_id', mp.bolsillo_id, 'bolsillo', b.nombre, 'valor', mp.valor))
                from public.movimiento_pagos mp join public.bolsillos b on b.id = mp.bolsillo_id where mp.movimiento_id = m.id),
      'lineas', (select jsonb_agg(jsonb_build_object('producto', coalesce(p2.nombre, fl.concepto), 'cantidad', fl.cantidad, 'valor', fl.valor))
                 from public.fiado_lineas fl left join public.productos p2 on p2.id = fl.producto_id where fl.movimiento_id = m.id),
      'historial', (select jsonb_agg(jsonb_build_object('accion', c.accion, 'motivo', c.motivo, 'quien', q.nombre, 'fecha', c.creado_en,
                                                        'cambios', c.valores_nuevos) order by c.creado_en)
                    from public.correcciones c join public.personas q on q.id = c.hecha_por
                    where c.referencia_tabla = 'movimientos' and c.referencia_id = m.id))
      from public.movimientos m
      left join public.sedes s on s.id = m.sede_id
      join public.personas pr on pr.id = m.creado_por
      left join public.personas pe on pe.id = m.persona_id
      left join public.clientes cl on cl.id = m.cliente_id
      left join public.categorias_salida cs on cs.id = m.categoria_salida_id
      left join public.categorias_ingreso ci on ci.id = m.categoria_ingreso_id
      left join public.turnos t on t.id = m.turno_id
      where m.id = p_id and m.negocio_id = yo.negocio_id);
  elsif p_tabla = 'ajustes' then
    return (select jsonb_build_object(
      'tabla', 'ajustes', 'id', a.id, 'momento', a.momento, 'fecha', a.creado_en, 'sede', s.nombre, 'motivo', a.motivo, 'fotos', a.fotos,
      'registro', pr.nombre, 'entrego', en.nombre, 'recibio', re.nombre,
      'estado', case when privado.ultima_accion('ajustes', a.id) = 'anular' then 'anulado' else 'vigente' end,
      'decision', (select jsonb_build_object('decision', d.decision, 'motivo', d.motivo) from public.decisiones_diferencia d where d.ajuste_id = a.id),
      'valor', coalesce((select sum(al.diferencia_pesos) from public.ajuste_lineas al where al.ajuste_id = a.id), 0),
      'lineas', (select jsonb_agg(jsonb_build_object('producto', p2.nombre, 'tipo', al.tipo, 'registrado', al.registrado, 'real', al.real,
                                                     'diferencia', al.diferencia_unidades, 'pesos', al.diferencia_pesos))
                 from public.ajuste_lineas al left join public.productos p2 on p2.id = al.producto_id where al.ajuste_id = a.id))
      from public.ajustes a
      left join public.sedes s on s.id = a.sede_id
      join public.personas pr on pr.id = a.creado_por
      left join public.personas en on en.id = a.entrego_id
      left join public.personas re on re.id = a.recibio_id
      where a.id = p_id and a.negocio_id = yo.negocio_id);
  end if;
  raise exception 'TABLA_INVALIDA' using errcode = '22023';
end $$;
revoke all on function public.detalle_registro(text, uuid) from public, anon;
grant execute on function public.detalle_registro(text, uuid) to authenticated;

create or replace function public.marcar_alertas_vistas(p_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.exigir_dueno();
begin
  update public.alertas set vista = true, vista_en = now(), vista_por = yo.id
  where negocio_id = yo.negocio_id and id = any(p_ids) and not vista;
end $$;
