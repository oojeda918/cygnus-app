// T017 · Conexión con Supabase (una sola instancia).
// La sesión todavía no se guarda: en el Bloque C se agrega el almacenamiento propio que guarda solo el
// token de renovación cifrado con k_disp (data-model "Auth M1").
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
