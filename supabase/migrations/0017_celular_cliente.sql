-- Spec 006 · Fase 4 (FR-001): el WhatsApp del fiado siempre se ofrece; si el cliente no tiene celular,
-- la administradora lo anota ahí mismo y queda guardado (sin poder tocar nada más del cliente).
create function public.guardar_celular_cliente(p_cliente uuid, p_celular text) returns void
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.yo(); limpio text := privado.normalizar_celular(p_celular);
begin
  if limpio is null then raise exception 'CELULAR_INVALIDO' using errcode = '22023'; end if;
  update public.clientes set celular = limpio where id = p_cliente and negocio_id = yo.negocio_id;
  if not found then raise exception 'NO_EXISTE' using errcode = '22023'; end if;
end $$;
revoke all on function public.guardar_celular_cliente(uuid, text) from public, anon;
grant execute on function public.guardar_celular_cliente(uuid, text) to authenticated;
