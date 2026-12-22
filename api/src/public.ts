import type { FastifyInstance } from "fastify";
import type { PublicInvoice } from "./types.ts";
import { config } from "./config.ts";
import { pool } from "./db.ts";
import { AppError } from "./errors.ts";
import { gateway } from "./gateway.ts";
import type { RateLimits } from "./rate-limit.ts";
import { type InvoiceRow, loadItems, shopOf } from "./invoices.ts";
import { pdfKey, storage } from "./storage.ts";

export const publicUrl = (token: string) => `${config.webUrl}/i/${token}`;

async function findByToken(params: unknown): Promise<InvoiceRow> {
  const { rows } = await pool.query<InvoiceRow>("SELECT * FROM invoices WHERE public_token = $1", [
    (params as { token: string }).token,
  ]);
  if (!rows[0]) throw new AppError(404, "not_found", "Invoice not found");
  return rows[0];
}

export function publicRoutes(app: FastifyInstance, limits: RateLimits): void {
  app.get("/public/:token", async (req): Promise<PublicInvoice> => {
    await limits.hit("publicIp", req.ip);
    const r = await findByToken(req.params);
    return {
      shop: shopOf(r),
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
    await limits.hit("publicIp", req.ip);
    const r = await findByToken(req.params);
    if (r.pdf_status !== "READY") throw new AppError(409, "not_ready", "The PDF is still being prepared");
    return reply
      .type("application/pdf")
      .header("content-disposition", `inline; filename="invoice-${r.number.replace("/", "-")}.pdf"`)
      .send(await storage.get(pdfKey(r.business_id, r.id)));
  });
}
