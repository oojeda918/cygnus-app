-- T062 · Aviso de espacio de fotos al 80 %. El plan gratis de Supabase da 1 GB de almacenamiento.
-- El límite es un parámetro (nada quemado): limite_fotos_mb, por defecto 1024.
create function public.uso_fotos() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  yo public.personas := privado.exigir_dueno();
  usado bigint;
  limite bigint := coalesce((privado.param(yo.negocio_id, null, 'limite_fotos_mb') #>> '{}')::bigint, 1024) * 1024 * 1024;
begin
  select coalesce(sum((o.metadata ->> 'size')::bigint), 0) into usado
  from storage.objects o where o.bucket_id = 'fotos';
  return jsonb_build_object('usado', usado, 'limite', limite, 'porcentaje', round(100.0 * usado / greatest(limite, 1), 1));
end $$;
revoke all on function public.uso_fotos() from public, anon;
grant execute on function public.uso_fotos() to authenticated;
