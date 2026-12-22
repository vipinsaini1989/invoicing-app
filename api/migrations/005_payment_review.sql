-- Money that arrived but did not settle its invoice. A person decides: refund it or fix the invoice.
ALTER TABLE payments ADD COLUMN review_reason text CHECK (review_reason IN ('WRONG_AMOUNT', 'ALREADY_PAID'));

-- Until now a second payment was saved but only logged.
UPDATE payments p SET review_reason = 'ALREADY_PAID'
FROM (SELECT id, row_number() OVER (PARTITION BY invoice_id ORDER BY created_at, id) AS n FROM payments) o
WHERE o.id = p.id AND o.n > 1 AND p.gateway_payment_id IS NOT NULL;

CREATE INDEX payments_review ON payments (created_at) WHERE review_reason IS NOT NULL;
