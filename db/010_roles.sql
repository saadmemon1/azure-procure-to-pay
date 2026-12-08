-- 010: who may do what. Five role users WITHOUT LOGIN: nobody can sign in as them;
-- the app's managed identity impersonates one per request (EXECUTE AS USER, see web/src/lib/db.ts).
-- Saad (server Entra admin = dbo) can already impersonate anyone; nothing extra needed for tests.
CREATE USER requester_role   WITHOUT LOGIN;
CREATE USER procurement_role WITHOUT LOGIN;
CREATE USER warehouse_role   WITHOUT LOGIN;
CREATE USER finance_role     WITHOUT LOGIN;
CREATE USER vendor_role      WITHOUT LOGIN;
GO

-- The web app's managed identity (Entra service principal). Created once; survives rebuilds.
IF DATABASE_PRINCIPAL_ID('nbp2p-web-2a3hr5tq') IS NULL
  CREATE USER [nbp2p-web-2a3hr5tq] FROM EXTERNAL PROVIDER;
GO
-- The MI can do almost nothing as itself: connect, become a role user, look up who signed in, write a heartbeat.
GRANT CONNECT TO [nbp2p-web-2a3hr5tq];
GRANT IMPERSONATE ON USER::requester_role   TO [nbp2p-web-2a3hr5tq];
GRANT IMPERSONATE ON USER::procurement_role TO [nbp2p-web-2a3hr5tq];
GRANT IMPERSONATE ON USER::warehouse_role   TO [nbp2p-web-2a3hr5tq];
GRANT IMPERSONATE ON USER::finance_role     TO [nbp2p-web-2a3hr5tq];
GRANT IMPERSONATE ON USER::vendor_role      TO [nbp2p-web-2a3hr5tq];
GRANT SELECT ON app.app_users TO [nbp2p-web-2a3hr5tq];
GRANT INSERT, SELECT ON app.ops_heartbeat TO [nbp2p-web-2a3hr5tq];  -- SELECT for OUTPUT inserted.id
GO

-- Reads: every role may SELECT the schema; row-level security (020) and masking (030) decide what they actually see.
GRANT SELECT ON SCHEMA::app TO requester_role, procurement_role, warehouse_role, finance_role, vendor_role;
DENY  SELECT ON app.vendor_bank_accounts TO vendor_role;  -- vendors never see bank records, not even masked
DENY  SELECT ON app.ops_heartbeat TO requester_role, procurement_role, warehouse_role, finance_role, vendor_role;

-- Writes: only what each role's screens need. Sensitive writes (quotations, bid opening, bank changes,
-- decisions) are NOT granted here; they go only through the procedures in 040.
GRANT INSERT ON app.purchase_requisitions TO requester_role;
GRANT INSERT ON app.pr_lines              TO requester_role;

GRANT UPDATE ON app.purchase_requisitions TO procurement_role;   -- approve / reject
GRANT INSERT ON app.rfqs            TO procurement_role;
GRANT INSERT ON app.rfq_invites     TO procurement_role;
GRANT INSERT ON app.awards          TO procurement_role;
GRANT INSERT ON app.purchase_orders TO procurement_role;
GRANT INSERT ON app.po_lines        TO procurement_role;

GRANT INSERT ON app.grns            TO warehouse_role;
GRANT INSERT ON app.grn_lines       TO warehouse_role;
GRANT UPDATE ON app.purchase_orders TO warehouse_role;           -- partially_received / received

GRANT INSERT ON app.delivery_challans           TO vendor_role;
GRANT INSERT ON app.dc_lines                    TO vendor_role;
GRANT INSERT ON app.vendor_bank_change_requests TO vendor_role;

-- Invoice intake: the vendor uploads, or Finance uploads on the vendor's behalf. Status is set at insert
-- from the match outcome; later status changes go only through usp_record_decision (no UPDATE granted).
GRANT INSERT ON app.invoices      TO vendor_role, finance_role;
GRANT INSERT ON app.invoice_lines TO vendor_role, finance_role;
GRANT INSERT ON app.invoice_files TO vendor_role, finance_role;
GRANT INSERT ON app.match_results TO vendor_role, finance_role;
GRANT INSERT ON app.discrepancies TO vendor_role, finance_role;
GO
