-- Demo staging: a second RFQ (RFQ-2026-0413) that stays sealed for two days with three bids inside,
-- so "Open bids" is refused live. Runs after 130, as the same role users the app uses. Never reads the bid tables.
SET NOCOUNT ON;
SET XACT_ABORT ON;
DECLARE @sara  INT = (SELECT user_id FROM app.app_users WHERE display_name = N'Sara Ahmed');
DECLARE @bilal INT = (SELECT user_id FROM app.app_users WHERE display_name = N'Bilal Yousuf');
DECLARE @hr    INT = (SELECT department_id FROM app.app_users WHERE user_id = @sara);
DECLARE @n INT, @pr INT, @rfq INT, @v INT, @inv INT, @ref NVARCHAR(30), @lines NVARCHAR(MAX);

EXECUTE AS USER = 'requester_role';
EXEC sp_set_session_context 'user_id', @sara;  EXEC sp_set_session_context 'department_id', @hr;
SET @n = NEXT VALUE FOR app.seq_pr_hr;
INSERT app.purchase_requisitions (pr_number, department_id, requested_by, priority, justification, required_by)
VALUES ('PR-2026-HR-' + FORMAT(@n, '000'), @hr, @sara, 'normal', N'Notebooks for the January training batch.', '2027-01-10');
SET @pr = SCOPE_IDENTITY();
INSERT app.pr_lines (pr_id, item_code, quantity) VALUES (@pr, 'NB-NBK-A5', 200);
REVERT;

EXECUTE AS USER = 'procurement_role';
EXEC sp_set_session_context 'user_id', @bilal;  EXEC sp_set_session_context 'department_id', NULL;
UPDATE app.purchase_requisitions SET status = 'approved', approved_by = @bilal WHERE pr_id = @pr;
SET @n = NEXT VALUE FOR app.seq_rfq;
INSERT app.rfqs (rfq_number, pr_id, issued_by, closes_at)
VALUES ('RFQ-2026-' + FORMAT(@n, '0000'), @pr, @bilal, DATEADD(DAY, 2, SYSUTCDATETIME()));
SET @rfq = SCOPE_IDENTITY();
INSERT app.rfq_invites (rfq_id, vendor_id) SELECT @rfq, vendor_id FROM app.vendors;
REVERT;

DECLARE bids CURSOR LOCAL STATIC FOR
  SELECT v.vendor_id, i.invite_id, b.ref, N'[{"item_code": "NB-NBK-A5", "quantity": 200, "unit_price": ' + b.price + N'}]'
  FROM (VALUES (N'Karachi Print & Promo', N'QUOT-A-9950', N'255'), (N'Zenith Gifts Co.', N'QUOT-B-3077', N'248'),
               (N'Al-Noor Traders', N'QUOT-C-1140', N'262')) b(name, ref, price)
  JOIN app.vendors v ON v.name = b.name JOIN app.rfq_invites i ON i.vendor_id = v.vendor_id AND i.rfq_id = @rfq;
OPEN bids; FETCH bids INTO @v, @inv, @ref, @lines;
WHILE @@FETCH_STATUS = 0
BEGIN
  EXEC sp_set_session_context 'vendor_id', @v;
  EXECUTE AS USER = 'vendor_role';
  EXEC app.usp_submit_quotation @invite_id = @inv, @quotation_ref = @ref, @freight = 0, @lead = 6, @fulfil = 3,
       @valid_until = '2027-01-31', @terms = N'30 days from invoice date', @perks = NULL, @lines_json = @lines;
  REVERT;
  FETCH bids INTO @v, @inv, @ref, @lines;
END
EXEC sp_set_session_context 'vendor_id', NULL;  EXEC sp_set_session_context 'user_id', NULL;
GO
