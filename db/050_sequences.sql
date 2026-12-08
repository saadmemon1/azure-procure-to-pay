-- 050: document-number sequences. Start values make the live demo produce
-- PR-2026-HR-089, RFQ-2026-0412, PO-2026-0155, GRN-2026-0219 (matching the reference PDFs).
CREATE SEQUENCE app.seq_pr_hr AS INT START WITH 89;
CREATE SEQUENCE app.seq_rfq   AS INT START WITH 412;
CREATE SEQUENCE app.seq_po    AS INT START WITH 155;
CREATE SEQUENCE app.seq_grn   AS INT START WITH 219;
GO
