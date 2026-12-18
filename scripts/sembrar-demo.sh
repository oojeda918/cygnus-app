#!/usr/bin/env bash
# Carga los datos DEMO en cygnus-pruebas. Nunca en cygnus-monbo.
set -euo pipefail
raiz="$(cd "$(dirname "$0")/.." && pwd)"
PGPASSWORD="$(grep "cygnus-pruebas · contraseña" "$HOME/.config/cygnus/credenciales-supabase.txt" | sed 's/.*: //')"
export PGPASSWORD PGCONNECT_TIMEOUT=15
psql "host=aws-2-us-east-1.pooler.supabase.com port=5432 dbname=postgres user=postgres.ibhmxabugjilwsykcoqm sslmode=verify-full sslrootcert=$raiz/supabase/supabase-ca-2021.crt" \
  -v ON_ERROR_STOP=1 -q --single-transaction -f "$raiz/supabase/seed/demo.sql"
echo "Datos demo listos en cygnus-pruebas."
