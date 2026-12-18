-- Datos DEMO para cygnus-pruebas (T018). Nada aquí es dato real de MONBO (A4).
-- Se puede correr varias veces: si el negocio "demo" ya existe, no hace nada.
do $$
declare
  neg uuid; centro uuid; norte uuid; g uuid; cat uuid; prod uuid; sede uuid;
  r record;
begin
  if exists (select 1 from public.negocios where codigo = 'demo') then
    raise notice 'El negocio demo ya existe; no se cambia nada.';
    return;
  end if;

  insert into public.negocios (nombre, codigo) values ('Bar Demo', 'demo') returning id into neg;
  insert into public.sedes (negocio_id, nombre) values (neg, 'Sede Centro') returning id into centro;
  insert into public.sedes (negocio_id, nombre) values (neg, 'Sede Norte') returning id into norte;

  -- Parámetros del negocio (nada quemado en el código)
  insert into public.parametros (negocio_id, clave, valor) values
    (neg, 'umbral_semaforo', '10000'), (neg, 'valor_turno_defecto', '60000'),
    (neg, 'minutos_inactividad', '30'), (neg, 'dias_mas_vendidos', '30'),
    (neg, 'hora_corte_dia', '"06:00"'), (neg, 'zona_horaria', '"America/Bogota"'),
    (neg, 'moneda', '"COP"'), (neg, 'aprobar_vales', 'true'), (neg, 'aprobar_fiados', 'true'),
    (neg, 'periodo_nomina', '"quincenal"'), (neg, 'aviso_cambio_costo_pct', '10'),
    (neg, 'cupo_fiado_defecto', '100000'), (neg, 'plazo_fiado_dias', '15'),
    (neg, 'aviso_vencimiento_dias', '2');

  -- Bolsillos por sede (FR-009a) y uno del negocio (del dueño)
  foreach sede in array array[centro, norte] loop
    insert into public.bolsillos (negocio_id, sede_id, nombre, orden)
    select neg, sede, b, o from unnest(array['Efectivo', 'Nequi', 'Daviplata', 'QR', 'Bold']) with ordinality as x(b, o);
  end loop;
  insert into public.bolsillos (negocio_id, sede_id, nombre, orden) values (neg, null, 'Nequi del dueño', 1);

  -- Personas (sin usuario todavía: el ingreso llega en el Bloque C)
  insert into public.personas (negocio_id, sede_id, nombre, perfil) values
    (neg, null, 'Dueño Demo', 'dueno'),
    (neg, centro, 'Administradora Demo', 'administradora'),
    (neg, centro, 'Mesero Demo', 'empleado');

  -- Catálogo de productos con precios demo por sede (D1: cada sede su lista)
  for r in select * from (values
      ('Cervezas', 1, 'Poker', 4000, 30), ('Cervezas', 1, 'Águila', 4000, 30),
      ('Cervezas', 1, 'Club Colombia', 5000, 24), ('Cervezas', 1, 'Corona', 7000, 24),
      ('Licores', 2, 'Aguardiente Amarillo botella', 80000, null), ('Licores', 2, 'Aguardiente Amarillo media', 45000, null),
      ('Licores', 2, 'Ron Medellín botella', 85000, null), ('Licores', 2, 'Ron Medellín media', 48000, null),
      ('Cócteles y granizados', 3, 'Granizado de maracuyá', 15000, null), ('Cócteles y granizados', 3, 'Michelada', 3000, null),
      ('Sin alcohol', 4, 'Gaseosa', 4000, 24), ('Sin alcohol', 4, 'Agua', 3000, 24), ('Sin alcohol', 4, 'Hidratante', 5000, 12),
      ('Cigarrillos y snacks', 5, 'Cigarrillo suelto', 1000, null), ('Cigarrillos y snacks', 5, 'Papas', 3000, 12)
    ) as x(categoria, orden_cat, nombre, precio, paquete)
  loop
    select id into cat from public.categorias_producto where negocio_id = neg and nombre = r.categoria;
    if cat is null then
      insert into public.categorias_producto (negocio_id, nombre, orden) values (neg, r.categoria, r.orden_cat) returning id into cat;
    end if;
    insert into public.productos (negocio_id, categoria_id, nombre) values (neg, cat, r.nombre) returning id into prod;
    insert into public.precios_sede (negocio_id, producto_id, sede_id, precio) values
      (neg, prod, centro, r.precio), (neg, prod, norte, r.precio + 500);
    if r.paquete is not null then
      insert into public.presentaciones (negocio_id, producto_id, nombre, unidades)
      values (neg, prod, case when r.paquete = 30 then 'Canasta' else 'Paca' end, r.paquete);
    end if;
  end loop;

  -- Categorías de salida (spec 002 FR-014); las de lógica se reconocen por rol_sistema
  for r in select * from (values
      ('Mercancía e insumos', 1, 'Compra de mercancía', 'compra', false),
      ('Mercancía e insumos', 1, 'Pago a proveedor', 'pago_proveedor', false),
      ('Mercancía e insumos', 1, 'Hielo', null, false),
      ('Mercancía e insumos', 1, 'Insumos de bar', null, false),
      ('Mercancía e insumos', 1, 'Alimentos y pasabocas', null, false),
      ('Personal', 2, 'Pago de turno', 'pago_turno', false),
      ('Personal', 2, 'Vales', 'vale', false),
      ('Personal', 2, 'Incentivos y bonificaciones', 'incentivo', false),
      ('Personal', 2, 'Alimentación del personal', null, false),
      ('Operación del local', 3, 'Productos de aseo', null, false),
      ('Operación del local', 3, 'Servicio de aseo externo', null, false),
      ('Operación del local', 3, 'Gas', null, false),
      ('Operación del local', 3, 'Música y entretenimiento', null, false),
      ('Operación del local', 3, 'Decoración y eventos', null, false),
      ('Servicios y arriendo', 4, 'Agua', null, false),
      ('Servicios y arriendo', 4, 'Luz', null, false),
      ('Servicios y arriendo', 4, 'Internet y celular', null, false),
      ('Servicios y arriendo', 4, 'Arriendo y administración', null, false),
      ('Mantenimiento', 5, 'Reparaciones de equipos', null, false),
      ('Mantenimiento', 5, 'Ferretería y repuestos', null, false),
      ('Administración', 6, 'Papelería e impresiones', null, false),
      ('Administración', 6, 'Comisiones bancarias y datáfono', null, false),
      ('Administración', 6, 'Impuestos, permisos y derechos de autor', null, false),
      ('Administración', 6, 'Seguridad y vigilancia', null, false),
      ('Dueño', 7, 'Retiro o consumo del dueño', 'retiro_dueno', false),
      ('Otros', 8, 'Otros', null, true)
    ) as x(grupo, orden_grupo, nombre, rol, exige)
  loop
    select id into g from public.grupos_salida where negocio_id = neg and nombre = r.grupo;
    if g is null then
      insert into public.grupos_salida (negocio_id, nombre, orden) values (neg, r.grupo, r.orden_grupo) returning id into g;
    end if;
    insert into public.categorias_salida (negocio_id, grupo_id, nombre, rol_sistema, exige_concepto)
    values (neg, g, r.nombre, r.rol, r.exige);
  end loop;

  insert into public.motivos_frecuentes (negocio_id, uso, texto, orden) values
    (neg, 'ajuste', 'Se rompió', 1), (neg, 'ajuste', 'Conteo mal hecho en el turno anterior', 2),
    (neg, 'ajuste', 'Consumo no registrado', 3), (neg, 'base', 'El dueño se llevó plata de la base', 1);

  insert into public.proveedores (negocio_id, nombre, dias_credito) values
    (neg, 'Distribuidora Demo de Cervezas', 8), (neg, 'Licorera Demo', 0), (neg, 'Hielo Demo', 0);
  insert into public.clientes (negocio_id, nombre, revisado_por_dueno) values (neg, 'Cliente Demo', true);
  insert into public.tipos_envase (negocio_id, nombre, proveedor_id)
    select neg, 'Botella retornable 330 ml', id from public.proveedores where negocio_id = neg and nombre like 'Distribuidora%';
  insert into public.producto_envase (negocio_id, producto_id, tipo_envase_id)
    select neg, p.id, e.id from public.productos p, public.tipos_envase e
    where p.negocio_id = neg and e.negocio_id = neg and p.nombre in ('Poker', 'Águila', 'Club Colombia');
end $$;
