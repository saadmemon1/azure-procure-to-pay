-- 003: fulfilment. PO -> delivery challan (vendor) -> goods received note (warehouse).
CREATE TABLE app.purchase_orders (
  po_id             INT IDENTITY PRIMARY KEY,
  po_number         NVARCHAR(30) NOT NULL UNIQUE,  -- PO-2026-0155
  award_id          INT NULL REFERENCES app.awards, -- NULL only for seeded historical POs
  vendor_id         INT NOT NULL REFERENCES app.vendors,
  delivery_deadline DATE NOT NULL,
  payment_terms     NVARCHAR(100) NOT NULL,
  status            NVARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open','partially_received','received','closed'))
);

CREATE TABLE app.po_lines (
  po_line_id INT IDENTITY PRIMARY KEY,
  po_id      INT NOT NULL REFERENCES app.purchase_orders,
  item_code  NVARCHAR(30) NOT NULL REFERENCES app.items,
  quantity   DECIMAL(18,2) NOT NULL CHECK (quantity > 0),
  unit_price DECIMAL(18,2) NOT NULL CHECK (unit_price >= 0),
  CONSTRAINT uq_po_lines_item UNIQUE (po_id, item_code)   -- lines match by item code
);

CREATE TABLE app.delivery_challans (
  dc_id          INT IDENTITY PRIMARY KEY,
  dc_number      NVARCHAR(30) NOT NULL,          -- vendor's number, e.g. DC-KPP-4410
  po_id          INT NOT NULL REFERENCES app.purchase_orders,
  delivered_on   DATE NOT NULL,
  attachment_uri NVARCHAR(500) NULL              -- scanned challan in Blob
);

CREATE TABLE app.dc_lines (
  dc_id         INT NOT NULL REFERENCES app.delivery_challans,
  po_line_id    INT NOT NULL REFERENCES app.po_lines,
  qty_delivered DECIMAL(18,2) NOT NULL CHECK (qty_delivered >= 0),
  CONSTRAINT pk_dc_lines PRIMARY KEY (dc_id, po_line_id)
);

CREATE TABLE app.grns (
  grn_id      INT IDENTITY PRIMARY KEY,
  grn_number  NVARCHAR(30) NOT NULL UNIQUE,      -- GRN-2026-0219
  po_id       INT NOT NULL REFERENCES app.purchase_orders,
  dc_id       INT NULL REFERENCES app.delivery_challans,
  received_by INT NOT NULL REFERENCES app.app_users,
  received_on DATE NOT NULL
);

CREATE TABLE app.grn_lines (
  grn_id       INT NOT NULL REFERENCES app.grns,
  po_line_id   INT NOT NULL REFERENCES app.po_lines,
  qty_received DECIMAL(18,2) NOT NULL CHECK (qty_received >= 0),
  qty_accepted DECIMAL(18,2) NOT NULL CHECK (qty_accepted >= 0),
  qty_rejected DECIMAL(18,2) NOT NULL CHECK (qty_rejected >= 0),
  CONSTRAINT pk_grn_lines PRIMARY KEY (grn_id, po_line_id),
  CONSTRAINT ck_grn_lines_sum CHECK (qty_accepted + qty_rejected = qty_received)  -- the DB enforces the rule too
);
GO
