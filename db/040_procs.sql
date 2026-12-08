-- 040: the only way to do sensitive writes. Roles get EXECUTE on these, never INSERT/UPDATE on the tables
-- underneath (ownership chaining lets the procedure write for them). Error codes:
-- 50001 quotation refused, 50002 bids still sealed, 50003 wrong vendor, 50005 no such request,
-- 50006 override without reason, 50010 wrong role.

-- Sealed bid submission: only the invited vendor, only before closes_at. A revision is a NEW ledger row.
CREATE PROCEDURE app.usp_submit_quotation
  @invite_id INT, @quotation_ref NVARCHAR(30), @freight DECIMAL(18,2), @lead INT, @fulfil INT,
  @valid_until DATE, @terms NVARCHAR(100), @perks NVARCHAR(500), @lines_json NVARCHAR(MAX)
AS
SET NOCOUNT ON; SET XACT_ABORT ON;
IF USER_NAME() <> 'vendor_role' OR NOT EXISTS (
     SELECT 1 FROM app.rfq_invites i JOIN app.rfqs r ON r.rfq_id = i.rfq_id
     WHERE i.invite_id = @invite_id
       AND i.vendor_id = CAST(SESSION_CONTEXT(N'vendor_id') AS INT)
       AND SYSUTCDATETIME() < r.closes_at)
  THROW 50001, 'Quotation refused: not your invitation, or the RFQ has closed.', 1;
IF ISJSON(@lines_json) = 0 OR NOT EXISTS (SELECT 1 FROM OPENJSON(@lines_json))
  THROW 50001, 'Quotation refused: no lines.', 1;  -- the ledger is forever, so no empty rows

BEGIN TRAN;
DECLARE @rev INT = 1 + ISNULL((SELECT MAX(revision) FROM app.quotations WITH (UPDLOCK, HOLDLOCK)
                               WHERE invite_id = @invite_id), 0);
DECLARE @ids TABLE (id INT);
INSERT app.quotations (invite_id, quotation_ref, revision, freight_charge, lead_time_days, fulfilment_days,
                       valid_until, payment_terms, perks)
OUTPUT inserted.quotation_id INTO @ids
VALUES (@invite_id, @quotation_ref, @rev, @freight, @lead, @fulfil, @valid_until, @terms, @perks);
DECLARE @qid INT = (SELECT id FROM @ids);
INSERT app.quotation_lines (quotation_id, item_code, quantity, unit_price)
SELECT @qid, item_code, quantity, unit_price
FROM OPENJSON(@lines_json) WITH (item_code NVARCHAR(30), quantity DECIMAL(18,2), unit_price DECIMAL(18,2));
COMMIT;
SELECT @qid AS quotation_id, @rev AS revision;
GO

-- Bid opening: Procurement only, only at/after closes_at. Records who and when (once).
CREATE PROCEDURE app.usp_open_bids @rfq_id INT
AS
SET NOCOUNT ON;
IF USER_NAME() <> 'procurement_role' THROW 50010, 'Only Procurement can open bids.', 1;
IF NOT EXISTS (SELECT 1 FROM app.rfqs WHERE rfq_id = @rfq_id AND SYSUTCDATETIME() >= closes_at)
  THROW 50002, 'Bids are sealed until the RFQ closing time.', 1;
UPDATE app.rfqs
SET opened_at = SYSUTCDATETIME(), opened_by = CAST(SESSION_CONTEXT(N'user_id') AS INT)
WHERE rfq_id = @rfq_id AND opened_at IS NULL;
GO

-- Bank change: Finance applies a vendor's request as a NEW history row (never an UPDATE of the old one).
CREATE PROCEDURE app.usp_apply_bank_change @request_id INT
AS
SET NOCOUNT ON; SET XACT_ABORT ON;
IF USER_NAME() <> 'finance_role' THROW 50010, 'Only Finance can apply bank changes.', 1;
BEGIN TRAN;
DECLARE @vendor_id INT, @iban NVARCHAR(34), @bank NVARCHAR(100);
SELECT @vendor_id = vendor_id, @iban = new_iban, @bank = new_bank_name
FROM app.vendor_bank_change_requests WITH (UPDLOCK)
WHERE request_id = @request_id AND status = 'pending';
IF @vendor_id IS NULL THROW 50005, 'No pending bank change request with that id.', 1;
INSERT app.vendor_bank_accounts (vendor_id, bank_name, account_title, iban, changed_by)
SELECT @vendor_id, @bank,
       COALESCE((SELECT TOP 1 account_title FROM app.vendor_bank_accounts
                 WHERE vendor_id = @vendor_id ORDER BY valid_from DESC, account_id DESC), v.name),
       @iban, CAST(SESSION_CONTEXT(N'user_id') AS INT)
FROM app.vendors v WHERE v.vendor_id = @vendor_id;
UPDATE app.vendor_bank_change_requests
SET status = 'applied', applied_by = CAST(SESSION_CONTEXT(N'user_id') AS INT), applied_at = SYSUTCDATETIME()
WHERE request_id = @request_id;
COMMIT;
GO

-- Finance decision on an invoice. Override needs a reason. Approving/overriding a duplicate of an already
-- paid invoice fails on ux_invoices_paid_once (error 2601) and the whole decision rolls back.
CREATE PROCEDURE app.usp_record_decision @invoice_id INT, @decision NVARCHAR(10), @reason NVARCHAR(1000)
AS
SET NOCOUNT ON; SET XACT_ABORT ON;
IF USER_NAME() <> 'finance_role' THROW 50010, 'Only Finance can decide on invoices.', 1;
IF @decision = 'override' AND LEN(ISNULL(@reason, '')) < 10
  THROW 50006, 'An override needs a written reason (at least 10 characters).', 1;
BEGIN TRAN;
INSERT app.approvals (invoice_id, decided_by, decision, reason)
VALUES (@invoice_id, CAST(SESSION_CONTEXT(N'user_id') AS INT), @decision, @reason);
UPDATE app.invoices
SET status = CASE @decision WHEN 'approve' THEN 'approved' WHEN 'override' THEN 'approved'
                            WHEN 'hold' THEN 'held' WHEN 'reject' THEN 'rejected' END
WHERE invoice_id = @invoice_id;
COMMIT;
GO

-- IBAN check for invoice matching. Runs as the owner so it can compare against the REAL (unmasked) IBAN,
-- but returns only a yes/no flag and the record's date: the IBAN itself never leaves the database.
CREATE PROCEDURE app.usp_bank_check @vendor_id INT, @iban NVARCHAR(64)
WITH EXECUTE AS OWNER
AS
SET NOCOUNT ON;
IF SESSION_CONTEXT(N'vendor_id') IS NOT NULL AND CAST(SESSION_CONTEXT(N'vendor_id') AS INT) <> @vendor_id
  THROW 50003, 'A vendor can only check its own bank record.', 1;
SELECT TOP 1
  CAST(CASE WHEN UPPER(REPLACE(iban, ' ', '')) = UPPER(REPLACE(@iban, ' ', '')) THEN 1 ELSE 0 END AS BIT) AS iban_matches,
  valid_from
FROM app.vendor_bank_accounts
WHERE vendor_id = @vendor_id
ORDER BY valid_from DESC, account_id DESC;
GO

GRANT EXECUTE ON app.usp_submit_quotation  TO vendor_role;
GRANT EXECUTE ON app.usp_open_bids         TO procurement_role;
GRANT EXECUTE ON app.usp_apply_bank_change TO finance_role;
GRANT EXECUTE ON app.usp_record_decision   TO finance_role;
GRANT EXECUTE ON app.usp_bank_check        TO vendor_role, finance_role;
GO
