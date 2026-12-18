-- Migración 8 · Corrige nombres ambiguos en registrar_fiado (variable m vs. alias m)
create or replace function public.registrar_fiado(p jsonb) returns jsonb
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
      select 1 from public.movimientos mv where mv.cliente_id = cli.id and mv.tipo = 'fiado'
        and mv.creado_en < now() - make_interval(days => plazo)
        and coalesce(privado.ultima_accion('movimientos', mv.id), '') not in ('anular', 'rechazar'))
     and not exists (select 1 from public.abonos_fiado ab where ab.cliente_id = cli.id and ab.creado_en > now() - make_interval(days => plazo)) then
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

