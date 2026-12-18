// Traduce los códigos del servidor a frases claras. Nunca muestra montos esperados (C1).
const MENSAJES: Record<string, string> = {
  CLAVE_ERRADA: 'Usuario o contraseña incorrectos.',
  SIN_ACCESO: 'Tu usuario no está activo. Habla con el dueño.',
  SOLO_DUENO: 'Esto solo lo puede hacer el dueño.',
  SIN_PERMISO: 'No tienes permiso para esto.',
  CLAVE_CORTA: 'La contraseña debe tener al menos 10 caracteres.',
  PIN_INVALIDO: 'El PIN son 4 números.',
  USUARIO_INVALIDO: 'El usuario va en minúsculas, sin espacios (3 a 30 letras o números).',
  USUARIO_EXISTE: 'Ese usuario ya existe.',
  SEDE_INVALIDA: 'Sede no válida.',
  TURNO_ABIERTO: 'Ya hay un turno abierto en esta sede.',
  TURNO_NO_EXISTE: 'No se encontró el turno.',
  TURNO_CERRADO: 'Este turno ya se cerró.',
  NO_ES_TU_TURNO: 'Este turno es de otra persona.',
  TURNO_CAMBIO: 'Se registró algo mientras contabas. Revisa y vuelve a enviar.',
  BASE_INVALIDA: 'Escribe la base.',
  FALTA_MOTIVO: 'Escribe el motivo.',
  FALTA_MOTIVO_BASE: 'Escribe por qué dejas una base distinta.',
  FALTA_FOTO: 'Falta la foto.',
  FOTO_INVALIDA: 'La foto no es válida. Tómala otra vez.',
  FALTA_CATEGORIA: 'Elige la categoría.',
  FALTA_CONCEPTO: 'Escribe el concepto.',
  FALTA_PERSONA: 'Elige la persona.',
  FALTA_FIRMA: 'Falta la firma de quien recibe la plata.',
  NOMBRE_REPETIDO: 'Ya existe uno con ese nombre.',
  FALTA_NOMBRE: 'Escribe el nombre.',
  FALTA_ORIGEN: 'Elige de dónde viene la plata.',
  LINEA_SIN_DIFERENCIA: 'Ese producto sí cuadra: quítalo de la lista.',
  PRODUCTO_REPETIDO: 'Ese producto ya está en la lista.',
  CANTIDAD_INVALIDA: 'Revisa la cantidad.',
  DATO_INVALIDO: 'Revisa los datos.',
  PERFIL_INVALIDO: 'Elige un perfil válido.',
  NO_EXISTE: 'Ese registro ya no existe.',
  SOLO_ANULAR: 'Este registro no se corrige: anúlalo y que lo registren de nuevo.',
  REPARTIR_PAGOS: 'Salió de varios bolsillos: di cuánto va a cada uno.',
  NO_ES_FALTANTE: 'Ese cierre no tiene faltante.',
  NO_ES_SOBRANTE: 'Ese cierre no tiene sobrante.',
  CELULAR_INVALIDO: 'Revisa el número de celular.',
  FALTA_PROVEEDOR: 'Elige el proveedor.',
  FALTA_CLIENTE: 'Elige el cliente.',
  CLIENTE_CON_DEUDA_VENCIDA: 'Este cliente tiene un fiado vencido. Debe abonar antes de fiarle más.',
  VALOR_INVALIDO: 'Escribe el valor.',
  PAGOS_NO_SUMAN: 'Lo pagado por bolsillo debe sumar el valor total.',
  PAGO_MAYOR_QUE_TOTAL: 'Lo pagado no puede ser mayor que el total de la factura.',
  LINEAS_NO_SUMAN: 'Los costos de los productos deben sumar el total de la factura.',
  BOLSILLO_INVALIDO: 'Bolsillo no válido.',
  SIN_LINEAS: 'Agrega al menos un producto.',
  LINEA_INVALIDA: 'Revisa las cantidades y costos.',
  LINEA_OTRO_INVALIDA: 'En "Otro" escribe qué es y su precio.',
  PRODUCTO_INVALIDO: 'Ese producto no está en esta sede.',
  CATEGORIA_CON_FORMULARIO_PROPIO: 'Esa categoría tiene su propio botón.',
  YA_DECIDIDO: 'Esto ya se había decidido.',
  PERSONA_INVALIDA: 'Persona no válida.',
  ACCION_INVALIDA: 'Acción no válida.',
  TABLA_INVALIDA: 'Acción no válida.',
};

export function mensajeError(e: unknown): string {
  const texto = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  const codigo = Object.keys(MENSAJES).find((k) => texto.includes(k));
  if (codigo) {
    if (codigo === 'TURNO_ABIERTO' && typeof e === 'object' && e && 'hint' in e && (e as { hint?: string }).hint) {
      return `Ya hay un turno abierto en esta sede (de ${(e as { hint: string }).hint}).`;
    }
    return MENSAJES[codigo]!;
  }
  if (esErrorDeRed(e)) return 'Sin señal. Intenta otra vez.';
  // Mensajes escritos para la persona en las pantallas (ej. "Escribe el nombre."): se muestran tal cual.
  if (e instanceof Error && /^[¿¡A-ZÁÉÍÓÚÑ]/.test(texto) && /[.?!]$/.test(texto) && !/[a-z]+_[a-z]+|\(|\{/i.test(texto)) return texto;
  return 'Algo salió mal. Intenta otra vez.';
}

export function esErrorDeRed(e: unknown): boolean {
  const texto = e instanceof Error ? `${e.name} ${e.message}` : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : '';
  return /Failed to fetch|NetworkError|Load failed|network|fetch failed|TypeError: fetch/i.test(texto);
}
