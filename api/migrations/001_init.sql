CREATE TABLE businesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  phone text NOT NULL UNIQUE,
  gstin text,
  address text,
  tax_rate_percent numeric(5,2) NOT NULL DEFAULT 18,
  plan text NOT NULL DEFAULT 'FREE' CHECK (plan IN ('FREE', 'PAID')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES businesses(id),
  expires_at timestamptz NOT NULL
);

CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  name text NOT NULL,
  phone text NOT NULL,
  last_used_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, phone, name)
);

-- One row per shop per financial year; numbers restart each April.
CREATE TABLE invoice_counters (
  business_id uuid NOT NULL REFERENCES businesses(id),
  financial_year text NOT NULL,
  last_number integer NOT NULL,
  PRIMARY KEY (business_id, financial_year)
);

CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  business_id uuid NOT NULL REFERENCES businesses(id),
  customer_id uuid NOT NULL REFERENCES customers(id),
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  number text NOT NULL,
  subtotal bigint NOT NULL,
  tax bigint NOT NULL,
  total bigint NOT NULL CHECK (total > 0),
  payment_status text NOT NULL DEFAULT 'UNPAID' CHECK (payment_status IN ('UNPAID', 'PAID')),
  paid_at timestamptz,
  pdf_status text NOT NULL DEFAULT 'PREPARING' CHECK (pdf_status IN ('PREPARING', 'RETRYING', 'READY')),
  pdf_ready_at timestamptz,
  qr_status text NOT NULL DEFAULT 'PREPARING' CHECK (qr_status IN ('PREPARING', 'READY')),
  qr_svg text,
  gateway_order_id text UNIQUE,
  public_token text NOT NULL UNIQUE,
  idempotency_key text NOT NULL,
  next_payment_check_at timestamptz,
  receipt_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, number),
  UNIQUE (business_id, idempotency_key)
);
CREATE INDEX invoices_list ON invoices (business_id, seq DESC);
CREATE INDEX invoices_monthly_usage ON invoices (business_id, created_at);
CREATE INDEX invoices_unpaid ON invoices (business_id) INCLUDE (total) WHERE payment_status = 'UNPAID';
CREATE INDEX invoices_payment_check ON invoices (next_payment_check_at)
  WHERE payment_status = 'UNPAID' AND next_payment_check_at IS NOT NULL;
CREATE INDEX invoices_unfinished ON invoices (created_at)
  WHERE pdf_status <> 'READY' OR qr_status <> 'READY';

CREATE TABLE invoice_items (
  invoice_id uuid NOT NULL REFERENCES invoices(id),
  position integer NOT NULL,
  name text NOT NULL,
  qty numeric(12,3) NOT NULL,
  price bigint NOT NULL,
  tax_rate_percent numeric(5,2) NOT NULL,
  amount bigint NOT NULL,
  tax bigint NOT NULL,
  PRIMARY KEY (invoice_id, position)
);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES invoices(id),
  gateway_payment_id text NOT NULL UNIQUE,
  amount bigint NOT NULL,
  method text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_invoice ON payments (invoice_id);
