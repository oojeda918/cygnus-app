-- Spec 006 FR-016: la foto (opcional) del pago a proveedor la toma el dueño desde cualquier sede;
-- basta con que sea del negocio.
create or replace function public.pagar_factura(p_id uuid, p_factura uuid, p_valor bigint, p_bolsillo uuid, p_fotos text[] default '{}') returns void
language plpgsql security definer set search_path = '' as $$
declare
  yo public.personas := privado.exigir_dueno();
  f public.facturas_proveedor;
  m public.movimientos;
begin
  if exists (select 1 from public.movimientos where id = p_id) then return; end if;
  select * into f from public.facturas_proveedor where id = p_factura and negocio_id = yo.negocio_id;
  if not found then raise exception 'NO_EXISTE' using errcode = '22023'; end if;
  if p_valor is null or p_valor <= 0 or p_valor > f.total - privado.pagado_factura(f.id) then
    raise exception 'VALOR_INVALIDO' using errcode = '22023';
  end if;
  insert into public.movimientos (id, negocio_id, turno_id, sede_id, tipo, categoria_salida_id, valor, factura_id, fotos, creado_por)
  values (p_id, yo.negocio_id, null, f.sede_id, 'pago_proveedor',
          (select id from public.categorias_salida where negocio_id = yo.negocio_id and rol_sistema = 'pago_proveedor'),
          p_valor, f.id, privado.validar_fotos_negocio(p_fotos, yo.negocio_id), yo.id) returning * into m;
  perform privado.guardar_pagos(m, jsonb_build_array(jsonb_build_object('bolsillo', p_bolsillo, 'valor', p_valor)), true);
  insert into public.pagos_factura (negocio_id, factura_id, movimiento_id, valor) values (yo.negocio_id, f.id, m.id, p_valor);
end $$;
