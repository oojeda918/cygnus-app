-- Ronda 13 (R13-6): la administradora puede crear un producto desde la compra; el dueño recibe una alerta.
-- Queda con precio en la sede de quien lo crea. Si ya existe con ese nombre, devuelve el existente.
create or replace function public.crear_producto(p_id uuid, p_nombre text, p_categoria uuid, p_precio bigint) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.yo();
  v_nombre text := regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g');
  existente uuid;
begin
  if exists (select 1 from public.productos where id = p_id and negocio_id = yo.negocio_id) then return p_id; end if;
  if length(v_nombre) = 0 then raise exception 'FALTA_NOMBRE' using errcode = '22023'; end if;
  if coalesce(p_precio, 0) <= 0 then raise exception 'VALOR_INVALIDO' using errcode = '22023'; end if;
  if yo.sede_id is null then raise exception 'SEDE_INVALIDA' using errcode = '22023'; end if;
  if not exists (select 1 from public.categorias_producto where id = p_categoria and negocio_id = yo.negocio_id) then
    raise exception 'CATEGORIA_INVALIDA' using errcode = '22023';
  end if;
  select id into existente from public.productos where negocio_id = yo.negocio_id and lower(nombre) = lower(v_nombre);
  if existente is not null then return existente; end if;
  insert into public.productos (id, negocio_id, categoria_id, nombre) values (p_id, yo.negocio_id, p_categoria, v_nombre);
  insert into public.precios_sede (negocio_id, producto_id, sede_id, precio) values (yo.negocio_id, p_id, yo.sede_id, p_precio);
  if yo.perfil <> 'dueno' then
    perform privado.alerta(yo.negocio_id, yo.sede_id, 'producto_nuevo', 'productos', p_id,
      jsonb_build_object('quien', yo.nombre, 'producto', v_nombre, 'precio', p_precio));
  end if;
  return p_id;
end $$;
revoke all on function public.crear_producto(uuid, text, uuid, bigint) from public, anon;
grant execute on function public.crear_producto(uuid, text, uuid, bigint) to authenticated;

-- Producto que entra a una sede con un turno abierto: se suma a ese turno con 0 unidades y su precio,
-- para que se pueda comprar y contar en el cierre (antes la compra fallaba con PRODUCTO_INVALIDO).
-- El precio del turno queda congelado como siempre: un cambio de precio posterior no toca el turno abierto.
create or replace function privado.producto_a_turno_abierto() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.activo_en_sede then
    insert into public.turno_existencias (negocio_id, turno_id, producto_id, existencia_inicial, precio)
    select new.negocio_id, t.id, new.producto_id, 0, new.precio
    from public.turnos t where t.sede_id = new.sede_id and t.estado = 'abierto'
    on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists producto_a_turno_abierto on public.precios_sede;
create trigger producto_a_turno_abierto after insert or update of activo_en_sede on public.precios_sede
  for each row execute function privado.producto_a_turno_abierto();
