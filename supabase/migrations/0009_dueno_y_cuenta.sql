-- Migración 9 · Funciones del dueño (spec 005) y Mi cuenta (spec 004 H4)

-- Las categorías con rol fijo no se archivan (002 FR-014b)
alter table public.categorias_salida
  add constraint categorias_fijas_no_se_archivan check (not (archivada and rol_sistema in ('compra', 'pago_turno', 'vale')));

-- ── Estado derivado de un movimiento (A7) ─────────────────────────────────
create function privado.estado_mov(p_tipo text, p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when privado.ultima_accion('movimientos', p_id) = 'anular' then 'anulado'
    when privado.ultima_accion('movimientos', p_id) = 'rechazar' then 'rechazado'
    when privado.ultima_accion('movimientos', p_id) = 'aprobar' then 'aprobado'
    when p_tipo in ('vale', 'fiado') then 'pendiente'
    else 'vigente' end
$$;

create function public.estado_movimientos(p_turno uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare yo public.personas := privado.yo();
begin
  return coalesce((select jsonb_object_agg(m.id, jsonb_build_object(
      'estado', privado.estado_mov(m.tipo, m.id),
      'correccion_pedida', exists (select 1 from public.solicitudes_correccion s where s.referencia_id = m.id)))
    from public.movimientos m
    where m.turno_id = p_turno and m.negocio_id = yo.negocio_id and (yo.perfil = 'dueno' or m.sede_id = yo.sede_id)), '{}');
end $$;

-- ── Mi cuenta (solo lectura, lo propio) ───────────────────────────────────
create function public.cuenta_propia() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  yo public.personas := privado.yo();
  inicio date := case when extract(day from current_date) <= 15 then date_trunc('month', current_date)::date
                      else (date_trunc('month', current_date) + interval '15 days')::date end;
begin
  return jsonb_build_object(
    'nombre', yo.nombre,
    'periodo_desde', inicio,
    'valor_turno', coalesce(yo.valor_turno, (privado.param(yo.negocio_id, yo.sede_id, 'valor_turno_defecto'))::bigint),
    'vales', coalesce((select jsonb_agg(jsonb_build_object('fecha', m.creado_en, 'valor', m.valor, 'concepto', m.concepto,
                         'estado', privado.estado_mov(m.tipo, m.id)) order by m.creado_en desc)
               from public.movimientos m where m.persona_id = yo.id and m.tipo = 'vale' and m.creado_en >= inicio), '[]'),
    'pagos_turno', coalesce((select jsonb_agg(jsonb_build_object('fecha', m.creado_en, 'valor', m.valor) order by m.creado_en desc)
               from public.movimientos m where m.persona_id = yo.id and m.tipo = 'pago_turno' and m.creado_en >= inicio
                 and privado.vigente('movimientos', m.id)), '[]'),
    'incentivos', coalesce((select jsonb_agg(jsonb_build_object('fecha', m.creado_en, 'valor', m.valor, 'concepto', m.concepto) order by m.creado_en desc)
               from public.movimientos m where m.persona_id = yo.id and m.tipo = 'incentivo' and m.creado_en >= inicio
                 and privado.vigente('movimientos', m.id)), '[]'),
    'deudas', coalesce((select jsonb_agg(jsonb_build_object('fecha', d.creado_en, 'origen', d.origen, 'valor', d.valor) order by d.creado_en desc)
               from public.deudas d where d.persona_id = yo.id), '[]'),
    'total_deudas', coalesce((select sum(d.valor) from public.deudas d where d.persona_id = yo.id), 0),
    'vales_periodo', coalesce((select sum(m.valor) from public.movimientos m where m.persona_id = yo.id and m.tipo = 'vale'
               and m.creado_en >= inicio and privado.estado_mov(m.tipo, m.id) in ('pendiente', 'aprobado')), 0));
end $$;

-- ── Tablero del dueño ─────────────────────────────────────────────────────
create function public.resumen_dueno() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare yo public.personas := privado.exigir_dueno();
begin
  return jsonb_build_object(
    'alertas', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'tipo', a.tipo, 'sede', s.nombre, 'datos', a.datos,
                          'tabla', a.referencia_tabla, 'registro', a.referencia_id, 'fecha', a.creado_en) order by a.creado_en desc)
               from (select * from public.alertas where negocio_id = yo.negocio_id and not vista order by creado_en desc limit 100) a
               left join public.sedes s on s.id = a.sede_id), '[]'),
    'pendientes', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'tipo', m.tipo, 'valor', m.valor, 'fecha', m.creado_en,
                          'sede', s.nombre, 'registro', pr.nombre, 'para', pe.nombre, 'cliente', c.nombre, 'concepto', m.concepto,
                          'fotos', m.fotos,
                          'lineas', (select jsonb_agg(jsonb_build_object('producto', coalesce(p2.nombre, fl.concepto), 'cantidad', fl.cantidad, 'valor', fl.valor))
                                     from public.fiado_lineas fl left join public.productos p2 on p2.id = fl.producto_id where fl.movimiento_id = m.id))
                          order by m.creado_en)
               from public.movimientos m join public.sedes s on s.id = m.sede_id join public.personas pr on pr.id = m.creado_por
               left join public.personas pe on pe.id = m.persona_id left join public.clientes c on c.id = m.cliente_id
               where m.negocio_id = yo.negocio_id and m.tipo in ('vale', 'fiado') and privado.ultima_accion('movimientos', m.id) is null), '[]'),
    'correcciones', coalesce((select jsonb_agg(jsonb_build_object('id', sc.id, 'tabla', sc.referencia_tabla, 'registro', sc.referencia_id,
                          'motivo', sc.motivo, 'quien', pe.nombre, 'fecha', sc.creado_en) order by sc.creado_en)
               from public.solicitudes_correccion sc join public.personas pe on pe.id = sc.solicitada_por
               where sc.negocio_id = yo.negocio_id
                 and not exists (select 1 from public.correcciones co where co.referencia_id = sc.referencia_id and co.creado_en > sc.creado_en)), '[]'),
    'turnos_abiertos', coalesce((select jsonb_agg(jsonb_build_object('turno', t.id, 'sede', s.nombre, 'responsable', pe.nombre, 'desde', t.abierto_en))
               from public.turnos t join public.sedes s on s.id = t.sede_id join public.personas pe on pe.id = t.responsable_id
               where t.negocio_id = yo.negocio_id and t.estado = 'abierto'), '[]'));
end $$;

create function public.marcar_alertas_vistas(p_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.exigir_dueno();
begin
  update public.alertas set vista = true where negocio_id = yo.negocio_id and id = any(p_ids);
end $$;

-- Aprobar / rechazar vales y fiados; anular cualquier registro (con motivo, conserva el original)
create function public.decidir(p_tabla text, p_registro uuid, p_accion text, p_motivo text default null) returns void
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

-- Faltante de cierre o de ajuste: cargar a la nómina del responsable o asumirlo (005 H4)
create function public.decidir_diferencia(p_cierre uuid, p_ajuste uuid, p_decision text, p_motivo text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.exigir_dueno();
  quien uuid;
  valor bigint;
begin
  if p_decision not in ('cargar_nomina', 'asumir') then raise exception 'ACCION_INVALIDA' using errcode = '22023'; end if;
  if exists (select 1 from public.decisiones_diferencia where cierre_id = p_cierre or ajuste_id = p_ajuste) then
    raise exception 'YA_DECIDIDO' using errcode = '22023';
  end if;
  if p_cierre is not null then
    select t.responsable_id, -c.diferencia into quien, valor from public.cierres c join public.turnos t on t.id = c.turno_id
    where c.id = p_cierre and c.negocio_id = yo.negocio_id;
  else
    select a.entrego_id, -coalesce((select sum(al.diferencia_pesos) from public.ajuste_lineas al where al.ajuste_id = a.id), 0)
    into quien, valor from public.ajustes a where a.id = p_ajuste and a.negocio_id = yo.negocio_id;
    quien := coalesce(quien, (select recibio_id from public.ajustes where id = p_ajuste));
  end if;
  if quien is null then raise exception 'NO_EXISTE' using errcode = '22023'; end if;
  insert into public.decisiones_diferencia (id, negocio_id, cierre_id, ajuste_id, decision, motivo, hecha_por)
  values (gen_random_uuid(), yo.negocio_id, p_cierre, p_ajuste, p_decision, nullif(trim(coalesce(p_motivo, '')), ''), yo.id);
  if p_decision = 'cargar_nomina' and valor > 0 then
    insert into public.deudas (negocio_id, persona_id, origen, referencia_tabla, referencia_id, valor)
    values (yo.negocio_id, quien, case when p_cierre is not null then 'cierre' else 'ajuste' end,
            case when p_cierre is not null then 'cierres' else 'ajustes' end, coalesce(p_cierre, p_ajuste), valor);
  end if;
end $$;

-- ── Cierres: reporte full del dueño ───────────────────────────────────────
create function public.cierres_dueno(p_desde date default null, p_sede uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare yo public.personas := privado.exigir_dueno();
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'cierre', c.id, 'turno', t.id, 'sede', s.nombre, 'fecha', t.fecha_operativa, 'enviado_en', c.creado_en,
      'responsable', pr.nombre, 'cerrado_por', pc.nombre, 'por_otra_persona', c.por_otra_persona,
      'venta', c.venta_inventario, 'diferencia', c.diferencia, 'semaforo', c.semaforo,
      'decision', (select d.decision from public.decisiones_diferencia d where d.cierre_id = c.id)) order by c.creado_en desc)
    from public.cierres c join public.turnos t on t.id = c.turno_id join public.sedes s on s.id = t.sede_id
    join public.personas pr on pr.id = t.responsable_id join public.personas pc on pc.id = c.cerrado_por
    where c.negocio_id = yo.negocio_id and (p_sede is null or t.sede_id = p_sede)
      and t.fecha_operativa >= coalesce(p_desde, current_date - 45)), '[]');
end $$;

create function public.reporte_cierre(p_cierre uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  yo public.personas := privado.exigir_dueno();
  c public.cierres;
  t public.turnos;
begin
  select * into c from public.cierres where id = p_cierre and negocio_id = yo.negocio_id;
  if not found then raise exception 'NO_EXISTE' using errcode = '22023'; end if;
  select * into t from public.turnos where id = c.turno_id;
  return jsonb_build_object(
    'cierre', c.id, 'turno', t.id, 'sede', (select nombre from public.sedes where id = t.sede_id),
    'fecha', t.fecha_operativa, 'abierto_en', t.abierto_en, 'enviado_en', c.creado_en,
    'responsable', (select nombre from public.personas where id = t.responsable_id),
    'cerrado_por', (select nombre from public.personas where id = c.cerrado_por), 'por_otra_persona', c.por_otra_persona,
    'evidencias', c.evidencias, 'base_inicial', t.base_inicial, 'base_esperada', c.base_esperada, 'base_dejada', c.base_dejada,
    'motivo_base', c.motivo_base, 'venta', c.venta_inventario, 'salidas', c.total_salidas, 'fiados', c.total_fiados,
    'diferencia', c.diferencia, 'semaforo', c.semaforo,
    'decision', (select jsonb_build_object('decision', d.decision, 'motivo', d.motivo) from public.decisiones_diferencia d where d.cierre_id = c.id),
    'dinero', (select jsonb_agg(jsonb_build_object('bolsillo', b.nombre, 'valor', cd.valor) order by b.orden)
               from public.cierre_dinero cd join public.bolsillos b on b.id = cd.bolsillo_id where cd.cierre_id = c.id),
    'lineas', (select jsonb_agg(jsonb_build_object('producto', p.nombre, 'sugerido', cl.sugerido, 'contado', cl.contado,
                 'venta', cl.venta, 'precio', cl.precio, 'valor', cl.valor, 'editado', cl.editado) order by p.nombre)
               from public.cierre_lineas cl join public.productos p on p.id = cl.producto_id where cl.cierre_id = c.id),
    'movimientos', (select jsonb_agg(jsonb_build_object('id', m.id, 'tipo', m.tipo, 'valor', m.valor, 'hora', m.creado_en,
                 'categoria', cs.nombre, 'persona', pe.nombre, 'cliente', cli.nombre, 'concepto', m.concepto,
                 'sale_de_base', m.sale_de_base, 'va_a_base', m.va_a_base, 'fotos', m.fotos, 'lat', m.lat, 'lon', m.lon,
                 'estado', privado.estado_mov(m.tipo, m.id),
                 'pagos', (select jsonb_agg(jsonb_build_object('bolsillo', b.nombre, 'valor', mp.valor))
                           from public.movimiento_pagos mp join public.bolsillos b on b.id = mp.bolsillo_id where mp.movimiento_id = m.id))
                 order by m.creado_en)
               from public.movimientos m left join public.categorias_salida cs on cs.id = m.categoria_salida_id
               left join public.personas pe on pe.id = m.persona_id left join public.clientes cli on cli.id = m.cliente_id
               where m.turno_id = t.id),
    'ajustes', (select jsonb_agg(jsonb_build_object('id', a.id, 'momento', a.momento, 'motivo', a.motivo, 'fotos', a.fotos,
                 'entrego', pe.nombre, 'hora', a.creado_en,
                 'lineas', (select jsonb_agg(jsonb_build_object('tipo', al.tipo, 'producto', p.nombre, 'registrado', al.registrado,
                              'real', al.real, 'diferencia_pesos', al.diferencia_pesos))
                            from public.ajuste_lineas al left join public.productos p on p.id = al.producto_id where al.ajuste_id = a.id))
                 order by a.creado_en)
               from public.ajustes a left join public.personas pe on pe.id = a.entrego_id where a.turno_id = t.id));
end $$;

-- ── Cuentas por pagar (005 FR-009d) ───────────────────────────────────────
create function privado.pagado_factura(p_factura uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(pf.valor), 0)::bigint from public.pagos_factura pf
  where pf.factura_id = p_factura and privado.vigente('movimientos', pf.movimiento_id)
$$;

create function public.lo_que_debo() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare yo public.personas := privado.exigir_dueno();
begin
  return jsonb_build_object(
    'facturas', coalesce((select jsonb_agg(x order by x ->> 'vence_el') from (
        select jsonb_build_object('factura', f.id, 'proveedor', pv.nombre, 'proveedor_id', pv.id, 'celular', pv.celular,
          'sede', s.nombre, 'numero', f.numero, 'fecha', f.fecha, 'vence_el', f.vence_el, 'total', f.total,
          'pagado', privado.pagado_factura(f.id), 'saldo', f.total - privado.pagado_factura(f.id),
          'vencida', f.vence_el < current_date, 'fotos', f.fotos) as x
        from public.facturas_proveedor f join public.proveedores pv on pv.id = f.proveedor_id join public.sedes s on s.id = f.sede_id
        where f.negocio_id = yo.negocio_id and privado.vigente('facturas_proveedor', f.id)
          and f.total - privado.pagado_factura(f.id) > 0) q), '[]'),
    'fe_pendientes', coalesce((select jsonb_agg(jsonb_build_object('proveedor', pv.nombre, 'cantidad', q.n, 'facturas', q.lista) order by q.n desc)
        from (select f.proveedor_id, count(*) as n,
                     jsonb_agg(jsonb_build_object('factura', f.id, 'numero', f.numero, 'fecha', f.fecha, 'total', f.total) order by f.fecha) as lista
              from public.facturas_proveedor f
              where f.negocio_id = yo.negocio_id and not f.fe_recibida and privado.vigente('facturas_proveedor', f.id)
                and not exists (select 1 from public.correcciones co where co.referencia_id = f.id and co.accion = 'fe_recibida')
              group by f.proveedor_id) q join public.proveedores pv on pv.id = q.proveedor_id), '[]'));
end $$;

-- El dueño abona a una factura desde un bolsillo del negocio (no entra al cuadre de la sede)
create function public.pagar_factura(p_id uuid, p_factura uuid, p_valor bigint, p_bolsillo uuid, p_fotos text[] default '{}') returns void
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
          p_valor, f.id, coalesce(p_fotos, '{}'), yo.id) returning * into m;
  perform privado.guardar_pagos(m, jsonb_build_array(jsonb_build_object('bolsillo', p_bolsillo, 'valor', p_valor)), true);
  insert into public.pagos_factura (negocio_id, factura_id, movimiento_id, valor) values (yo.negocio_id, f.id, m.id, p_valor);
end $$;

create function public.marcar_fe_recibida(p_factura uuid, p_numero text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.exigir_dueno();
begin
  if not exists (select 1 from public.facturas_proveedor where id = p_factura and negocio_id = yo.negocio_id) then
    raise exception 'NO_EXISTE' using errcode = '22023';
  end if;
  insert into public.correcciones (id, negocio_id, referencia_tabla, referencia_id, accion, valores_nuevos, hecha_por)
  values (gen_random_uuid(), yo.negocio_id, 'facturas_proveedor', p_factura, 'fe_recibida',
          jsonb_build_object('fe_numero', p_numero, 'fe_fecha', current_date), yo.id);
end $$;

-- ── Cuentas por cobrar (005 FR-009e) ──────────────────────────────────────
create function public.me_deben() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  yo public.personas := privado.exigir_dueno();
  plazo int := coalesce((privado.param(yo.negocio_id, null, 'plazo_fiado_dias'))::int, 15);
begin
  return coalesce((select jsonb_agg(x order by (x ->> 'saldo')::bigint desc) from (
      select jsonb_build_object('cliente', c.id, 'nombre', c.nombre, 'celular', c.celular, 'saldo', privado.saldo_cliente(c.id),
        'desde', (select min(m.creado_en) from public.movimientos m where m.cliente_id = c.id and m.tipo = 'fiado'
                  and coalesce(privado.ultima_accion('movimientos', m.id), '') not in ('anular', 'rechazar')),
        'vencido', exists (select 1 from public.movimientos m where m.cliente_id = c.id and m.tipo = 'fiado'
                  and m.creado_en < now() - make_interval(days => plazo)
                  and coalesce(privado.ultima_accion('movimientos', m.id), '') not in ('anular', 'rechazar'))) as x
      from public.clientes c where c.negocio_id = yo.negocio_id and privado.saldo_cliente(c.id) > 0) q), '[]');
end $$;

create function public.registrar_abono(p_id uuid, p_cliente uuid, p_valor bigint, p_bolsillo uuid, p_fotos text[] default '{}') returns void
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.exigir_dueno();
begin
  if exists (select 1 from public.abonos_fiado where id = p_id) then return; end if;
  if not exists (select 1 from public.clientes where id = p_cliente and negocio_id = yo.negocio_id) then raise exception 'NO_EXISTE' using errcode = '22023'; end if;
  if not exists (select 1 from public.bolsillos where id = p_bolsillo and negocio_id = yo.negocio_id and activo) then raise exception 'BOLSILLO_INVALIDO' using errcode = '22023'; end if;
  if p_valor is null or p_valor <= 0 then raise exception 'VALOR_INVALIDO' using errcode = '22023'; end if;
  insert into public.abonos_fiado (id, negocio_id, cliente_id, valor, bolsillo_id, fotos, creado_por)
  values (p_id, yo.negocio_id, p_cliente, p_valor, p_bolsillo, coalesce(p_fotos, '{}'), yo.id);
end $$;

-- Copiar la lista de precios de una sede a otra (D1): solo agrega lo que falta
create function public.importar_precios(p_desde uuid, p_hacia uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.exigir_dueno();
  n integer;
begin
  if (select count(*) from public.sedes where id in (p_desde, p_hacia) and negocio_id = yo.negocio_id) <> 2 then
    raise exception 'SEDE_INVALIDA' using errcode = '22023';
  end if;
  insert into public.precios_sede (negocio_id, producto_id, sede_id, precio, activo_en_sede, favorito, orden)
  select yo.negocio_id, ps.producto_id, p_hacia, ps.precio, ps.activo_en_sede, ps.favorito, ps.orden
  from public.precios_sede ps where ps.sede_id = p_desde
  on conflict (negocio_id, producto_id, sede_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Ajuste de inventario del dueño fuera de turno (corrige hacia adelante, A7)
create function public.ajuste_dueno(p_id uuid, p_sede uuid, p_lineas jsonb, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.exigir_dueno();
  l jsonb;
  actual int;
  precio bigint;
begin
  if exists (select 1 from public.ajustes where id = p_id) then return; end if;
  if not exists (select 1 from public.sedes where id = p_sede and negocio_id = yo.negocio_id) then raise exception 'SEDE_INVALIDA' using errcode = '22023'; end if;
  if exists (select 1 from public.turnos where sede_id = p_sede and estado = 'abierto') then raise exception 'TURNO_ABIERTO' using errcode = '22023'; end if;
  if length(trim(coalesce(p_motivo, ''))) = 0 then raise exception 'FALTA_MOTIVO' using errcode = '22023'; end if;
  insert into public.ajustes (id, negocio_id, sede_id, momento, motivo, creado_por)
  values (p_id, yo.negocio_id, p_sede, 'dueno', trim(p_motivo), yo.id);
  for l in select * from jsonb_array_elements(coalesce(p_lineas, '[]')) loop
    select e.existencia into actual from privado.existencias_heredadas(p_sede) e where e.producto_id = (l ->> 'producto')::uuid;
    select ps.precio into precio from public.precios_sede ps where ps.sede_id = p_sede and ps.producto_id = (l ->> 'producto')::uuid;
    if actual is null then raise exception 'PRODUCTO_INVALIDO' using errcode = '22023'; end if;
    insert into public.ajuste_lineas (negocio_id, ajuste_id, tipo, producto_id, registrado, real, diferencia_unidades, diferencia_pesos)
    values (yo.negocio_id, p_id, 'producto', (l ->> 'producto')::uuid, actual, (l ->> 'real')::int,
            (l ->> 'real')::int - actual, ((l ->> 'real')::int - actual) * precio);
  end loop;
end $$;

-- Stock y precios de la sede (consulta, 004 T054): existencias del turno abierto o heredadas
create function public.stock_sede(p_sede uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  yo public.personas := privado.yo();
  sede uuid := case when yo.perfil = 'dueno' then coalesce(p_sede, yo.sede_id) else yo.sede_id end;
  t uuid;
begin
  select id into t from public.turnos where sede_id = sede and estado = 'abierto';
  return coalesce((select jsonb_agg(jsonb_build_object('producto', p.nombre, 'categoria', cp.nombre, 'precio', ps.precio,
           'existencia', coalesce(s.sugerido, e.existencia)) order by cp.orden, p.nombre)
    from public.precios_sede ps join public.productos p on p.id = ps.producto_id and p.activo
    join public.categorias_producto cp on cp.id = p.categoria_id
    left join privado.existencias_heredadas(sede) e on e.producto_id = ps.producto_id
    left join privado.sugeridos(t) s on s.producto_id = ps.producto_id
    where ps.sede_id = sede and ps.activo_en_sede and ps.negocio_id = yo.negocio_id), '[]');
end $$;

-- ── Permisos ──────────────────────────────────────────────────────────────
revoke all on all functions in schema privado from public;
grant execute on function privado.mi_persona(), privado.mi_negocio(), privado.mi_sede(), privado.es_dueno(),
  privado.ruta_foto_valida(text) to authenticated;
grant execute on function
  public.estado_movimientos(uuid), public.cuenta_propia(), public.resumen_dueno(), public.marcar_alertas_vistas(uuid[]),
  public.decidir(text, uuid, text, text), public.decidir_diferencia(uuid, uuid, text, text),
  public.cierres_dueno(date, uuid), public.reporte_cierre(uuid), public.lo_que_debo(),
  public.pagar_factura(uuid, uuid, bigint, uuid, text[]), public.marcar_fe_recibida(uuid, text), public.me_deben(),
  public.registrar_abono(uuid, uuid, bigint, uuid, text[]), public.importar_precios(uuid, uuid),
  public.ajuste_dueno(uuid, uuid, jsonb, text), public.stock_sede(uuid)
to authenticated;
