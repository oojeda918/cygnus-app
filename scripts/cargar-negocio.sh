#!/usr/bin/env bash
# T058 · Carga inicial de un negocio desde un CSV privado (categoria,producto,precio,cantidad[,paquetes]).
# paquetes (opcional): unidades separadas por espacio, ej. "6 24" → botones +6 y +24 en compras.
# Los datos reales NUNCA van al repositorio: el CSV vive en ~/.config/cygnus/.
# Uso: scripts/cargar-negocio.sh pruebas|monbo CSV CODIGO "NOMBRE NEGOCIO" "SEDE" BASE "NOMBRE DUEÑO" "NOMBRE ADMIN" USUARIO_ADMIN ["NOMBRE SOCIO" USUARIO_SOCIO ["NOMBRE CUENTA DUEÑOS"]]
# Crea: negocio, sede, parámetros, bolsillos, categorías, productos y precios, existencias iniciales
# (ajuste del dueño) y los usuarios dueno + administradora con contraseñas temporales que se guardan en
# ~/.config/cygnus/usuarios-CODIGO-ENTORNO.txt (solo este computador). Si el negocio ya existe, no hace nada.
set -euo pipefail
[ $# -eq 9 ] || [ $# -eq 11 ] || [ $# -eq 12 ] || { sed -n 4p "$0"; exit 1; }
entorno=$1; csv=$2; codigo=$3; nombre=$4; sede=$5; base=$6; dueno=$7; admin=$8; usuario_admin=$9
socio=${10:-}; usuario_socio=${11:-}; cuenta=${12:-Cuenta del dueño}
case "$entorno" in
  pruebas) ref=ibhmxabugjilwsykcoqm ;;
  monbo)
    ref=zroctcwynyfltkwvxvcn
    read -r -p "Vas a cargar datos en la base REAL de MONBO. Escribe MONBO para seguir: " ok
    [ "$ok" = "MONBO" ] || { echo "Cancelado"; exit 1; } ;;
  *) echo "Entorno: pruebas|monbo"; exit 1 ;;
esac
raiz="$(cd "$(dirname "$0")/.." && pwd)"
cred="$HOME/.config/cygnus/credenciales-supabase.txt"
PGPASSWORD="$(grep "cygnus-$entorno · contraseña" "$cred" | sed 's/.*: //')"
export PGPASSWORD PGCONNECT_TIMEOUT=15
conexion="host=aws-2-us-east-1.pooler.supabase.com port=5432 dbname=postgres user=postgres.$ref sslmode=verify-full sslrootcert=$raiz/supabase/supabase-ca-2021.crt"
salida="$HOME/.config/cygnus/usuarios-$codigo-$entorno.txt"
clave() { python3 -c "import secrets,string;a=string.ascii_letters+string.digits;print(''.join(secrets.choice(a) for _ in range(14)))"; }
clave_dueno=$(clave); clave_admin=$(clave); clave_socio=$(clave)

sql=$(python3 - "$csv" "$codigo" "$nombre" "$sede" "$base" "$dueno" "$admin" "$usuario_admin" "$clave_dueno" "$clave_admin" "$socio" "$usuario_socio" "$clave_socio" "$cuenta" <<'PY'
import csv, sys
arch, codigo, nombre, sede, base, dueno, admin, uadmin, cdueno, cadmin, socio, usocio, csocio, cuenta = sys.argv[1:]
q = lambda s: "'" + str(s).replace("'", "''") + "'"
filas = list(csv.DictReader(open(arch, encoding='utf-8')))
assert filas and {'categoria', 'producto', 'precio', 'cantidad'} <= set(filas[0]), 'CSV: categoria,producto,precio,cantidad'
cats = list(dict.fromkeys(f['categoria'] for f in filas))
paq = lambda f: 'array[' + ','.join(str(int(x)) for x in (f.get('paquetes') or '').split()) + ']::int[]'
prods = ",\n      ".join(f"({q(f['categoria'])}, {cats.index(f['categoria'])+1}, {q(f['producto'].strip())}, {int(f['precio'])}, {int(f['cantidad'])}, {paq(f)})" for f in filas)
print(f"""
do $$
declare neg uuid; s uuid; g uuid; cat uuid; prod uuid; aj uuid := gen_random_uuid(); yo uuid; r record;
begin
  if exists (select 1 from public.negocios where codigo = {q(codigo)}) then raise exception 'YA_EXISTE: el negocio {codigo} ya está cargado'; end if;
  insert into public.negocios (nombre, codigo) values ({q(nombre)}, {q(codigo)}) returning id into neg;
  insert into public.sedes (negocio_id, nombre) values (neg, {q(sede)}) returning id into s;
  insert into public.parametros (negocio_id, clave, valor) values
    (neg, 'umbral_semaforo', '10000'), (neg, 'valor_turno_defecto', '60000'), (neg, 'minutos_inactividad', '30'),
    (neg, 'dias_mas_vendidos', '30'), (neg, 'hora_corte_dia', '"06:00"'), (neg, 'zona_horaria', '"America/Bogota"'),
    (neg, 'moneda', '"COP"'), (neg, 'aprobar_vales', 'true'), (neg, 'aprobar_fiados', 'true'),
    (neg, 'periodo_nomina', '"quincenal"'), (neg, 'aviso_cambio_costo_pct', '10'), (neg, 'cupo_fiado_defecto', '100000'),
    (neg, 'plazo_fiado_dias', '15'), (neg, 'aviso_vencimiento_dias', '2'), (neg, 'base_inicial', {q(int(base))});
  insert into public.bolsillos (negocio_id, sede_id, nombre, orden, es_efectivo)
    select neg, s, b, o, b = 'Efectivo' from unnest(array['Efectivo', 'Nequi', 'Daviplata', 'QR', 'Bold']) with ordinality as x(b, o);
  insert into public.bolsillos (negocio_id, sede_id, nombre, orden) values (neg, null, {q(cuenta)}, 1);
  insert into public.categorias_ingreso (negocio_id, nombre, orden, exige_concepto) values
    (neg, 'El dueño trajo sencillo', 1, false), (neg, 'Préstamo', 2, true), (neg, 'Devolución', 3, true), (neg, 'Otro', 4, true);
  insert into public.parametros (negocio_id, sede_id, clave, valor)
  select neg, null, x.clave, x.valor from public.parametros x   -- mismos textos de WhatsApp que MONBO (si ya existe)
  where x.negocio_id = (select id from public.negocios where codigo = 'monbo') and x.sede_id is null and x.clave like 'mensaje_%'
  on conflict do nothing;

  insert into public.personas (negocio_id, sede_id, nombre, perfil, usuario, auth_user_id, debe_cambiar_clave)
    values (neg, null, {q(dueno)}, 'dueno', 'dueno', privado.crear_cuenta_auth(privado.correo_interno('dueno', {q(codigo)}), {q(cdueno)}), true)
    returning id into yo;
  insert into public.personas (negocio_id, sede_id, nombre, perfil, usuario, auth_user_id, debe_cambiar_clave)
    values (neg, s, {q(admin)}, 'administradora', {q(uadmin)}, privado.crear_cuenta_auth(privado.correo_interno({q(uadmin)}, {q(codigo)}), {q(cadmin)}), true);
  {"" if not socio else f"insert into public.personas (negocio_id, sede_id, nombre, perfil, usuario, auth_user_id, debe_cambiar_clave) values (neg, null, {q(socio)}, 'dueno', {q(usocio)}, privado.crear_cuenta_auth(privado.correo_interno({q(usocio)}, {q(codigo)}), {q(csocio)}), true);"}

  insert into public.ajustes (id, negocio_id, sede_id, momento, motivo, creado_por)
    values (aj, neg, s, 'dueno', 'Inventario inicial (carga desde la planilla)', yo);
  for r in select * from (values
      {prods}
    ) as x(categoria, orden_cat, nombre, precio, cantidad, paquetes)
  loop
    select id into cat from public.categorias_producto where negocio_id = neg and nombre = r.categoria;
    if cat is null then
      insert into public.categorias_producto (negocio_id, nombre, orden) values (neg, r.categoria, r.orden_cat) returning id into cat;
    end if;
    insert into public.productos (negocio_id, categoria_id, nombre) values (neg, cat, r.nombre) returning id into prod;
    insert into public.precios_sede (negocio_id, producto_id, sede_id, precio) values (neg, prod, s, r.precio);
    insert into public.presentaciones (negocio_id, producto_id, nombre, unidades)
      select neg, prod, case when u = 30 then 'Canasta' when u = 6 then 'Six-pack' else 'Paquete x' || u end, u
      from unnest(r.paquetes) u where u > 1;
    if r.cantidad <> 0 then
      insert into public.ajuste_lineas (negocio_id, ajuste_id, tipo, producto_id, registrado, real, diferencia_unidades, diferencia_pesos)
      values (neg, aj, 'producto', prod, 0, r.cantidad, r.cantidad, r.cantidad * r.precio);
    end if;
  end loop;

  for r in select * from (values
      ('Mercancía e insumos', 1, 'Compra de mercancía', 'compra', false), ('Mercancía e insumos', 1, 'Pago a proveedor', 'pago_proveedor', false),
      ('Mercancía e insumos', 1, 'Hielo', null, false), ('Mercancía e insumos', 1, 'Insumos de bar', null, false),
      ('Mercancía e insumos', 1, 'Alimentos y pasabocas', null, false),
      ('Personal', 2, 'Pago de turno', 'pago_turno', false), ('Personal', 2, 'Vales', 'vale', false),
      ('Personal', 2, 'Incentivos y bonificaciones', 'incentivo', false), ('Personal', 2, 'Alimentación del personal', null, false),
      ('Operación del local', 3, 'Productos de aseo', null, false), ('Operación del local', 3, 'Servicio de aseo externo', null, false),
      ('Operación del local', 3, 'Gas', null, false), ('Operación del local', 3, 'Música y entretenimiento', null, false),
      ('Operación del local', 3, 'Decoración y eventos', null, false),
      ('Servicios y arriendo', 4, 'Agua', null, false), ('Servicios y arriendo', 4, 'Luz', null, false),
      ('Servicios y arriendo', 4, 'Internet y celular', null, false), ('Servicios y arriendo', 4, 'Arriendo y administración', null, false),
      ('Mantenimiento', 5, 'Reparaciones de equipos', null, false), ('Mantenimiento', 5, 'Ferretería y repuestos', null, false),
      ('Administración', 6, 'Papelería e impresiones', null, false), ('Administración', 6, 'Comisiones bancarias y datáfono', null, false),
      ('Administración', 6, 'Impuestos, permisos y derechos de autor', null, false), ('Administración', 6, 'Seguridad y vigilancia', null, false),
      ('Dueño', 7, 'Retiro o consumo del dueño', 'retiro_dueno', false), ('Otros', 8, 'Otros', null, true)
    ) as x(grupo, orden_grupo, nombre, rol, exige)
  loop
    select id into g from public.grupos_salida where negocio_id = neg and nombre = r.grupo;
    if g is null then insert into public.grupos_salida (negocio_id, nombre, orden) values (neg, r.grupo, r.orden_grupo) returning id into g; end if;
    insert into public.categorias_salida (negocio_id, grupo_id, nombre, rol_sistema, exige_concepto) values (neg, g, r.nombre, r.rol, r.exige);
  end loop;
  insert into public.motivos_frecuentes (negocio_id, uso, texto, orden) values
    (neg, 'ajuste', 'Se rompió', 1), (neg, 'ajuste', 'Conteo mal hecho en el turno anterior', 2),
    (neg, 'ajuste', 'Consumo no registrado', 3), (neg, 'base', 'El dueño se llevó plata de la base', 1);
  raise notice 'Cargado: % productos', (select count(*) from public.productos where negocio_id = neg);
end $$;""")
PY
)
printf '%s\n' "$sql" | command psql "$conexion" -v ON_ERROR_STOP=1 -q --single-transaction
umask 077
printf '# %s · negocio "%s" en cygnus-%s. Solo en este computador. Al entrar pide cambiar la contraseña.\ndueno · %s\n%s · %s\n' \
  "$nombre" "$codigo" "$entorno" "$clave_dueno" "$usuario_admin" "$clave_admin" > "$salida"
if [ -n "$socio" ]; then printf '%s · %s\n' "$usuario_socio" "$clave_socio" >> "$salida"; fi
echo "Listo. Usuarios y contraseñas temporales en $salida"
