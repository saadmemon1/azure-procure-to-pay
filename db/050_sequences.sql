-- 050: document-number sequences. Start values make the live demo produce
-- PR-2026-HR-089, RFQ-2026-0412, PO-2026-0155, GRN-2026-0219 (matching the reference PDFs).
-- NO CACHE: cached numbers are lost in a failover or resize, which would skip ahead (the heartbeat ids jumped 82 -> 1082).
CREATE SEQUENCE app.seq_pr_hr AS INT START WITH 89 NO CACHE;
CREATE SEQUENCE app.seq_rfq   AS INT START WITH 412 NO CACHE;
CREATE SEQUENCE app.seq_po    AS INT START WITH 155 NO CACHE;
CREATE SEQUENCE app.seq_grn   AS INT START WITH 219 NO CACHE;
GO

-- NEXT VALUE FOR needs UPDATE on the sequence: each role may draw only its own document numbers.
GRANT UPDATE ON app.seq_pr_hr TO requester_role;
GRANT UPDATE ON app.seq_rfq   TO procurement_role;
GRANT UPDATE ON app.seq_po    TO procurement_role;
GRANT UPDATE ON app.seq_grn   TO warehouse_role;
GO
