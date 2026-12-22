import type { PgBoss } from "pg-boss";
import QRCode from "qrcode";
import { pool } from "./db.ts";
import { gateway } from "./gateway.ts";
import { type InvoiceRow, loadItems, shopOf } from "./invoices.ts";
import { pdfReady } from "./metrics.ts";
import { renderInvoicePdf } from "./pdf.ts";
import { publicUrl } from "./public.ts";
import { pdfKey, storage } from "./storage.ts";

// Every job is safe to run twice: the queue retries after crashes and timeouts.

export async function makePdf(invoiceId: string): Promise<void> {
  try {
    const { rows } = await pool.query<InvoiceRow>("SELECT * FROM invoices WHERE id = $1", [invoiceId]);
    const r = rows[0]!;
    const pdf = await renderInvoicePdf({
      shop: shopOf(r),
      number: r.number,
      createdAt: r.created_at,
      customerName: r.customer_name,
      customerPhone: r.customer_phone,
      items: await loadItems(pool, invoiceId),
      subtotalPaise: r.subtotal,
      taxPaise: r.tax,
      totalPaise: r.total,
      publicUrl: publicUrl(r.public_token),
    });
    await storage.put(pdfKey(r.business_id, invoiceId), pdf);
    const done = await pool.query(
      `UPDATE invoices SET pdf_status = 'READY', pdf_ready_at = now() WHERE id = $1 AND pdf_status <> 'READY'
       RETURNING extract(epoch FROM now() - created_at)::float8 AS seconds`,
      [invoiceId],
    );
    if (done.rows[0]) pdfReady.observe(done.rows[0].seconds);
  } catch (err) {
    await pool.query("UPDATE invoices SET pdf_status = 'RETRYING' WHERE id = $1 AND pdf_status = 'PREPARING'", [
      invoiceId,
    ]);
    throw err;
  }
}

export async function makeQr(invoiceId: string): Promise<void> {
  const { rows } = await pool.query<InvoiceRow>("SELECT * FROM invoices WHERE id = $1", [invoiceId]);
  const orderId = await gateway.createOrder(invoiceId, rows[0]!.total);
  const svg = await QRCode.toString(gateway.payUrl(orderId), { type: "svg", margin: 1 });
  await pool.query(
    `UPDATE invoices SET gateway_order_id = $2, qr_svg = $3, qr_status = 'READY',
       next_payment_check_at = CASE WHEN payment_status = 'UNPAID' THEN now() + interval '1 minute' END
     WHERE id = $1`,
    [invoiceId, orderId, svg],
  );
}

/** Fake WhatsApp send. Automatic receipts cost money per message, so only paid plans get them. */
export async function sendReceipt(invoiceId: string): Promise<void> {
  const { rows } = await pool.query(
    `UPDATE invoices i SET receipt_sent_at = now() FROM businesses b
     WHERE i.id = $1 AND b.id = i.business_id AND b.plan = 'PAID'
       AND i.payment_status = 'PAID' AND i.receipt_sent_at IS NULL
     RETURNING i.number`,
    [invoiceId],
  );
  if (rows[0]) console.log(`[fake WhatsApp] receipt sent for invoice ${rows[0].number}`);
}

/** Requeues invoices whose jobs ran out of retries, at most once an hour each. */
export async function requeueUnfinished(boss: PgBoss): Promise<void> {
  const { rows } = await pool.query<InvoiceRow>(
    `SELECT * FROM invoices WHERE (pdf_status <> 'READY' OR qr_status <> 'READY')
       AND created_at < now() - interval '1 hour' ORDER BY created_at LIMIT 500`,
  );
  for (const r of rows) {
    const job = { invoiceId: r.id };
    const options = { singletonKey: r.id, singletonSeconds: 3600 };
    if (r.pdf_status !== "READY") await boss.send("pdf", job, options);
    if (r.qr_status !== "READY") await boss.send("qr", job, options);
  }
}
