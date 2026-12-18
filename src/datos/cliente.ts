// T017 · Conexión con Supabase. La sesión NO se guarda en el navegador: solo vive en memoria.
// El token de renovación se guarda cifrado con la llave del celular (src/app/sesion.ts, data-model "Auth M1").
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseConfig } from '../config';

let cliente: SupabaseClient | null = null;

export function conexion(): SupabaseClient {
  if (!cliente) {
    const { url, llavePublicable } = supabaseConfig();
    cliente = createClient(url, llavePublicable, {
      auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false },
    });
  }
  return cliente;
}

/** Olvida la sesión de este celular SIN cerrarla en el servidor (el token cifrado sigue sirviendo con el PIN). */
export function soltarConexion(): void {
  if (cliente) {
    void cliente.auth.stopAutoRefresh();
    cliente = null;
  }
}
