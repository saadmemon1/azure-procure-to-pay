-- Fast-forward for testing: runs demo steps 2-7 (PR -> RFQ -> 4 quotes -> bids opened -> award -> PO -> DC -> GRN)
-- so you can go straight to the invoice upload. NOT a seed and NOT for the live demo (there you click through).
-- Run on a FRESH database:  scripts/db-rebuild.sh  then  scripts/db-apply.sh db/demo/130_fast_forward_to_grn.sql
-- Note: it reads the bid tables as admin, so it raises a Sentinel incident and the playbook closes public access.
-- Result: PR-2026-HR-089, RFQ-2026-0412, PO-2026-0155 (KPP, 16 x 450), DC-KPP-4410 (12), GRN-2026-0219 (12 accepted).
--
-- Every step runs AS the role user the app would use (EXECUTE AS + SESSION_CONTEXT), so grants, RLS and the
-- sealed-bid procedures are exercised exactly as through the screens. The only admin step is moving the RFQ
-- deadline into the past (in the demo you wait for it).
SET NOCOUNT ON;
SET XACT_ABORT ON;
IF EXISTS (SELECT 1 FROM app.rfqs)
  THROW 50100, 'This script expects a fresh database: run scripts/db-rebuild.sh first.', 1;
GO

DECLARE @sara  INT = (SELECT user_id FROM app.app_users WHERE display_name = N'Sara Ahmed');
DECLARE @bilal INT = (SELECT user_id FROM app.app_users WHERE display_name = N'Bilal Yousuf');
DECLARE @tariq INT = (SELECT user_id FROM app.app_users WHERE display_name = N'Tariq Mahmood');
DECLARE @imran INT = (SELECT user_id FROM app.app_users WHERE display_name = N'Imran Qureshi');
DECLARE @hr    INT = (SELECT department_id FROM app.app_users WHERE user_id = @sara);
DECLARE @kpp INT = (SELECT vendor_id FROM app.vendors WHERE name = N'Karachi Print & Promo');
DECLARE @zg  INT = (SELECT vendor_id FROM app.vendors WHERE name = N'Zenith Gifts Co.');
DECLARE @an  INT = (SELECT vendor_id FROM app.vendors WHERE name = N'Al-Noor Traders');
DECLARE @ccs INT = (SELECT vendor_id FROM app.vendors WHERE name = N'Crescent Corporate Supplies');
DECLARE @pr INT, @rfq INT, @po INT, @dc INT, @n INT, @inv INT, @q INT;

-- 1. Sara (requester) raises the PR: 16 mugs, HR.
EXECUTE AS USER = 'requester_role';
EXEC sp_set_session_context 'user_id', @sara;  EXEC sp_set_session_context 'department_id', @hr;
SET @n = NEXT VALUE FOR app.seq_pr_hr;
INSERT app.purchase_requisitions (pr_number, department_id, requested_by, priority, justification, required_by)
SELECT 'PR-2026-' + d.code + '-' + FORMAT(@n, '000'), d.department_id, @sara, 'normal',
       N'Branded welcome mugs for Q3 onboarding kits: 12 new joiners + 4 buffer.', '2026-07-23'
FROM app.departments d WHERE d.department_id = @hr;
SET @pr = SCOPE_IDENTITY();
INSERT app.pr_lines (pr_id, item_code, quantity) VALUES (@pr, 'NB-MUG-350W', 16);
REVERT;

-- 2. Bilal (procurement) approves it and issues the RFQ to all four vendors, closing in 10 minutes.
EXECUTE AS USER = 'procurement_role';
EXEC sp_set_session_context 'user_id', @bilal;  EXEC sp_set_session_context 'department_id', NULL;
UPDATE app.purchase_requisitions SET status = 'approved', approved_by = @bilal WHERE pr_id = @pr;
SET @n = NEXT VALUE FOR app.seq_rfq;
INSERT app.rfqs (rfq_number, pr_id, issued_by, closes_at)
VALUES ('RFQ-2026-' + FORMAT(@n, '0000'), @pr, @bilal, DATEADD(MINUTE, 10, SYSUTCDATETIME()));
SET @rfq = SCOPE_IDENTITY();
INSERT app.rfq_invites (rfq_id, vendor_id) VALUES (@rfq, @kpp), (@rfq, @zg), (@rfq, @an), (@rfq, @ccs);
REVERT;

-- 3. Each vendor submits its quotation through the sealed-bid procedure (deadline checked by the database).
EXECUTE AS USER = 'vendor_role';
EXEC sp_set_session_context 'user_id', @imran;  EXEC sp_set_session_context 'vendor_id', @kpp;
SET @inv = (SELECT invite_id FROM app.rfq_invites WHERE rfq_id = @rfq AND vendor_id = @kpp);
EXEC app.usp_submit_quotation @invite_id = @inv, @quotation_ref = N'QUOT-A-9912', @freight = 0, @lead = 5, @fulfil = 3,
     @valid_until = N'2026-07-27', @terms = N'30 days from invoice date',
     @perks = N'Free door delivery. Artwork proof within 24 hours of PO receipt.',
     @lines_json = N'[{"item_code": "NB-MUG-350W", "quantity": 16, "unit_price": 450}]';
REVERT;
-- (B, C, D as in db/demo/120_demo_prequotes.sql; user_id is not needed by the procedure)
EXECUTE AS USER = 'vendor_role';
EXEC sp_set_session_context 'vendor_id', @zg;
SET @inv = (SELECT invite_id FROM app.rfq_invites WHERE rfq_id = @rfq AND vendor_id = @zg);
EXEC app.usp_submit_quotation @invite_id = @inv, @quotation_ref = N'QUOT-B-3041', @freight = 480, @lead = 7, @fulfil = 5,
     @valid_until = N'2026-07-27', @terms = N'30 days from invoice date', @perks = N'No additional perks.',
     @lines_json = N'[{"item_code": "NB-MUG-350W", "quantity": 16, "unit_price": 420}]';
EXEC sp_set_session_context 'vendor_id', @an;
SET @inv = (SELECT invite_id FROM app.rfq_invites WHERE rfq_id = @rfq AND vendor_id = @an);
EXEC app.usp_submit_quotation @invite_id = @inv, @quotation_ref = N'QUOT-C-1102', @freight = 0, @lead = 3, @fulfil = 2,
     @valid_until = N'2026-07-28', @terms = N'30 days from invoice date', @perks = N'5% discount coupon on next procurement.',
     @lines_json = N'[{"item_code": "NB-MUG-350W", "quantity": 16, "unit_price": 480}]';
EXEC sp_set_session_context 'vendor_id', @ccs;
SET @inv = (SELECT invite_id FROM app.rfq_invites WHERE rfq_id = @rfq AND vendor_id = @ccs);
EXEC app.usp_submit_quotation @invite_id = @inv, @quotation_ref = N'QUOT-D-8840', @freight = 0, @lead = 4, @fulfil = 3,
     @valid_until = N'2026-07-28', @terms = N'30 days from invoice date', @perks = N'Complimentary pre-production sample proof.',
     @lines_json = N'[{"item_code": "NB-MUG-350W", "quantity": 16, "unit_price": 510}]';
REVERT;
EXEC sp_set_session_context 'vendor_id', NULL;

-- 4. Admin fast-forward: the deadline passes (in the demo you wait). Then Bilal opens the bids (recorded who/when).
UPDATE app.rfqs SET closes_at = DATEADD(SECOND, -1, SYSUTCDATETIME()) WHERE rfq_id = @rfq;
EXECUTE AS USER = 'procurement_role';
EXEC sp_set_session_context 'user_id', @bilal;
EXEC app.usp_open_bids @rfq_id = @rfq;

-- 5. Award to KPP (tied with Zenith at 7,200 landed; wins on lead time), PO + lines in one transaction.
SET @q = (SELECT q.quotation_id FROM app.v_current_quotations q JOIN app.rfq_invites i ON i.invite_id = q.invite_id
          WHERE i.rfq_id = @rfq AND i.vendor_id = @kpp);
BEGIN TRAN;
INSERT app.awards (rfq_id, quotation_id, landed_cost, rationale, awarded_by)
VALUES (@rfq, @q, 7200.00, N'Karachi Print & Promo and Zenith Gifts Co. tied at total landed cost PKR 7,200.00; Karachi Print & Promo wins on shorter lead time (5 vs 7 days).', @bilal);
SET @n = NEXT VALUE FOR app.seq_po;
INSERT app.purchase_orders (po_number, award_id, vendor_id, delivery_deadline, payment_terms)
VALUES ('PO-2026-' + FORMAT(@n, '0000'), SCOPE_IDENTITY(), @kpp, '2026-07-23', N'30 days from invoice date');
SET @po = SCOPE_IDENTITY();
INSERT app.po_lines (po_id, item_code, quantity, unit_price)
SELECT @po, item_code, quantity, unit_price FROM app.quotation_lines WHERE quotation_id = @q;
COMMIT;
REVERT;

-- 6. Imran (KPP) records the delivery challan: 12 of 16 (RLS block predicate: only on KPP's own PO).
EXECUTE AS USER = 'vendor_role';
EXEC sp_set_session_context 'user_id', @imran;  EXEC sp_set_session_context 'vendor_id', @kpp;
INSERT app.delivery_challans (dc_number, po_id, delivered_on) VALUES (N'DC-KPP-4410', @po, '2026-07-21');
SET @dc = SCOPE_IDENTITY();
INSERT app.dc_lines (dc_id, po_line_id, qty_delivered) SELECT @dc, po_line_id, 12 FROM app.po_lines WHERE po_id = @po;
REVERT;
EXEC sp_set_session_context 'vendor_id', NULL;

-- 7. Tariq (warehouse) records the GRN: 12 received, 12 accepted -> PO partially received, 4 open.
EXECUTE AS USER = 'warehouse_role';
EXEC sp_set_session_context 'user_id', @tariq;
BEGIN TRAN;
SET @n = NEXT VALUE FOR app.seq_grn;
INSERT app.grns (grn_number, po_id, dc_id, received_by, received_on)
VALUES ('GRN-2026-' + FORMAT(@n, '0000'), @po, @dc, @tariq, '2026-07-21');
INSERT app.grn_lines (grn_id, po_line_id, qty_received, qty_accepted, qty_rejected)
SELECT SCOPE_IDENTITY(), po_line_id, 12, 12, 0 FROM app.po_lines WHERE po_id = @po;
UPDATE app.purchase_orders SET status = 'partially_received' WHERE po_id = @po;
COMMIT;
REVERT;
EXEC sp_set_session_context 'user_id', NULL;

-- What you now have:
SELECT pr.pr_number, r.rfq_number, po.po_number, po.status, dc.dc_number, g.grn_number,
       pl.quantity AS ordered, gl.qty_accepted AS accepted, pl.unit_price
FROM app.purchase_orders po
JOIN app.po_lines pl ON pl.po_id = po.po_id
JOIN app.awards a ON a.award_id = po.award_id
JOIN app.rfqs r ON r.rfq_id = a.rfq_id
JOIN app.purchase_requisitions pr ON pr.pr_id = r.pr_id
JOIN app.delivery_challans dc ON dc.po_id = po.po_id
JOIN app.grns g ON g.po_id = po.po_id
JOIN app.grn_lines gl ON gl.grn_id = g.grn_id
WHERE po.po_id = @po;
GO
