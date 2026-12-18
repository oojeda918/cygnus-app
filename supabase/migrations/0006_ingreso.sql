-- Migración 6 · Ingreso: personas con usuario, contraseña y PIN (Bloque C, spec 004)
-- Decisión (17/12): en vez de la Edge Function `usuarios` (M3), las cuentas las crea una función de la
-- base de datos que solo el dueño activo puede llamar. Mismo control, sin llaves secretas fuera de Supabase.
-- Correo interno: usuario@<codigo>.cygnus.invalid (nunca recibe correos).

-- ── Utilidades privadas ───────────────────────────────────────────────────
create function privado.yo() returns public.personas
language plpgsql stable security definer set search_path = '' as $$
declare p public.personas;
begin
  select * into p from public.personas where auth_user_id = auth.uid() and activa;
  if not found then
    raise exception 'SIN_ACCESO' using errcode = '42501';
  end if;
  return p;
end $$;

create function privado.exigir_dueno() returns public.personas
language plpgsql stable security definer set search_path = '' as $$
declare p public.personas := privado.yo();
begin
  if p.perfil <> 'dueno' then
    raise exception 'SOLO_DUENO' using errcode = '42501';
  end if;
  return p;
end $$;

create function privado.param(p_negocio uuid, p_sede uuid, p_clave text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select valor from public.parametros
  where negocio_id = p_negocio and clave = p_clave and (sede_id = p_sede or sede_id is null)
  order by sede_id nulls last limit 1
$$;

create function privado.correo_interno(p_usuario text, p_codigo text) returns text
language sql immutable set search_path = '' as $$
  select lower(p_usuario) || '@' || lower(p_codigo) || '.cygnus.invalid'
$$;

create function privado.validar_clave(p_clave text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_clave is null or length(p_clave) < 10 then
    raise exception 'CLAVE_CORTA' using errcode = '22023', hint = 'La contraseña debe tener al menos 10 caracteres.';
  end if;
end $$;

-- Crea la cuenta de Auth ya confirmada (no hay registro público)
create function privado.crear_cuenta_auth(p_correo text, p_clave text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := gen_random_uuid();
begin
  perform privado.validar_clave(p_clave);
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token
  ) values (
    '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', p_correo,
    extensions.crypt(p_clave, extensions.gen_salt('bf', 10)), now(),
    '{"provider":"email","providers":["email"]}', '{}', now(), now(),
    '', '', '', '', '', '', '', ''
  );
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), uid, uid::text, 'email',
          jsonb_build_object('sub', uid::text, 'email', p_correo, 'email_verified', true), now(), now(), now());
  return uid;
end $$;

create function privado.cortar_sesiones(p_uid uuid) returns void
language sql security definer set search_path = '' as $$
  delete from auth.sessions where user_id = p_uid;
$$;

-- ── Lo que ve cada persona de sí misma ────────────────────────────────────
create function public.yo() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p public.personas := privado.yo();
begin
  return jsonb_build_object(
    'persona', p.id, 'nombre', p.nombre, 'perfil', p.perfil, 'usuario', p.usuario,
    'negocio', p.negocio_id, 'negocio_nombre', (select nombre from public.negocios where id = p.negocio_id),
    'sede', p.sede_id, 'sede_nombre', (select nombre from public.sedes where id = p.sede_id),
    'debe_cambiar_clave', p.debe_cambiar_clave,
    'minutos_inactividad', coalesce((privado.param(p.negocio_id, p.sede_id, 'minutos_inactividad'))::int, 30));
end $$;

-- La persona ya cambió la contraseña temporal (lo hace con supabase.auth.updateUser)
create function public.clave_cambiada() returns void
language plpgsql security definer set search_path = '' as $$
declare p public.personas := privado.yo();
begin
  update public.personas set debe_cambiar_clave = false where id = p.id;
end $$;

-- ── PIN por celular (C3) ──────────────────────────────────────────────────
create function public.registrar_dispositivo(p_nombre text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p public.personas := privado.yo();
  k bytea := extensions.gen_random_bytes(32);
  d uuid := gen_random_uuid();
begin
  if p_pin !~ '^[0-9]{4}$' then
    raise exception 'PIN_INVALIDO' using errcode = '22023', hint = 'El PIN son 4 números.';
  end if;
  insert into public.dispositivos (id, negocio_id, persona_id, nombre, pin_hash, k_disp)
  values (d, p.negocio_id, p.id, left(coalesce(nullif(trim(p_nombre), ''), 'Celular'), 60),
          extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), k);
  insert into public.ingresos_app (negocio_id, persona_id, dispositivo_id, resultado)
  values (p.negocio_id, p.id, d, 'pin_creado');
  return jsonb_build_object('dispositivo', d, 'k_disp', encode(k, 'base64'));
end $$;

-- La llama el celular SIN sesión. Devuelve la llave del celular solo con el PIN correcto.
-- Mensaje genérico; al 5.º error seguido el PIN queda bloqueado y se pide contraseña.
create function public.desbloquear(p_dispositivo uuid, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d public.dispositivos;
  activa boolean;
begin
  select * into d from public.dispositivos where id = p_dispositivo for update;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'usar_clave');
  end if;
  select pe.activa into activa from public.personas pe where pe.id = d.persona_id;
  if d.revocado or d.bloqueado or not activa then
    insert into public.ingresos_app (negocio_id, persona_id, dispositivo_id, resultado)
    values (d.negocio_id, d.persona_id, d.id, 'pin_rechazado_bloqueado');
    return jsonb_build_object('ok', false, 'motivo', 'usar_clave');
  end if;
  if p_pin ~ '^[0-9]{4}$' and d.pin_hash = extensions.crypt(p_pin, d.pin_hash) then
    update public.dispositivos set intentos = 0, ultimo_uso = now() where id = d.id;
    insert into public.ingresos_app (negocio_id, persona_id, dispositivo_id, resultado)
    values (d.negocio_id, d.persona_id, d.id, 'pin_ok');
    return jsonb_build_object('ok', true, 'k_disp', encode(d.k_disp, 'base64'));
  end if;
  update public.dispositivos set intentos = intentos + 1, bloqueado = (intentos + 1 >= 5) where id = d.id;
  insert into public.ingresos_app (negocio_id, persona_id, dispositivo_id, resultado)
  values (d.negocio_id, d.persona_id, d.id, case when d.intentos + 1 >= 5 then 'pin_bloqueado' else 'pin_errado' end);
  return jsonb_build_object('ok', false,
    'motivo', case when d.intentos + 1 >= 5 then 'usar_clave' else 'pin_errado' end,
    'quedan', greatest(0, 5 - (d.intentos + 1)));
end $$;

create function public.registrar_ingreso(p_resultado text, p_dispositivo uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.personas := privado.yo();
begin
  if p_resultado not in ('clave_ok', 'salida', 'inactividad') then
    raise exception 'RESULTADO_INVALIDO' using errcode = '22023';
  end if;
  insert into public.ingresos_app (negocio_id, persona_id, dispositivo_id, resultado)
  values (p.negocio_id, p.id,
          (select id from public.dispositivos where id = p_dispositivo and persona_id = p.id), p_resultado);
end $$;

-- ── Personas (solo el dueño) ──────────────────────────────────────────────
create function public.crear_persona(
  p_id uuid, p_nombre text, p_perfil text, p_sede uuid default null,
  p_usuario text default null, p_clave_temporal text default null, p_valor_turno bigint default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.exigir_dueno();
  codigo text;
  uid uuid;
begin
  if exists (select 1 from public.personas where id = p_id) then return p_id; end if;  -- idempotente
  if p_perfil not in ('administradora', 'empleado') then
    raise exception 'PERFIL_INVALIDO' using errcode = '22023';
  end if;
  if not exists (select 1 from public.sedes where id = p_sede and negocio_id = yo.negocio_id) then
    raise exception 'SEDE_INVALIDA' using errcode = '22023';
  end if;
  if p_usuario is not null then
    if p_usuario !~ '^[a-z0-9._-]{3,30}$' then
      raise exception 'USUARIO_INVALIDO' using errcode = '22023', hint = 'Usuario en minúsculas, sin espacios (3 a 30).';
    end if;
    if exists (select 1 from public.personas where negocio_id = yo.negocio_id and usuario = p_usuario) then
      raise exception 'USUARIO_EXISTE' using errcode = '23505';
    end if;
    select n.codigo into codigo from public.negocios n where n.id = yo.negocio_id;
    uid := privado.crear_cuenta_auth(privado.correo_interno(p_usuario, codigo), p_clave_temporal);
  end if;
  insert into public.personas (id, negocio_id, sede_id, nombre, perfil, usuario, auth_user_id, valor_turno, debe_cambiar_clave)
  values (p_id, yo.negocio_id, p_sede, trim(p_nombre), p_perfil, p_usuario, uid, p_valor_turno, true);
  return p_id;
end $$;

create function public.editar_persona(p_persona uuid, p_nombre text, p_sede uuid, p_valor_turno bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare yo public.personas := privado.exigir_dueno();
begin
  if p_sede is not null and not exists (select 1 from public.sedes where id = p_sede and negocio_id = yo.negocio_id) then
    raise exception 'SEDE_INVALIDA' using errcode = '22023';
  end if;
  update public.personas set nombre = trim(p_nombre), sede_id = coalesce(p_sede, sede_id), valor_turno = p_valor_turno
  where id = p_persona and negocio_id = yo.negocio_id and perfil <> 'dueno';
end $$;

-- Dar usuario a alguien que no tenía, o poner una contraseña temporal nueva
create function public.reiniciar_clave(p_persona uuid, p_clave_temporal text, p_usuario text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.exigir_dueno();
  p public.personas;
  codigo text;
begin
  select * into p from public.personas where id = p_persona and negocio_id = yo.negocio_id for update;
  if not found or p.perfil = 'dueno' then raise exception 'PERSONA_INVALIDA' using errcode = '22023'; end if;
  perform privado.validar_clave(p_clave_temporal);
  if p.auth_user_id is null then
    if p_usuario is null or p_usuario !~ '^[a-z0-9._-]{3,30}$' then
      raise exception 'USUARIO_INVALIDO' using errcode = '22023';
    end if;
    select n.codigo into codigo from public.negocios n where n.id = yo.negocio_id;
    update public.personas
      set usuario = p_usuario, auth_user_id = privado.crear_cuenta_auth(privado.correo_interno(p_usuario, codigo), p_clave_temporal),
          debe_cambiar_clave = true
    where id = p.id;
  else
    update auth.users set encrypted_password = extensions.crypt(p_clave_temporal, extensions.gen_salt('bf', 10)), updated_at = now()
    where id = p.auth_user_id;
    update public.personas set debe_cambiar_clave = true where id = p.id;
    update public.dispositivos set revocado = true where persona_id = p.id;
    perform privado.cortar_sesiones(p.auth_user_id);
  end if;
end $$;

-- Desactivar corta el acceso en todos los celulares (FR-006)
create function public.cambiar_activa(p_persona uuid, p_activa boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.exigir_dueno();
  p public.personas;
begin
  select * into p from public.personas where id = p_persona and negocio_id = yo.negocio_id for update;
  if not found or p.id = yo.id then raise exception 'PERSONA_INVALIDA' using errcode = '22023'; end if;
  update public.personas set activa = p_activa where id = p.id;
  if p.auth_user_id is not null then
    update auth.users set banned_until = case when p_activa then null else 'infinity'::timestamptz end where id = p.auth_user_id;
    if not p_activa then
      update public.dispositivos set revocado = true where persona_id = p.id;
      perform privado.cortar_sesiones(p.auth_user_id);
    end if;
  end if;
end $$;

-- ── Permisos ──────────────────────────────────────────────────────────────
revoke all on all functions in schema privado from public;
grant execute on function privado.mi_persona(), privado.mi_negocio(), privado.mi_sede(), privado.es_dueno(),
  privado.ruta_foto_valida(text) to authenticated;
grant execute on function public.yo(), public.clave_cambiada(), public.registrar_dispositivo(text, text),
  public.registrar_ingreso(text, uuid), public.crear_persona(uuid, text, text, uuid, text, text, bigint),
  public.editar_persona(uuid, text, uuid, bigint), public.reiniciar_clave(uuid, text, text),
  public.cambiar_activa(uuid, boolean)
  to authenticated;
grant execute on function public.desbloquear(uuid, text) to anon, authenticated;
