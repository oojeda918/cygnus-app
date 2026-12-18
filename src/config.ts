// T004 · Direcciones y llaves PÚBLICAS de cada proyecto de Supabase.
// La llave publicable (sb_publishable_…) está hecha para ir en la página: la seguridad vive en las reglas
// de la base de datos (constitución V). La llave secreta NUNCA va aquí: solo en los secretos de Supabase y GitHub.

export type Entorno = 'pruebas' | 'monbo';

interface ConfigSupabase {
  url: string;
  llavePublicable: string;
}

const PROYECTOS: Record<Entorno, ConfigSupabase> = {
  pruebas: {
    url: 'https://ibhmxabugjilwsykcoqm.supabase.co',
    llavePublicable: import.meta.env.VITE_SUPABASE_PUBLICABLE_PRUEBAS || 'sb_publishable_PcEXn72RA9H5tZDFZoPUfw_HYhjH3SC',
  },
  monbo: {
    url: 'https://zroctcwynyfltkwvxvcn.supabase.co',
    llavePublicable: import.meta.env.VITE_SUPABASE_PUBLICABLE_MONBO || 'sb_publishable_K-VYKpvGteVGklb5pD5EfA_DphPIbn8',
  },
};

// Etapas (constitución X): primero se publica contra `pruebas`; `monbo` solo con la carga real aprobada (T065).
export const ENTORNO: Entorno = import.meta.env.VITE_ENTORNO === 'monbo' ? 'monbo' : 'pruebas';

export const supabaseConfig = (): ConfigSupabase => PROYECTOS[ENTORNO];

// Negocio por defecto de cada entorno (el correo interno es usuario@<codigo>.cygnus.invalid)
export const NEGOCIO_DEFECTO: Record<Entorno, string> = { pruebas: 'monbo', monbo: 'monbo' };

// Spec 007 · Bares que se ofrecen en la pantalla de entrar (cada uno es un negocio independiente).
export interface Bar { codigo: string; nombre: string }
export const BARES: Record<Entorno, Bar[]> = {
  pruebas: [{ codigo: 'monbo', nombre: 'MONBO Terreros' }, { codigo: 'estancia', nombre: 'MONBO Estancia' }],
  monbo: [{ codigo: 'monbo', nombre: 'MONBO Terreros' }, { codigo: 'estancia', nombre: 'MONBO Estancia' }],
};
export const nombreBar = (codigo: string): string => BARES[ENTORNO].find((b) => b.codigo === codigo)?.nombre ?? codigo;
