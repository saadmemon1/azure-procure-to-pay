#!/usr/bin/env bash
# Usage: db-rebuild.sh  - drop all app objects, then run every numbered script and every seed, in order.
set -euo pipefail
cd "$(dirname "$0")/../db"
shopt -s nullglob
"$(dirname "$0")/db-apply.sh" rebuild.sql [0-9][0-9][0-9]_*.sql seed/*.sql
