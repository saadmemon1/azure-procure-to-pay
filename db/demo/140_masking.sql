-- Demo: the same query as two roles. Read-only, changes nothing.
SET NOCOUNT ON;
EXECUTE AS USER = 'procurement_role';
SELECT 'Procurement' AS seen_by, v.name, b.iban FROM app.vendor_bank_accounts b JOIN app.vendors v ON v.vendor_id = b.vendor_id;
REVERT;
EXECUTE AS USER = 'finance_role';
SELECT 'Finance' AS seen_by, v.name, b.iban FROM app.vendor_bank_accounts b JOIN app.vendors v ON v.vendor_id = b.vendor_id;
REVERT;
