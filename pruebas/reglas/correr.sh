#!/usr/bin/env bash
# Corre las pruebas de reglas de acceso en un PostgreSQL vacío.
# En GitHub Actions usa el servicio "postgres"; en otro computador, define
# PGHOST/PGUSER/PGPASSWORD/PGDATABASE antes de ejecutarlo.
set -euo pipefail
cd "$(dirname "$0")/../.."
psql -v ON_ERROR_STOP=1 -q -c 'drop database if exists pruebas_reglas' -c 'create database pruebas_reglas'
export PGDATABASE=pruebas_reglas
psql -v ON_ERROR_STOP=1 -q -f pruebas/reglas/preparar.sql
psql -v ON_ERROR_STOP=1 -q -f supabase/sql/01_esquema_y_reglas.sql
psql -v ON_ERROR_STOP=1 -q -f supabase/sql/03_mi_capital.sql
psql -v ON_ERROR_STOP=1 -q -o /dev/null -f pruebas/reglas/pruebas.sql 2>&1 | sed -E 's/^psql:[^ ]+ (NOTICE|ERROR):  //'
