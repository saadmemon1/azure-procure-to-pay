-- 001: master data. Everything lives in schema app.
IF SCHEMA_ID('app') IS NULL EXEC('CREATE SCHEMA app');
GO

CREATE TABLE app.departments (
  department_id INT IDENTITY PRIMARY KEY,
  code          NVARCHAR(10)  NOT NULL UNIQUE,   -- e.g. HR (appears in PR-2026-HR-089)
  name          NVARCHAR(100) NOT NULL
);

CREATE TABLE app.vendors (
  vendor_id INT IDENTITY PRIMARY KEY,
  name      NVARCHAR(200) NOT NULL,
  ntn       NVARCHAR(20)  NOT NULL,              -- masked in 030
  strn      NVARCHAR(20)  NULL,                  -- masked in 030
  email     NVARCHAR(200) NOT NULL,
  status    NVARCHAR(20)  NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive'))
);

CREATE TABLE app.app_users (
  user_id       INT IDENTITY PRIMARY KEY,
  entra_oid     NVARCHAR(36)  NOT NULL UNIQUE,   -- string, so it compares directly with Easy Auth's lowercase oid claim
  display_name  NVARCHAR(200) NOT NULL,
  role          NVARCHAR(20)  NOT NULL CHECK (role IN ('requester','procurement','warehouse','finance','vendor')),
  department_id INT NULL REFERENCES app.departments,
  vendor_id     INT NULL REFERENCES app.vendors,
  CONSTRAINT ck_app_users_vendor CHECK ((role = 'vendor' AND vendor_id IS NOT NULL) OR (role <> 'vendor' AND vendor_id IS NULL))
);

-- Bank details are history: a change is a NEW row, never an UPDATE. Current = latest valid_from.
CREATE TABLE app.vendor_bank_accounts (
  account_id    INT IDENTITY PRIMARY KEY,
  vendor_id     INT NOT NULL REFERENCES app.vendors,
  bank_name     NVARCHAR(100) NOT NULL,
  account_title NVARCHAR(200) NOT NULL,
  iban          NVARCHAR(34)  NOT NULL,
  valid_from    DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  changed_by    INT NULL REFERENCES app.app_users  -- NULL for seeded rows
);

CREATE TABLE app.vendor_bank_change_requests (
  request_id    INT IDENTITY PRIMARY KEY,
  vendor_id     INT NOT NULL REFERENCES app.vendors,
  new_iban      NVARCHAR(34)  NOT NULL,
  new_bank_name NVARCHAR(100) NOT NULL,
  requested_at  DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  status        NVARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','applied','rejected')),
  applied_by    INT NULL REFERENCES app.app_users,
  applied_at    DATETIME2 NULL
);

CREATE TABLE app.items (
  item_code     NVARCHAR(30)  PRIMARY KEY,       -- e.g. NB-MUG-350W; matching is by this code
  description   NVARCHAR(200) NOT NULL,
  specification NVARCHAR(400) NULL,
  uom           NVARCHAR(20)  NOT NULL
);

-- Business rules live in data, not code (spec 5.4)
CREATE TABLE app.settings (
  [key] NVARCHAR(50) PRIMARY KEY,
  value DECIMAL(18,4) NOT NULL
);
INSERT app.settings ([key], value) VALUES
  ('price_tolerance_pct', 2), ('qty_overbill_tolerance', 0), ('bank_change_window_days', 7),
  ('min_ocr_confidence', 0.80), ('sales_tax_pct', 18);
GO
