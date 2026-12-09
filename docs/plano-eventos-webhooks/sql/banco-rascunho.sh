#!/usr/bin/env bash
# Sobe um Postgres descartável (porta 5499) com o stub do Supabase + baseline + todas as
# migrations do repo. Nada aqui toca em produção. Precisa de root e dos binários do Postgres 14+.
#
# Uso (da raiz do repo):
#   bash docs/plano-eventos-webhooks/sql/banco-rascunho.sh [arquivo.sql extra ...]
# Os arquivos extras são aplicados em ordem, cada um em transação única, depois das migrations.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
PGBIN="$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)"
DATA=/var/lib/postgresql/pgtest-totum
PORT=5499

su postgres -c "$PGBIN/pg_ctl -D $DATA -m immediate stop" >/dev/null 2>&1 || true
rm -rf "$DATA"; mkdir -p "$DATA"; chown postgres:postgres "$DATA"
su postgres -c "$PGBIN/initdb -D $DATA -A trust -U postgres" >/dev/null
su postgres -c "$PGBIN/pg_ctl -D $DATA -o '-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp' -l $DATA/log -w start" >/dev/null

PSQL="$PGBIN/psql -h 127.0.0.1 -p $PORT -U postgres -v ON_ERROR_STOP=1 -q"
$PSQL -f "$HERE/stub_supabase.sql" >/dev/null
for f in "$REPO"/supabase/migrations/*.sql; do
  $PSQL --single-transaction -f "$f" >/dev/null
  echo "migration ok: $(basename "$f")"
done
for f in "$@"; do
  $PSQL --single-transaction -f "$f" >/dev/null
  echo "extra ok: $f"
done
echo "BANCO-RASCUNHO-OK  (psql: $PGBIN/psql -h 127.0.0.1 -p $PORT -U postgres)"
