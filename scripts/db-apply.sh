#!/usr/bin/env bash
# Usage: db-apply.sh <file.sql>...  - run each script against the p2p database with your az login (no passwords).
set -euo pipefail
SQL_SERVER="${SQL_SERVER:-nbp2p-fog.database.windows.net}"
for f in "$@"; do
  echo "==> $f"
  sqlcmd -S "$SQL_SERVER" -d p2p --authentication-method ActiveDirectoryDefault -b -i "$f"
done
