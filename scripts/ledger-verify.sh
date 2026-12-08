#!/usr/bin/env bash
# Usage: ledger-verify.sh  - prove no one has tampered with the ledger tables (sealed bids).
# Takes a fresh digest (a hash over every ledger transaction so far), then re-computes all ledger hashes and
# compares. Any changed or deleted quotation row would make sp_verify_database_ledger fail.
set -euo pipefail
SQL_SERVER="${SQL_SERVER:-nbp2p-fog.database.windows.net}"
sqlcmd -S "$SQL_SERVER" -d p2p --authentication-method ActiveDirectoryDefault -b -Q "
SET NOCOUNT ON;
DECLARE @t TABLE (d NVARCHAR(MAX));
INSERT @t EXEC sys.sp_generate_database_ledger_digest;
DECLARE @d NVARCHAR(MAX) = (SELECT d FROM @t);
EXEC sys.sp_verify_database_ledger @d;"
echo "Ledger verification succeeded"
