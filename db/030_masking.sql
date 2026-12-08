-- 030: dynamic data masking. Same query, different answer: everyone except Finance sees XXXX.
-- Admins always see real values (they hold UNMASK implicitly).
ALTER TABLE app.vendors ALTER COLUMN ntn  ADD MASKED WITH (FUNCTION = 'partial(0,"XXXXX",2)');
ALTER TABLE app.vendors ALTER COLUMN strn ADD MASKED WITH (FUNCTION = 'partial(0,"XXXXX",2)');
ALTER TABLE app.vendor_bank_accounts        ALTER COLUMN iban     ADD MASKED WITH (FUNCTION = 'partial(4,"XXXXXXXXXXXXXXXX",4)');
ALTER TABLE app.vendor_bank_change_requests ALTER COLUMN new_iban ADD MASKED WITH (FUNCTION = 'partial(4,"XXXXXXXXXXXXXXXX",4)');
ALTER TABLE app.invoices                    ALTER COLUMN iban     ADD MASKED WITH (FUNCTION = 'partial(4,"XXXXXXXXXXXXXXXX",4)');
GRANT UNMASK TO finance_role;
GO
