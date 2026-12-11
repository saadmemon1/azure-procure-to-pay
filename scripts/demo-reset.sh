#!/usr/bin/env bash
# Usage: scripts/demo-reset.sh  - wipe the live database back to the start of the demo (step 2).
# Leaves public access ON for this laptop, as the demo needs it. Not presenting now? Run scripts/dev-access.sh off after.
set -euo pipefail
cd "$(dirname "$0")/.."
SQL=(sqlcmd -S nbp2p-fog.database.windows.net -d p2p --authentication-method ActiveDirectoryDefault -b)

ROLE=$(az sql failover-group show -g rg-nbp2p -s nbp2p-sql-pri -n nbp2p-fog --query replicationRole -o tsv)
[ "$ROLE" = Primary ] || { echo "Korea is in charge. Run scripts/dr-drill.sh failback first."; exit 1; }
read -rp "This deletes every PR, quote, PO and invoice in the LIVE app. Type reset to go on: " A
[ "$A" = reset ] || { echo "Nothing changed."; exit 1; }

scripts/dev-access.sh on
echo "==> waiting for the database to accept this laptop"
for i in {1..40}; do
  "${SQL[@]}" -Q "SELECT 1" >/dev/null 2>&1 && break
  [ "$i" = 40 ] && { echo "Still refused. The error:"; "${SQL[@]}" -Q "SELECT 1"; exit 1; }
  sleep 10
done
scripts/db-rebuild.sh

echo "==> check"
"${SQL[@]}" -Q "SET NOCOUNT ON;
IF EXISTS (SELECT 1 FROM app.rfqs) OR EXISTS (SELECT 1 FROM app.purchase_requisitions WHERE pr_number = 'PR-2026-HR-089')
   OR (SELECT COUNT(*) FROM app.vendors) <> 4 OR NOT EXISTS (SELECT 1 FROM app.vendor_bank_change_requests WHERE status = 'pending')
   OR (SELECT COUNT(*) FROM sys.sequences WHERE schema_id = SCHEMA_ID('app') AND last_used_value IS NULL) <> 4
  THROW 50200, 'Not a clean start: do not demo on this.', 1;"
curl -fsS https://nbp2p-web-2a3hr5tq.azurewebsites.net/api/health; echo
echo "READY: the next numbers are PR-2026-HR-089, RFQ-2026-0412, PO-2026-0155, GRN-2026-0219."
