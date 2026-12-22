import type { FastifyInstance } from "fastify";
import type { PgBoss } from "pg-boss";
import type { Invoice, PaidVia, WebhookResponse } from "./types.ts";
import type pg from "pg";
import { z } from "zod";
import { requireBusiness } from "./auth.ts";
import { pool, transaction } from "./db.ts";
import { AppError } from "./errors.ts";
import { gateway, type GatewayPayment, SIGNATURE_HEADER } from "./gateway.ts";
import { loadInvoice } from "./invoices.ts";
import { enqueue } from "./queue.ts";

/** The only place an invoice becomes PAID. */
async function markPaid(boss: PgBoss, tx: pg.PoolClient, invoiceId: string, paidVia: PaidVia): Promise<void> {
  await tx.query(
    `UPDATE invoices SET payment_status = 'PAID', paid_via = $2, paid_at = now(), next_payment_check_at = NULL
     WHERE id = $1`,
    [invoiceId, paidVia],
  );
  await enqueue(boss, tx, "receipt", invoiceId);
}

/** Records a payment the gateway confirmed. Used by the webhook and the recheck job. */
export async function recordPayment(boss: PgBoss, payment: GatewayPayment): Promise<WebhookResponse["status"]> {
  return transaction(async (tx) => {
    const { rows } = await tx.query(
      "SELECT id, total, payment_status FROM invoices WHERE gateway_order_id = $1 FOR UPDATE",
      [payment.orderId],
    );
    const invoice = rows[0];
    if (!invoice) throw new AppError(404, "not_found", "Unknown order");
    // Real money arrived, so it is always saved, even when it cannot settle the invoice.
    const reviewReason =
      invoice.payment_status === "PAID" ? "ALREADY_PAID" : invoice.total !== payment.amountPaise ? "WRONG_AMOUNT" : null;
    const inserted = await tx.query(
      `INSERT INTO payments (invoice_id, gateway_payment_id, amount, method, review_reason) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (gateway_payment_id) DO NOTHING`,
      [invoice.id, payment.paymentId, payment.amountPaise, payment.method, reviewReason],
    );
    if (inserted.rowCount === 0) return "duplicate";
    if (reviewReason) {
      console.error(`Payment ${payment.paymentId} on invoice ${invoice.id} needs review: ${reviewReason}`);
      return "needs_review";
    }
    await markPaid(boss, tx, invoice.id, "ONLINE");
    return "recorded";
  });
}

/** Records the full amount as cash, on the owner's word. Does nothing if the invoice is already paid. */
async function recordCash(boss: PgBoss, invoiceId: string): Promise<void> {
  await transaction(async (tx) => {
    // The lock makes a double tap, or a webhook arriving at the same moment, wait its turn.
    const { rows } = await tx.query("SELECT total, payment_status FROM invoices WHERE id = $1 FOR UPDATE", [invoiceId]);
    if (rows[0].payment_status === "PAID") return;
    await tx.query("INSERT INTO payments (invoice_id, amount, method) VALUES ($1, $2, 'cash')", [invoiceId, rows[0].total]);
    await markPaid(boss, tx, invoiceId, "CASH");
  });
}

const webhookSchema = z.object({
  event: z.literal("payment.captured"),
  orderId: z.string(),
  paymentId: z.string().min(1),
  amountPaise: z.number().int(),
  method: z.string(),
});

const eventSchema = z.object({ event: z.string() });

function parseJson(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw new AppError(400, "invalid_request", "Body is not valid JSON");
  }
}

export function paymentRoutes(app: FastifyInstance, boss: PgBoss): void {
  app.post("/invoices/:id/cash", async (req): Promise<Invoice> => {
    const business = await requireBusiness(req);
    const { id } = await loadInvoice(business.id, (req.params as { id: string }).id);
    await recordCash(boss, id);
    return loadInvoice(business.id, id);
  });

  app.register(async (scope) => {
    // The signature covers the exact bytes sent, so keep the body unparsed.
    scope.removeContentTypeParser("application/json");
    scope.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => done(null, body));

    scope.post("/webhooks/payment", async (req): Promise<WebhookResponse> => {
      const body = req.body;
      if (!Buffer.isBuffer(body) || !gateway.verifySignature(body, req.headers[SIGNATURE_HEADER])) {
        throw new AppError(401, "bad_signature", "Bad signature");
      }
      const event = parseJson(body);
      // Gateways send many event types and retry anything but a 2xx, so accept the ones we don't use.
      if (eventSchema.parse(event).event !== "payment.captured") return { status: "ignored" };
      return { status: await recordPayment(boss, webhookSchema.parse(event)) };
    });
  });
}

/**
 * Recovers missed webhooks by asking the gateway about unpaid orders, often at first
 * and less as they age. Returns how many payments it recovered.
 */
export async function recheckPayments(boss: PgBoss): Promise<number> {
  let recovered = 0;
  for (let batch = 0; batch < 20; batch++) {
    // Moving next_payment_check_at first means a crash or gateway error just waits for the next turn.
    const { rows } = await pool.query<{ gateway_order_id: string }>(
      `UPDATE invoices SET next_payment_check_at = now() + CASE
           WHEN created_at > now() - interval '10 minutes' THEN interval '1 minute'
           WHEN created_at > now() - interval '1 hour' THEN interval '10 minutes'
           WHEN created_at > now() - interval '1 day' THEN interval '1 hour'
           WHEN created_at > now() - interval '30 days' THEN interval '1 day'
           ELSE interval '7 days' END
       WHERE id IN (
         SELECT id FROM invoices
         WHERE payment_status = 'UNPAID' AND next_payment_check_at <= now()
         ORDER BY next_payment_check_at LIMIT 200 FOR UPDATE SKIP LOCKED
       ) RETURNING gateway_order_id`,
    );
    if (rows.length === 0) break;
    for (let i = 0; i < rows.length; i += 10) {
      await Promise.all(
        rows.slice(i, i + 10).map(async ({ gateway_order_id }) => {
          try {
            const payment = await gateway.findPayment(gateway_order_id);
            if (payment && (await recordPayment(boss, payment)) === "recorded") recovered++;
          } catch (err) {
            console.error(`Recheck failed for ${gateway_order_id}:`, (err as Error).message);
          }
        }),
      );
    }
  }
  return recovered;
}
