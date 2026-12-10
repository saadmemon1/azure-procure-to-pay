-- 020: row-level security. The database itself filters rows by WHO is asking (USER_NAME() = the
-- impersonated role user) and FOR WHOM (SESSION_CONTEXT set by withRole). The UI cannot bypass it.
IF SCHEMA_ID('sec') IS NULL EXEC('CREATE SCHEMA sec');
GO

-- PRs: requester -> own department; procurement / finance -> all; vendor / warehouse -> none;
-- non-role principals (admin, tooling) -> all.
CREATE FUNCTION sec.fn_pr(@department_id INT)
RETURNS TABLE WITH SCHEMABINDING AS RETURN
SELECT 1 AS ok
WHERE USER_NAME() NOT IN ('vendor_role', 'warehouse_role')
  AND (USER_NAME() <> 'requester_role' OR @department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT));
GO

-- SEALED BIDS. Vendor -> only its own quotation; procurement / finance -> only after bids are opened
-- (opened_at is set by usp_open_bids, which refuses before closes_at); EVERYONE ELSE -> nothing,
-- including the admin and the app's identity un-impersonated. An admin can only get around this by
-- disabling the policy, which is audited and raises a Sentinel incident ("can't be stopped, only caught").
CREATE FUNCTION sec.fn_quotation(@invite_id INT)
RETURNS TABLE WITH SCHEMABINDING AS RETURN
SELECT 1 AS ok
FROM app.rfq_invites i JOIN app.rfqs r ON r.rfq_id = i.rfq_id
WHERE i.invite_id = @invite_id
  AND (   (USER_NAME() = 'vendor_role' AND i.vendor_id = CAST(SESSION_CONTEXT(N'vendor_id') AS INT))
       OR (USER_NAME() IN ('procurement_role', 'finance_role') AND r.opened_at IS NOT NULL));
GO

CREATE FUNCTION sec.fn_quotation_line(@quotation_id INT)
RETURNS TABLE WITH SCHEMABINDING AS RETURN
SELECT 1 AS ok
FROM app.quotations q JOIN app.rfq_invites i ON i.invite_id = q.invite_id JOIN app.rfqs r ON r.rfq_id = i.rfq_id
WHERE q.quotation_id = @quotation_id
  AND (   (USER_NAME() = 'vendor_role' AND i.vendor_id = CAST(SESSION_CONTEXT(N'vendor_id') AS INT))
       OR (USER_NAME() IN ('procurement_role', 'finance_role') AND r.opened_at IS NOT NULL));
GO

-- POs, invoices: vendor -> own vendor_id; everyone else -> all.
CREATE FUNCTION sec.fn_vendor(@vendor_id INT)
RETURNS TABLE WITH SCHEMABINDING AS RETURN
SELECT 1 AS ok
WHERE USER_NAME() <> 'vendor_role' OR @vendor_id = CAST(SESSION_CONTEXT(N'vendor_id') AS INT);
GO

-- DCs, GRNs carry po_id, not vendor_id: same rule through the PO.
CREATE FUNCTION sec.fn_vendor_po(@po_id INT)
RETURNS TABLE WITH SCHEMABINDING AS RETURN
SELECT 1 AS ok
FROM app.purchase_orders p
WHERE p.po_id = @po_id
  AND (USER_NAME() <> 'vendor_role' OR p.vendor_id = CAST(SESSION_CONTEXT(N'vendor_id') AS INT));
GO

-- Invoice children carry invoice_id (or match_id): same rule through the invoice.
CREATE FUNCTION sec.fn_vendor_invoice(@invoice_id INT)
RETURNS TABLE WITH SCHEMABINDING AS RETURN
SELECT 1 AS ok
FROM app.invoices i
WHERE i.invoice_id = @invoice_id
  AND (USER_NAME() <> 'vendor_role' OR i.vendor_id = CAST(SESSION_CONTEXT(N'vendor_id') AS INT));
GO

CREATE FUNCTION sec.fn_vendor_match(@match_id INT)
RETURNS TABLE WITH SCHEMABINDING AS RETURN
SELECT 1 AS ok
FROM app.match_results m JOIN app.invoices i ON i.invoice_id = m.invoice_id
WHERE m.match_id = @match_id
  AND (USER_NAME() <> 'vendor_role' OR i.vendor_id = CAST(SESSION_CONTEXT(N'vendor_id') AS INT));
GO

-- FILTER = what you can read. BLOCK AFTER INSERT = a vendor cannot file a DC or invoice as another vendor.
CREATE SECURITY POLICY sec.p2p_policy
  ADD FILTER PREDICATE sec.fn_pr(department_id)            ON app.purchase_requisitions,
  ADD FILTER PREDICATE sec.fn_vendor(vendor_id)            ON app.rfq_invites,   -- a vendor can't see who else was invited
  ADD FILTER PREDICATE sec.fn_quotation(invite_id)         ON app.quotations,
  ADD FILTER PREDICATE sec.fn_quotation_line(quotation_id) ON app.quotation_lines,
  ADD FILTER PREDICATE sec.fn_vendor(vendor_id)            ON app.purchase_orders,
  ADD FILTER PREDICATE sec.fn_vendor_po(po_id)             ON app.delivery_challans,
  ADD FILTER PREDICATE sec.fn_vendor_po(po_id)             ON app.grns,
  ADD FILTER PREDICATE sec.fn_vendor(vendor_id)            ON app.invoices,
  ADD FILTER PREDICATE sec.fn_vendor_invoice(invoice_id)   ON app.invoice_lines,
  ADD FILTER PREDICATE sec.fn_vendor_invoice(invoice_id)   ON app.invoice_files,
  ADD FILTER PREDICATE sec.fn_vendor_invoice(invoice_id)   ON app.match_results,
  ADD FILTER PREDICATE sec.fn_vendor_match(match_id)       ON app.discrepancies,
  ADD FILTER PREDICATE sec.fn_vendor_invoice(invoice_id)   ON app.approvals,
  ADD FILTER PREDICATE sec.fn_vendor(vendor_id)            ON app.vendor_bank_change_requests,
  ADD BLOCK  PREDICATE sec.fn_vendor(vendor_id)            ON app.vendor_bank_change_requests AFTER INSERT,
  ADD BLOCK  PREDICATE sec.fn_vendor(vendor_id)            ON app.invoices AFTER INSERT,
  ADD BLOCK  PREDICATE sec.fn_vendor_po(po_id)             ON app.delivery_challans AFTER INSERT
WITH (STATE = ON);
GO
