#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

psql_file() {
  docker compose exec -T db psql -v ON_ERROR_STOP=1 -U postgres -d tradeledger -f - < "$1"
}

copy_seed_media() {
  local dir="apps/api/.data/attachments"
  mkdir -p "$dir"
  for file in apps/web/public/receipts/*.png; do
    hash="$(sha256sum "$file" | cut -d' ' -f1)"
    cp "$file" "$dir/$hash"
  done
  echo "seeded $(ls -1 "$dir" | wc -l) attachment files in $dir"
}

case "${1:-}" in
  migrate)
    psql_file db/schema.sql
    psql_file db/roles.sql
    ;;
  seed)
    copy_seed_media
    psql_file db/seed.sql
    ;;
  test)
    psql_file db/tests/invariants.sql
    psql_file db/tests/rls.sql
    ;;
  shell)
    docker compose exec db psql -U postgres -d tradeledger
    ;;
  *)
    echo "usage: $0 migrate|seed|test|shell" >&2
    exit 1
    ;;
esac
