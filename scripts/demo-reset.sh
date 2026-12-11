#!/usr/bin/env bash
# Usage: scripts/demo-reset.sh  - wipe the live database and stage the 5-minute demo.
# Leaves public access ON for this laptop, for the admin read that starts the Sentinel story; the playbook then closes it.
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

scripts/db-apply.sh db/demo/130_fast_forward_to_grn.sql db/demo/150_sealed_rfq.sql

echo "==> check"
"${SQL[@]}" -Q "SET NOCOUNT ON;
IF (SELECT COUNT(*) FROM app.grns g JOIN app.purchase_orders p ON p.po_id = g.po_id WHERE g.grn_number = 'GRN-2026-0219' AND p.po_number = 'PO-2026-0155') <> 1
   OR (SELECT COUNT(*) FROM app.rfqs WHERE rfq_number = 'RFQ-2026-0413' AND opened_at IS NULL AND closes_at > DATEADD(DAY, 1, SYSUTCDATETIME())) <> 1
   OR EXISTS (SELECT 1 FROM app.invoices WHERE invoice_number = 'INV-KPP-8831')
   OR NOT EXISTS (SELECT 1 FROM app.vendor_bank_change_requests WHERE status = 'pending')
  THROW 50200, 'Not a clean start: do not demo on this.', 1;"
echo "==> the related tables (keep this on screen: it is the proof for task step 2)"
"${SQL[@]}" -Q "SET NOCOUNT ON;
SELECT CAST(OBJECT_NAME(f.parent_object_id) AS VARCHAR(24)) AS [table], CAST(c.name AS VARCHAR(16)) AS [foreign key], CAST(OBJECT_NAME(f.referenced_object_id) AS VARCHAR(24)) AS [points to]
FROM sys.foreign_key_columns k JOIN sys.foreign_keys f ON f.object_id = k.constraint_object_id
JOIN sys.columns c ON c.object_id = k.parent_object_id AND c.column_id = k.parent_column_id
WHERE f.schema_id = SCHEMA_ID('app') AND OBJECT_NAME(f.parent_object_id) IN ('rfqs','rfq_invites','quotations','awards','purchase_orders','grns','invoices','invoice_lines')
  AND OBJECT_NAME(f.referenced_object_id) <> 'app_users'
ORDER BY f.parent_object_id, k.parent_column_id;"
curl -fsS https://nbp2p-web-2a3hr5tq.azurewebsites.net/api/health; echo
echo "READY: PO-2026-0155 is waiting for its invoice, RFQ-2026-0413 is sealed. Next: the Sentinel clicks."
