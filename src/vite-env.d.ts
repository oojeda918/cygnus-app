/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_ENTORNO?: 'pruebas' | 'monbo';
  readonly VITE_SUPABASE_PUBLICABLE_PRUEBAS?: string;
  readonly VITE_SUPABASE_PUBLICABLE_MONBO?: string;
}
interface ImportMeta { readonly env: ImportMetaEnv }
