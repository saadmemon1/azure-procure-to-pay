-- 004: payables. Invoice -> three-way match -> decision.
CREATE TABLE app.invoices (
  invoice_id     INT IDENTITY PRIMARY KEY,
  invoice_number NVARCHAR(50) NULL,                -- NULL when OCR could not read it (-> human review)
  vendor_id      INT NOT NULL REFERENCES app.vendors,
  po_id          INT NULL REFERENCES app.purchase_orders,  -- NULL = no/unknown PO (-> human review)
  source         NVARCHAR(10) NOT NULL CHECK (source IN ('pdf','xlsx')),
  invoice_date   DATE NULL,
  subtotal       DECIMAL(18,2) NULL,
  tax_amount     DECIMAL(18,2) NULL,
  total          DECIMAL(18,2) NULL,
  iban           NVARCHAR(34) NULL,
  min_confidence DECIMAL(5,4) NULL,                -- lowest OCR field confidence; NULL for XLSX
  status         NVARCHAR(20) NOT NULL DEFAULT 'received'
                 CHECK (status IN ('received','auto_approved','held','blocked','human_review','approved','rejected')),
  extracted_json NVARCHAR(MAX) NULL,               -- raw Document Intelligence / XLSX extraction
  uploaded_by    INT NOT NULL REFERENCES app.app_users,
  uploaded_at    DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);

-- The database itself refuses to pay the same invoice twice.
-- Filtered: blocked/held duplicates can still be stored (evidence), but only one can ever be approved.
CREATE UNIQUE INDEX ux_invoices_paid_once ON app.invoices (vendor_id, invoice_number)
  WHERE status IN ('approved','auto_approved');

CREATE TABLE app.invoice_lines (
  invoice_line_id INT IDENTITY PRIMARY KEY,
  invoice_id      INT NOT NULL REFERENCES app.invoices,
  item_code       NVARCHAR(30) NULL,               -- as printed; no FK, unknown codes must be storable (-> review)
  description     NVARCHAR(400) NULL,
  quantity        DECIMAL(18,2) NULL,
  unit_price      DECIMAL(18,2) NULL,
  confidence      DECIMAL(5,4) NULL
);

CREATE TABLE app.invoice_files (
  file_id    INT IDENTITY PRIMARY KEY,
  invoice_id INT NOT NULL REFERENCES app.invoices,
  blob_uri   NVARCHAR(500) NOT NULL
);

CREATE TABLE app.match_results (
  match_id         INT IDENTITY PRIMARY KEY,
  invoice_id       INT NOT NULL REFERENCES app.invoices,
  outcome          NVARCHAR(20) NOT NULL CHECK (outcome IN ('auto_approve','hold','block','human_review')),
  severity         NVARCHAR(10) NULL CHECK (severity IN ('minor','major','critical','review')), -- worst finding; NULL = clean
  expected_payable DECIMAL(18,2) NOT NULL,
  invoiced         DECIMAL(18,2) NOT NULL,
  overbilled       DECIMAL(18,2) NOT NULL,
  run_at           DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE app.discrepancies (
  discrepancy_id INT IDENTITY PRIMARY KEY,
  match_id       INT NOT NULL REFERENCES app.match_results,
  check_type     NVARCHAR(40) NOT NULL,            -- CheckType in web/src/lib/match.ts
  severity       NVARCHAR(10) NOT NULL CHECK (severity IN ('minor','major','critical','review')),
  item_code      NVARCHAR(30) NULL,
  expected       NVARCHAR(100) NULL,
  actual         NVARCHAR(100) NULL,
  message        NVARCHAR(500) NOT NULL
);

CREATE TABLE app.approvals (
  approval_id INT IDENTITY PRIMARY KEY,
  invoice_id  INT NOT NULL REFERENCES app.invoices,
  decided_by  INT NOT NULL REFERENCES app.app_users,
  decision    NVARCHAR(10) NOT NULL CHECK (decision IN ('approve','hold','reject','override')),
  reason      NVARCHAR(1000) NULL,
  decided_at  DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT ck_approvals_override_reason CHECK (decision <> 'override' OR LEN(ISNULL(reason, '')) >= 10)  -- overrides need a written reason (ISNULL: a NULL would make the CHECK pass)
);

-- Written by /api/health to prove the app can reach SQL (and to time DR failover)
CREATE TABLE app.ops_heartbeat (
  id         INT IDENTITY PRIMARY KEY,
  written_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
