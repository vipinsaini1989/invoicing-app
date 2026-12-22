-- An invoice shows the seller as it was on the day of issue, so later shop edits must not reach it.
ALTER TABLE invoices
  ADD COLUMN shop_name text,
  ADD COLUMN shop_phone text,
  ADD COLUMN shop_gstin text,
  ADD COLUMN shop_address text;

-- Older invoices never stored this; the shop's current details are the best we have.
UPDATE invoices i
SET shop_name = b.name, shop_phone = b.phone, shop_gstin = b.gstin, shop_address = b.address
FROM businesses b WHERE b.id = i.business_id;

ALTER TABLE invoices ALTER COLUMN shop_name SET NOT NULL, ALTER COLUMN shop_phone SET NOT NULL;
