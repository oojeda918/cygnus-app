// Conexión a la base de PRUEBAS para las pruebas de seguridad.
// Orden: variable CYGNUS_DB_PRUEBAS (en CI, un secreto) o el archivo local de credenciales
// fuera del repositorio. Si no hay ninguna, las pruebas se saltan.
// Nunca apunta a cygnus-monbo.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const REF_PRUEBAS = 'ibhmxabugjilwsykcoqm';
const POOLER = 'aws-2-us-east-1.pooler.supabase.com';

export function urlPruebas(): string | null {
  const env = process.env.CYGNUS_DB_PRUEBAS;
  if (env) {
    if (!env.includes(REF_PRUEBAS)) throw new Error('CYGNUS_DB_PRUEBAS no apunta a cygnus-pruebas');
    return env;
  }
  const archivo = join(homedir(), '.config', 'cygnus', 'credenciales-supabase.txt');
  if (!existsSync(archivo)) return null;
  const linea = readFileSync(archivo, 'utf8')
    .split('\n')
    .find((l) => l.startsWith('cygnus-pruebas · contraseña'));
  const clave = linea?.split(': ')[1]?.trim();
  if (!clave) return null;
  return `postgresql://postgres.${REF_PRUEBAS}:${encodeURIComponent(clave)}@${POOLER}:5432/postgres?sslmode=require`;
}
