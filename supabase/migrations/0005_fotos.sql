-- Migración 5 · Storage de fotos (T013, data-model "Fotos M2")
-- Bucket privado. Ruta: {negocio}/{sede}/{aaaa-mm}/{uuid}.webp|jpg
-- Subir: solo en mi negocio y mi sede (el dueño en cualquier sede de su negocio).
-- Leer: mi negocio (la administradora solo su sede), con URLs firmadas cortas.
-- Sin UPDATE ni DELETE: una foto subida no se cambia ni se borra.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', false, 409600, array['image/webp', 'image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = 409600, allowed_mime_types = array['image/webp', 'image/jpeg'];

create function privado.ruta_foto_valida(nombre text) returns boolean
language sql stable security definer set search_path = '' as $$
  select nombre ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9]{4}-[0-9]{2}/[0-9a-f-]{36}\.(webp|jpg)$'
$$;
revoke all on function privado.ruta_foto_valida(text) from public;
grant execute on function privado.ruta_foto_valida(text) to authenticated;

create policy fotos_subir on storage.objects for insert to authenticated
  with check (
    bucket_id = 'fotos'
    and privado.ruta_foto_valida(name)
    and (storage.foldername(name))[1] = (select privado.mi_negocio())::text
    and ((select privado.es_dueno()) or (storage.foldername(name))[2] = (select privado.mi_sede())::text)
    and exists (
      select 1 from public.sedes s
      where s.negocio_id = (select privado.mi_negocio())
        and s.id::text = (storage.foldername(name))[2])
  );

create policy fotos_leer on storage.objects for select to authenticated
  using (
    bucket_id = 'fotos'
    and (storage.foldername(name))[1] = (select privado.mi_negocio())::text
    and ((select privado.es_dueno()) or (storage.foldername(name))[2] = (select privado.mi_sede())::text)
  );
