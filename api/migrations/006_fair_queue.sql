-- Counts a shop's waiting invoices on every create, to set its place in the queue.
CREATE INDEX invoices_waiting ON invoices (business_id) WHERE pdf_status <> 'READY' OR qr_status <> 'READY';
