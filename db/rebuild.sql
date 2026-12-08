-- rebuild: drop every app object so the numbered scripts can run again (demo reset).
-- Order: security policies -> views/procs/functions -> tables (FK-safe) -> sequences -> role users.
-- Note: ledger tables are never truly deleted; DROP renames them to MSSQL_DroppedLedgerTable_*
-- (kept for ledger verification). That is by design: tamper evidence survives a reset.
DECLARE @sql NVARCHAR(MAX) = N'';

SELECT @sql += N'DROP SECURITY POLICY app.' + QUOTENAME(name) + N';' FROM sys.security_policies WHERE schema_id = SCHEMA_ID('app');
SELECT @sql += N'DROP VIEW app.' + QUOTENAME(name) + N';' FROM sys.views WHERE schema_id = SCHEMA_ID('app');
SELECT @sql += N'DROP PROCEDURE app.' + QUOTENAME(name) + N';' FROM sys.procedures WHERE schema_id = SCHEMA_ID('app');
SELECT @sql += N'DROP FUNCTION app.' + QUOTENAME(name) + N';' FROM sys.objects WHERE schema_id = SCHEMA_ID('app') AND type IN ('FN','IF','TF');
SELECT @sql += N'ALTER TABLE app.' + QUOTENAME(OBJECT_NAME(parent_object_id)) + N' DROP CONSTRAINT ' + QUOTENAME(name) + N';'
  FROM sys.foreign_keys WHERE schema_id = SCHEMA_ID('app');
SELECT @sql += N'DROP TABLE app.' + QUOTENAME(name) + N';' FROM sys.tables WHERE schema_id = SCHEMA_ID('app') AND is_dropped_ledger_table = 0;
SELECT @sql += N'DROP SEQUENCE app.' + QUOTENAME(name) + N';' FROM sys.sequences WHERE schema_id = SCHEMA_ID('app');
SELECT @sql += N'DROP USER ' + QUOTENAME(name) + N';' FROM sys.database_principals WHERE name LIKE '%[_]role' AND type = 'S';

EXEC sp_executesql @sql;
GO
