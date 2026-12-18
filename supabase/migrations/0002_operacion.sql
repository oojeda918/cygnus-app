-- Migración 2 · Tablas de operación (T010)
-- 🔒 = inmutable (se protege en la migración 3). El id lo genera el celular (idempotencia, A2).
-- Los saldos y estados se derivan, nunca se guardan (A7).

-- ── Turno ─────────────────────────────────────────────────────────────────
create table public.turnos (
  id               uuid not null default gen_random_uuid(),
  negocio_id       uuid not null,
  sede_id          uuid not null,
  responsable_id   uuid not null,                 -- quien abrió; responde por diferencias
  estado           text not null default 'abierto' check (estado in ('abierto', 'cerrado')),
  abierto_en       timestamptz not null default now(),
  fecha_operativa  date not null,
  base_inicial     bigint not null check (base_inicial >= 0),
  version          integer not null default 1 check (version >= 1),
  cerrado_en       timestamptz,
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, sede_id) references public.sedes (negocio_id, id),
  foreign key (negocio_id, responsable_id) references public.personas (negocio_id, id),
  check ((estado = 'cerrado') = (cerrado_en is not null))
);
-- Un solo turno abierto por sede (A3)
create unique index turnos_uno_abierto_por_sede on public.turnos (sede_id) where estado = 'abierto';
create index turnos_negocio_sede_fecha on public.turnos (negocio_id, sede_id, fecha_operativa desc);

-- 🔒 Foto al abrir: existencias y precios del turno (M5)
create table public.turno_existencias (
  negocio_id          uuid not null,
  turno_id            uuid not null,
  producto_id         uuid not null,
  existencia_inicial  integer not null,
  precio              bigint not null check (precio > 0),
  primary key (negocio_id, turno_id, producto_id),
  foreign key (negocio_id, turno_id) references public.turnos (negocio_id, id),
  foreign key (negocio_id, producto_id) references public.productos (negocio_id, id)
);

-- 🔒 Diferencias de inventario o de plata
create table public.ajustes (
  id                 uuid not null,
  negocio_id         uuid not null,
  turno_id           uuid,                         -- nulo en ajustes del dueño fuera de turno
  sede_id            uuid not null,
  momento            text not null check (momento in ('apertura', 'durante', 'dueno')),
  turno_anterior_id  uuid,
  entrego_id         uuid,
  recibio_id         uuid,
  motivo             text not null check (length(trim(motivo)) > 0),
  fotos              text[] not null default '{}',
  creado_por         uuid not null,
  creado_en          timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, turno_id) references public.turnos (negocio_id, id),
  foreign key (negocio_id, sede_id) references public.sedes (negocio_id, id),
  foreign key (negocio_id, turno_anterior_id) references public.turnos (negocio_id, id),
  foreign key (negocio_id, entrego_id) references public.personas (negocio_id, id),
  foreign key (negocio_id, recibio_id) references public.personas (negocio_id, id),
  foreign key (negocio_id, creado_por) references public.personas (negocio_id, id)
);

create table public.ajuste_lineas (
  id                   uuid not null default gen_random_uuid(),
  negocio_id           uuid not null,
  ajuste_id            uuid not null,
  tipo                 text not null check (tipo in ('base', 'producto')),
  producto_id          uuid,
  registrado           bigint not null,
  real                 bigint not null,
  diferencia_unidades  integer,
  diferencia_pesos     bigint not null,
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, ajuste_id) references public.ajustes (negocio_id, id),
  foreign key (negocio_id, producto_id) references public.productos (negocio_id, id),
  check ((tipo = 'producto') = (producto_id is not null))
);

-- ── Compras (facturas de proveedor) ───────────────────────────────────────
create table public.facturas_proveedor (
  id                 uuid not null,
  negocio_id         uuid not null,
  sede_id            uuid not null,
  turno_id           uuid,                         -- nulo si la registra el dueño
  proveedor_id       uuid not null,
  numero             text,
  fecha              date not null,
  total              bigint not null check (total > 0),
  vence_el           date not null,
  fe_recibida        boolean not null default false,
  fe_fecha           date,
  fe_numero          text,
  envases_devueltos  integer not null default 0 check (envases_devueltos >= 0),
  fotos              text[] not null default '{}',
  creado_por         uuid not null,
  creado_en          timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, sede_id) references public.sedes (negocio_id, id),
  foreign key (negocio_id, turno_id) references public.turnos (negocio_id, id),
  foreign key (negocio_id, proveedor_id) references public.proveedores (negocio_id, id),
  foreign key (negocio_id, creado_por) references public.personas (negocio_id, id),
  check (vence_el >= fecha)
);
create index facturas_negocio_proveedor on public.facturas_proveedor (negocio_id, proveedor_id, fecha desc);

create table public.compra_lineas (
  id               uuid not null default gen_random_uuid(),
  negocio_id       uuid not null,
  factura_id       uuid not null,
  producto_id      uuid not null,
  unidades         integer not null check (unidades > 0),
  presentacion_id  uuid,
  costo_linea      bigint not null check (costo_linea >= 0),
  costo_unitario   numeric generated always as (costo_linea::numeric / unidades) stored,
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, factura_id) references public.facturas_proveedor (negocio_id, id),
  foreign key (negocio_id, producto_id) references public.productos (negocio_id, id),
  foreign key (negocio_id, presentacion_id) references public.presentaciones (negocio_id, id)
);

-- ── Movimientos de plata ──────────────────────────────────────────────────
create table public.movimientos (
  id                   uuid not null,
  negocio_id           uuid not null,
  turno_id             uuid,                       -- nulo en pagos del dueño fuera de turno
  sede_id              uuid not null,
  tipo                 text not null check (tipo in ('gasto', 'pago_proveedor', 'pago_turno', 'vale', 'incentivo', 'fiado', 'entrada_base')),
  categoria_salida_id  uuid,
  valor                bigint not null check (valor > 0),
  persona_id           uuid,                       -- beneficiario (pago de turno, vale, incentivo)
  cliente_id           uuid,                       -- fiado
  factura_id           uuid,                       -- pago a proveedor
  concepto             text,
  sale_de_base         boolean not null default false,
  va_a_base            boolean not null default false,
  fotos                text[] not null default '{}',
  lat                  numeric(9, 6),
  lon                  numeric(9, 6),
  precision_m          numeric(8, 1),
  hora_celular         timestamptz,                -- solo como dato; manda now() del servidor
  creado_por           uuid not null,
  creado_en            timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, turno_id) references public.turnos (negocio_id, id),
  foreign key (negocio_id, sede_id) references public.sedes (negocio_id, id),
  foreign key (negocio_id, categoria_salida_id) references public.categorias_salida (negocio_id, id),
  foreign key (negocio_id, persona_id) references public.personas (negocio_id, id),
  foreign key (negocio_id, cliente_id) references public.clientes (negocio_id, id),
  foreign key (negocio_id, factura_id) references public.facturas_proveedor (negocio_id, id),
  foreign key (negocio_id, creado_por) references public.personas (negocio_id, id),
  check (tipo <> 'fiado' or cliente_id is not null),
  check (tipo not in ('pago_turno', 'vale', 'incentivo') or persona_id is not null),
  check (not (sale_de_base and va_a_base))
);
create index movimientos_negocio_turno on public.movimientos (negocio_id, turno_id);

-- Pago mixto: Σ partes = valor (lo valida la función que escribe)
create table public.movimiento_pagos (
  id             uuid not null default gen_random_uuid(),
  negocio_id     uuid not null,
  movimiento_id  uuid not null,
  bolsillo_id    uuid not null,
  valor          bigint not null check (valor > 0),
  primary key (id),
  unique (negocio_id, id),
  unique (negocio_id, movimiento_id, bolsillo_id),
  foreign key (negocio_id, movimiento_id) references public.movimientos (negocio_id, id),
  foreign key (negocio_id, bolsillo_id) references public.bolsillos (negocio_id, id)
);

create table public.pagos_factura (
  id             uuid not null default gen_random_uuid(),
  negocio_id     uuid not null,
  factura_id     uuid not null,
  movimiento_id  uuid not null,
  valor          bigint not null check (valor > 0),
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, factura_id) references public.facturas_proveedor (negocio_id, id),
  foreign key (negocio_id, movimiento_id) references public.movimientos (negocio_id, id)
);

-- ── Fiados ────────────────────────────────────────────────────────────────
create table public.fiado_lineas (
  id               uuid not null default gen_random_uuid(),
  negocio_id       uuid not null,
  movimiento_id    uuid not null,
  producto_id      uuid,
  concepto         text,                           -- línea "Otro"
  cantidad         numeric(10, 2) not null check (cantidad > 0),
  precio_unitario  bigint not null check (precio_unitario > 0),
  valor            bigint not null check (valor > 0),
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, movimiento_id) references public.movimientos (negocio_id, id),
  foreign key (negocio_id, producto_id) references public.productos (negocio_id, id),
  check (producto_id is not null or length(trim(concepto)) > 0)
);

create table public.abonos_fiado (
  id           uuid not null,
  negocio_id   uuid not null,
  cliente_id   uuid not null,
  valor        bigint not null check (valor > 0),
  bolsillo_id  uuid not null,
  fotos        text[] not null default '{}',
  creado_por   uuid not null,
  creado_en    timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, cliente_id) references public.clientes (negocio_id, id),
  foreign key (negocio_id, bolsillo_id) references public.bolsillos (negocio_id, id),
  foreign key (negocio_id, creado_por) references public.personas (negocio_id, id)
);

-- ── Envases ───────────────────────────────────────────────────────────────
create table public.envase_movimientos (
  id              uuid not null,
  negocio_id      uuid not null,
  tipo_envase_id  uuid not null,
  sede_id         uuid not null,
  tipo            text not null check (tipo in ('inicial', 'devuelto', 'comprado', 'roto', 'conteo')),
  cantidad        integer not null check (cantidad >= 0),
  factura_id      uuid,
  creado_por      uuid not null,
  creado_en       timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, tipo_envase_id) references public.tipos_envase (negocio_id, id),
  foreign key (negocio_id, sede_id) references public.sedes (negocio_id, id),
  foreign key (negocio_id, factura_id) references public.facturas_proveedor (negocio_id, id),
  foreign key (negocio_id, creado_por) references public.personas (negocio_id, id)
);

-- ── Cierre ────────────────────────────────────────────────────────────────
create table public.cierres (
  id                uuid not null,
  negocio_id        uuid not null,
  turno_id          uuid not null,
  cerrado_por       uuid not null,
  por_otra_persona  boolean not null default false,
  base_dejada       bigint not null check (base_dejada >= 0),
  motivo_base       text,
  base_esperada     bigint not null,
  venta_inventario  bigint not null,
  total_salidas     bigint not null check (total_salidas >= 0),
  total_fiados      bigint not null check (total_fiados >= 0),
  diferencia        bigint not null,
  semaforo          text not null check (semaforo in ('verde', 'amarillo', 'rojo')),
  evidencias        text[] not null default '{}',
  creado_en         timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  unique (turno_id),
  foreign key (negocio_id, turno_id) references public.turnos (negocio_id, id),
  foreign key (negocio_id, cerrado_por) references public.personas (negocio_id, id)
);

create table public.cierre_dinero (
  id           uuid not null default gen_random_uuid(),
  negocio_id   uuid not null,
  cierre_id    uuid not null,
  bolsillo_id  uuid not null,
  valor        bigint not null check (valor >= 0),
  primary key (id),
  unique (negocio_id, id),
  unique (negocio_id, cierre_id, bolsillo_id),
  foreign key (negocio_id, cierre_id) references public.cierres (negocio_id, id),
  foreign key (negocio_id, bolsillo_id) references public.bolsillos (negocio_id, id)
);

create table public.cierre_lineas (
  id           uuid not null default gen_random_uuid(),
  negocio_id   uuid not null,
  cierre_id    uuid not null,
  producto_id  uuid not null,
  sugerido     integer not null,
  contado      integer not null check (contado >= 0),
  venta        integer not null,
  precio       bigint not null check (precio > 0),
  valor        bigint not null,
  editado      boolean not null default false,
  primary key (id),
  unique (negocio_id, id),
  unique (negocio_id, cierre_id, producto_id),
  foreign key (negocio_id, cierre_id) references public.cierres (negocio_id, id),
  foreign key (negocio_id, producto_id) references public.productos (negocio_id, id)
);

-- ── Deudas, decisiones, alertas, correcciones ─────────────────────────────
create table public.deudas (
  id                uuid not null default gen_random_uuid(),
  negocio_id        uuid not null,
  persona_id        uuid not null,
  origen            text not null check (origen in ('vale_aprobado', 'vale_rechazado', 'fiado_rechazado', 'ajuste', 'cierre')),
  referencia_tabla  text not null,
  referencia_id     uuid not null,
  valor             bigint not null check (valor <> 0),
  creado_en         timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, persona_id) references public.personas (negocio_id, id)
);

create table public.decisiones_diferencia (
  id          uuid not null,
  negocio_id  uuid not null,
  cierre_id   uuid,
  ajuste_id   uuid,
  decision    text not null check (decision in ('cargar_nomina', 'asumir')),
  motivo      text,
  hecha_por   uuid not null,
  creado_en   timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, cierre_id) references public.cierres (negocio_id, id),
  foreign key (negocio_id, ajuste_id) references public.ajustes (negocio_id, id),
  foreign key (negocio_id, hecha_por) references public.personas (negocio_id, id),
  check ((cierre_id is null) <> (ajuste_id is null))
);

-- Única tabla de operación con un campo que cambia: "vista"
create table public.alertas (
  id                uuid not null default gen_random_uuid(),
  negocio_id        uuid not null references public.negocios (id),
  sede_id           uuid,
  tipo              text not null,
  referencia_tabla  text,
  referencia_id     uuid,
  datos             jsonb not null default '{}',
  vista             boolean not null default false,
  creado_en         timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, sede_id) references public.sedes (negocio_id, id)
);
create index alertas_pendientes on public.alertas (negocio_id, creado_en desc) where not vista;

create table public.solicitudes_correccion (
  id                uuid not null,
  negocio_id        uuid not null,
  referencia_tabla  text not null,
  referencia_id     uuid not null,
  motivo            text not null check (length(trim(motivo)) > 0),
  solicitada_por    uuid not null,
  creado_en         timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, solicitada_por) references public.personas (negocio_id, id)
);

create table public.correcciones (
  id                uuid not null,
  negocio_id        uuid not null,
  referencia_tabla  text not null,
  referencia_id     uuid not null,
  accion            text not null check (accion in ('anular', 'corregir', 'aprobar', 'rechazar', 'fe_recibida')),
  valores_nuevos    jsonb,
  motivo            text,
  hecha_por         uuid not null,
  creado_en         timestamptz not null default now(),
  primary key (id),
  unique (negocio_id, id),
  foreign key (negocio_id, hecha_por) references public.personas (negocio_id, id)
);
create index correcciones_referencia on public.correcciones (negocio_id, referencia_tabla, referencia_id, creado_en);

-- ── Registro ──────────────────────────────────────────────────────────────
create table public.auditoria (
  id          bigint generated always as identity primary key,
  negocio_id  uuid,
  tabla       text not null,
  registro    text,
  accion      text not null check (accion in ('INSERT', 'UPDATE', 'DELETE')),
  persona_id  uuid,
  auth_uid    uuid,
  rol         text not null default current_user,
  datos       jsonb,
  creado_en   timestamptz not null default now()
);
create index auditoria_negocio_fecha on public.auditoria (negocio_id, creado_en desc);

create table public.ingresos_app (
  id              bigint generated always as identity primary key,
  negocio_id      uuid,
  persona_id      uuid,
  dispositivo_id  uuid,
  resultado       text not null,
  creado_en       timestamptz not null default now()
);
create index ingresos_negocio_fecha on public.ingresos_app (negocio_id, creado_en desc);
