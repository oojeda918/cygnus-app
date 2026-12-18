-- Migración 1 · Catálogos y configuración (T009)
-- Fuente: proyecto-claude/plan-v1-administradora/data-model.md v2
-- Reglas: aislamiento por negocio_id con claves foráneas compuestas (A6),
-- dinero en pesos enteros, nada se borra (se archiva).

create schema if not exists privado;
revoke all on schema privado from public;

-- ── Negocio ───────────────────────────────────────────────────────────────
create table public.negocios (
  id          uuid primary key default gen_random_uuid(),
  nombre      text not null check (length(trim(nombre)) > 0),
  codigo      text not null unique check (codigo ~ '^[a-z0-9-]{2,30}$'),
  creado_en   timestamptz not null default now()
);

create table public.sedes (
  id          uuid not null default gen_random_uuid(),
  negocio_id  uuid not null references public.negocios (id),
  nombre      text not null check (length(trim(nombre)) > 0),
  activa      boolean not null default true,
  creado_en   timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  unique (negocio_id, nombre)
);

create table public.personas (
  id                  uuid not null default gen_random_uuid(),
  negocio_id          uuid not null references public.negocios (id),
  sede_id             uuid,
  nombre              text not null check (length(trim(nombre)) > 0),
  perfil              text not null check (perfil in ('dueno', 'administradora', 'empleado')),
  usuario             text check (usuario ~ '^[a-z0-9._-]{3,30}$'),
  auth_user_id        uuid unique references auth.users (id),
  valor_turno         bigint check (valor_turno > 0),
  activa              boolean not null default true,
  debe_cambiar_clave  boolean not null default true,
  creado_en           timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  unique (negocio_id, usuario),
  foreign key (negocio_id, sede_id) references public.sedes (negocio_id, id),
  -- la administradora y los empleados pertenecen a una sede
  check (perfil = 'dueno' or sede_id is not null),
  -- quien entra a la app tiene usuario
  check (auth_user_id is null or usuario is not null)
);

create table public.parametros (
  id          uuid not null default gen_random_uuid(),
  negocio_id  uuid not null references public.negocios (id),
  sede_id     uuid,                     -- nulo = vale para todo el negocio
  clave       text not null check (clave ~ '^[a-z_]{3,40}$'),
  valor       jsonb not null,
  primary key (id),
  unique (negocio_id, id),
  unique nulls not distinct (negocio_id, sede_id, clave),
  foreign key (negocio_id, sede_id) references public.sedes (negocio_id, id)
);

-- PIN verificado en el servidor (C3). Nadie lo lee por la API.
create table public.dispositivos (
  id          uuid not null default gen_random_uuid(),
  negocio_id  uuid not null,
  persona_id  uuid not null,
  nombre      text not null,
  pin_hash    text not null,
  k_disp      bytea not null check (octet_length(k_disp) = 32),
  intentos    integer not null default 0 check (intentos >= 0),
  bloqueado   boolean not null default false,
  revocado    boolean not null default false,
  ultimo_uso  timestamptz,
  creado_en   timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, persona_id) references public.personas (negocio_id, id)
);

-- Bolsillos: con sede = de la sede (entran al cierre); sin sede = del negocio (del dueño).
create table public.bolsillos (
  id          uuid not null default gen_random_uuid(),
  negocio_id  uuid not null references public.negocios (id),
  sede_id     uuid,
  nombre      text not null check (length(trim(nombre)) > 0),
  orden       integer not null default 0,
  activo      boolean not null default true,
  primary key (id),
  unique (negocio_id, id),
  unique nulls not distinct (negocio_id, sede_id, nombre),
  foreign key (negocio_id, sede_id) references public.sedes (negocio_id, id)
);

-- ── Productos ─────────────────────────────────────────────────────────────
create table public.categorias_producto (
  id          uuid not null default gen_random_uuid(),
  negocio_id  uuid not null references public.negocios (id),
  nombre      text not null check (length(trim(nombre)) > 0),
  orden       integer not null default 0,
  activa      boolean not null default true,
  primary key (id),
  unique (negocio_id, id),
  unique (negocio_id, nombre)
);

create table public.productos (
  id             uuid not null default gen_random_uuid(),
  negocio_id     uuid not null references public.negocios (id),
  categoria_id   uuid not null,
  nombre         text not null check (length(trim(nombre)) > 0),
  unidad_conteo  text not null default 'unidad',
  activo         boolean not null default true,
  creado_en      timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  unique (negocio_id, nombre),
  foreign key (negocio_id, categoria_id) references public.categorias_producto (negocio_id, id)
);

-- Lista de precios propia por sede (D1)
create table public.precios_sede (
  id              uuid not null default gen_random_uuid(),
  negocio_id      uuid not null,
  producto_id     uuid not null,
  sede_id         uuid not null,
  precio          bigint not null check (precio > 0),
  activo_en_sede  boolean not null default true,
  favorito        boolean not null default false,
  orden           integer not null default 0,
  primary key (id),
  unique (negocio_id, id),
  unique (negocio_id, producto_id, sede_id),
  foreign key (negocio_id, producto_id) references public.productos (negocio_id, id),
  foreign key (negocio_id, sede_id) references public.sedes (negocio_id, id)
);

-- Botones rápidos +N en compras (la administradora puede sugerir)
create table public.presentaciones (
  id            uuid not null default gen_random_uuid(),
  negocio_id    uuid not null,
  producto_id   uuid not null,
  nombre        text not null check (length(trim(nombre)) > 0),
  unidades      integer not null check (unidades > 1),
  orden         integer not null default 0,
  activa        boolean not null default true,
  estado        text not null default 'aprobada' check (estado in ('aprobada', 'sugerida', 'rechazada')),
  sugerida_por  uuid,
  primary key (id),
  unique (negocio_id, id),
  unique (negocio_id, producto_id, unidades),
  foreign key (negocio_id, producto_id) references public.productos (negocio_id, id),
  foreign key (negocio_id, sugerida_por) references public.personas (negocio_id, id)
);

-- ── Salidas de plata ──────────────────────────────────────────────────────
create table public.grupos_salida (
  id          uuid not null default gen_random_uuid(),
  negocio_id  uuid not null references public.negocios (id),
  nombre      text not null check (length(trim(nombre)) > 0),
  orden       integer not null default 0,
  archivado   boolean not null default false,
  primary key (id),
  unique (negocio_id, id),
  unique (negocio_id, nombre)
);

create table public.categorias_salida (
  id              uuid not null default gen_random_uuid(),
  negocio_id      uuid not null,
  grupo_id        uuid not null,
  nombre          text not null check (length(trim(nombre)) > 0),
  -- las categorías con lógica se reconocen por rol, nunca por el nombre
  rol_sistema     text check (rol_sistema in ('compra', 'pago_turno', 'vale', 'incentivo', 'retiro_dueno', 'pago_proveedor')),
  exige_concepto  boolean not null default false,
  archivada       boolean not null default false,
  primary key (id),
  unique (negocio_id, id),
  unique (negocio_id, nombre),
  foreign key (negocio_id, grupo_id) references public.grupos_salida (negocio_id, id)
);
create unique index categorias_salida_un_rol on public.categorias_salida (negocio_id, rol_sistema)
  where rol_sistema is not null;

create table public.motivos_frecuentes (
  id          uuid not null default gen_random_uuid(),
  negocio_id  uuid not null references public.negocios (id),
  uso         text not null,
  texto       text not null check (length(trim(texto)) > 0),
  orden       integer not null default 0,
  activo      boolean not null default true,
  primary key (id),
  unique (negocio_id, id)
);

-- ── Terceros ──────────────────────────────────────────────────────────────
create table public.proveedores (
  id            uuid not null default gen_random_uuid(),
  negocio_id    uuid not null references public.negocios (id),
  nombre        text not null check (length(trim(nombre)) > 0),
  celular       text check (celular ~ '^[0-9+ ]{7,20}$'),
  dias_credito  integer not null default 0 check (dias_credito >= 0),
  activo        boolean not null default true,
  creado_por    uuid,
  creado_en     timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  unique (negocio_id, nombre),
  foreign key (negocio_id, creado_por) references public.personas (negocio_id, id)
);

create table public.clientes (
  id                  uuid not null default gen_random_uuid(),
  negocio_id          uuid not null references public.negocios (id),
  nombre              text not null check (length(trim(nombre)) > 0),
  celular             text check (celular ~ '^[0-9+ ]{7,20}$'),
  cupo                bigint check (cupo > 0),     -- nulo = parámetro cupo_fiado_defecto
  creado_por          uuid,
  revisado_por_dueno  boolean not null default false,
  activo              boolean not null default true,
  creado_en           timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, creado_por) references public.personas (negocio_id, id)
);

-- ── Envases retornables (C1) ──────────────────────────────────────────────
create table public.tipos_envase (
  id            uuid not null default gen_random_uuid(),
  negocio_id    uuid not null references public.negocios (id),
  nombre        text not null check (length(trim(nombre)) > 0),
  proveedor_id  uuid,
  activo        boolean not null default true,
  primary key (id),
  unique (negocio_id, id),
  unique (negocio_id, nombre),
  foreign key (negocio_id, proveedor_id) references public.proveedores (negocio_id, id)
);

create table public.producto_envase (
  negocio_id      uuid not null,
  producto_id     uuid not null,
  tipo_envase_id  uuid not null,
  primary key (negocio_id, producto_id),
  foreign key (negocio_id, producto_id) references public.productos (negocio_id, id),
  foreign key (negocio_id, tipo_envase_id) references public.tipos_envase (negocio_id, id)
);
