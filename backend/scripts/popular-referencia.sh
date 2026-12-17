#!/usr/bin/env bash
# ⚠️ LEGADO LOCAL — requer banco ORIGEM. NÃO usar na VPS.
#    Use: npm run popular:referencia
#
# Popula o banco COMPARTILHADO (plataforma_referencia) com os dados de referência
# (CNAE, agenda CORAT, leis, notícias) copiados de um banco de origem.
#
# Uso:  DB_PASS=... ORIGEM=<banco-origem> ./scripts/popular-referencia.sh
# Idempotente-ish: use --recriar-tabelas para dropar antes (cuidado).
set -euo pipefail
ORIGEM="${ORIGEM:-}"
if [[ -z "$ORIGEM" ]]; then
  echo "Informe ORIGEM (banco de origem). Não há banco padrão."
  exit 1
fi
DESTINO="${DB_REFERENCIA:-plataforma_referencia}"
HOST="${DB_HOST:-localhost}"; USER="${DB_USER:-postgres}"
export PGPASSWORD="${DB_PASS:-${DB_PASSWORD:-}}"

TABELAS=(cnae_secoes cnae_divisoes cnae_grupos cnae_classes cnae_subclasses
         cnae_simples_nacional agenda_mensal ato_declaratorio leis_imobiliarias
         noticias noticias_digest_log)

ARGS=(); for t in "${TABELAS[@]}"; do ARGS+=(-t "$t"); done

echo "Copiando ${#TABELAS[@]} tabelas de referência: $ORIGEM -> $DESTINO"
pg_dump -U "$USER" -h "$HOST" -d "$ORIGEM" "${ARGS[@]}" --no-owner --no-privileges \
  | psql -U "$USER" -h "$HOST" -d "$DESTINO" -q
echo "OK. Conferindo:"
for t in cnae_subclasses agenda_mensal noticias; do
  n=$(psql -U "$USER" -h "$HOST" -d "$DESTINO" -tAc "SELECT count(*) FROM $t;")
  echo "  $t = $n"
done
