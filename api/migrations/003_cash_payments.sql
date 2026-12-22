-- ONLINE is confirmed by the gateway; CASH is the shop owner's word. Never mix the two up.
ALTER TABLE invoices ADD COLUMN paid_via text CHECK (paid_via IN ('ONLINE', 'CASH'));
UPDATE invoices SET paid_via = 'ONLINE' WHERE payment_status = 'PAID';
ALTER TABLE invoices ADD CONSTRAINT invoices_paid_via_matches CHECK ((payment_status = 'PAID') = (paid_via IS NOT NULL));

ALTER TABLE payments ALTER COLUMN gateway_payment_id DROP NOT NULL;
ALTER TABLE payments ADD CONSTRAINT payments_source CHECK ((method = 'cash') = (gateway_payment_id IS NULL));
CREATE UNIQUE INDEX payments_one_cash_per_invoice ON payments (invoice_id) WHERE method = 'cash';
