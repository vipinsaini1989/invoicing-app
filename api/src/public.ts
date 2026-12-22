import type { FastifyInstance } from "fastify";
import type { PublicInvoice } from "./types.ts";
import { config } from "./config.ts";
import { pool } from "./db.ts";
import { AppError } from "./errors.ts";
import { gateway } from "./gateway.ts";
import { type InvoiceRow, loadItems } from "./invoices.ts";
import { pdfKey, storage } from "./storage.ts";

type Row = InvoiceRow & {
  shop_name: string;
  shop_phone: string;
  shop_gstin: string | null;
  shop_address: string | null;
};

export const publicUrl = (token: string) => `${config.webUrl}/i/${token}`;

async function findByToken(params: unknown): Promise<Row> {
  const { rows } = await pool.query<Row>(
    `SELECT i.*, b.name AS shop_name, b.phone AS shop_phone, b.gstin AS shop_gstin, b.address AS shop_address
     FROM invoices i JOIN businesses b ON b.id = i.business_id WHERE i.public_token = $1`,
    [(params as { token: string }).token],
  );
  if (!rows[0]) throw new AppError(404, "not_found", "Invoice not found");
  return rows[0];
}

export function publicRoutes(app: FastifyInstance): void {
  app.get("/public/:token", async (req): Promise<PublicInvoice> => {
    const r = await findByToken(req.params);
    return {
      shop: { name: r.shop_name, phone: r.shop_phone, gstin: r.shop_gstin, address: r.shop_address },
      number: r.number,
      createdAt: r.created_at.toISOString(),
      customerName: r.customer_name,
      items: await loadItems(pool, r.id),
      subtotalPaise: r.subtotal,
      taxPaise: r.tax,
      totalPaise: r.total,
      paymentStatus: r.payment_status,
      paidVia: r.paid_via,
      paidAt: r.paid_at?.toISOString() ?? null,
      pdfStatus: r.pdf_status,
      payUrl: r.gateway_order_id && r.payment_status === "UNPAID" ? gateway.payUrl(r.gateway_order_id) : null,
    };
  });

  app.get("/public/:token/pdf", async (req, reply) => {
    const r = await findByToken(req.params);
    if (r.pdf_status !== "READY") throw new AppError(409, "not_ready", "The PDF is still being prepared");
    return reply
      .type("application/pdf")
      .header("content-disposition", `inline; filename="invoice-${r.number.replace("/", "-")}.pdf"`)
      .send(await storage.get(pdfKey(r.business_id, r.id)));
  });
}
