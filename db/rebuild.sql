-- rebuild: drop every app object so the numbered scripts can run again (demo reset).
-- Order: security policy -> views/procs/functions -> foreign keys -> tables -> sequences -> role users.
-- Note: ledger tables are never truly deleted; DROP renames them to MSSQL_DroppedLedgerTable_*
-- (kept for ledger verification). That is by design: tamper evidence survives a reset.
-- The managed-identity user is kept (010 re-grants it).
DECLARE @sql NVARCHAR(MAX) = N'';
DECLARE @s TABLE (id INT); INSERT @s VALUES (SCHEMA_ID('app')), (SCHEMA_ID('sec'));

SELECT @sql += N'DROP SECURITY POLICY ' + QUOTENAME(SCHEMA_NAME(schema_id)) + N'.' + QUOTENAME(name) + N';'
  FROM sys.security_policies WHERE schema_id IN (SELECT id FROM @s);
SELECT @sql += N'DROP VIEW ' + QUOTENAME(SCHEMA_NAME(schema_id)) + N'.' + QUOTENAME(name) + N';'
  FROM sys.views WHERE schema_id IN (SELECT id FROM @s) AND ledger_view_type = 0;  -- ledger views go with their table
SELECT @sql += N'DROP PROCEDURE ' + QUOTENAME(SCHEMA_NAME(schema_id)) + N'.' + QUOTENAME(name) + N';'
  FROM sys.procedures WHERE schema_id IN (SELECT id FROM @s);
SELECT @sql += N'DROP FUNCTION ' + QUOTENAME(SCHEMA_NAME(schema_id)) + N'.' + QUOTENAME(name) + N';'
  FROM sys.objects WHERE schema_id IN (SELECT id FROM @s) AND type IN ('FN', 'IF', 'TF');
SELECT @sql += N'ALTER TABLE ' + QUOTENAME(OBJECT_SCHEMA_NAME(parent_object_id)) + N'.' + QUOTENAME(OBJECT_NAME(parent_object_id))
             + N' DROP CONSTRAINT ' + QUOTENAME(name) + N';'
  FROM sys.foreign_keys WHERE schema_id IN (SELECT id FROM @s);
SELECT @sql += N'DROP TABLE ' + QUOTENAME(SCHEMA_NAME(schema_id)) + N'.' + QUOTENAME(name) + N';'
  FROM sys.tables WHERE schema_id IN (SELECT id FROM @s) AND is_dropped_ledger_table = 0;
SELECT @sql += N'DROP SEQUENCE ' + QUOTENAME(SCHEMA_NAME(schema_id)) + N'.' + QUOTENAME(name) + N';'
  FROM sys.sequences WHERE schema_id IN (SELECT id FROM @s);
SELECT @sql += N'REVOKE ' + p.permission_name + CASE p.class WHEN 3 THEN N' ON SCHEMA::' + QUOTENAME(SCHEMA_NAME(p.major_id)) ELSE N'' END
             + N' FROM ' + QUOTENAME(u.name) + N';'  -- schema/database grants block DROP USER (Msg 15284)
  FROM sys.database_permissions p JOIN sys.database_principals u ON u.principal_id = p.grantee_principal_id
  WHERE u.name LIKE '%[_]role' AND u.type = 'S' AND p.class IN (0, 3);
SELECT @sql += N'REVOKE IMPERSONATE ON USER::' + QUOTENAME(t.name) + N' FROM ' + QUOTENAME(g.name) + N';'  -- the managed identity's IMPERSONATE grants
  FROM sys.database_permissions p JOIN sys.database_principals t ON t.principal_id = p.major_id
  JOIN sys.database_principals g ON g.principal_id = p.grantee_principal_id
  WHERE p.class = 4 AND t.name LIKE '%[_]role' AND t.type = 'S';
SELECT @sql += N'DROP USER ' + QUOTENAME(name) + N';'
  FROM sys.database_principals WHERE name LIKE '%[_]role' AND type = 'S';

EXEC sp_executesql @sql;
GO
