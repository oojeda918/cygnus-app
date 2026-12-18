#!/usr/bin/env bash
# Aplica las migraciones pendientes de supabase/migrations a un proyecto.
# Uso: scripts/migrar.sh pruebas|monbo
# La contraseña se lee de ~/.config/cygnus/credenciales-supabase.txt (fuera del repositorio).
set -euo pipefail
entorno="${1:-}"
case "$entorno" in
  pruebas) ref=ibhmxabugjilwsykcoqm ;;
  monbo)
    ref=zroctcwynyfltkwvxvcn
    read -r -p "Vas a cambiar la base REAL de MONBO. Escribe MONBO para seguir: " ok
    [ "$ok" = "MONBO" ] || { echo "Cancelado"; exit 1; } ;;
  *) echo "Uso: $0 pruebas|monbo"; exit 1 ;;
esac
raiz="$(cd "$(dirname "$0")/.." && pwd)"
cred="$HOME/.config/cygnus/credenciales-supabase.txt"
PGPASSWORD="$(grep "cygnus-$entorno · contraseña" "$cred" | sed 's/.*: //')"
export PGPASSWORD PGCONNECT_TIMEOUT=15
conexion="host=aws-2-us-east-1.pooler.supabase.com port=5432 dbname=postgres user=postgres.$ref sslmode=verify-full sslrootcert=$raiz/supabase/supabase-ca-2021.crt"
psql() { command psql "$conexion" -v ON_ERROR_STOP=1 -q "$@"; }

psql -c "create schema if not exists privado;
         create table if not exists privado.migraciones (archivo text primary key, aplicada_en timestamptz not null default now());"
cd "$(dirname "$0")/../supabase/migrations"
for f in *.sql; do
  if [ -n "$(psql -tAc "select 1 from privado.migraciones where archivo = '$f'")" ]; then continue; fi
  echo "→ $f"
  psql --single-transaction -f "$f" -c "insert into privado.migraciones (archivo) values ('$f')"
done
echo "Migraciones al día en $entorno."
