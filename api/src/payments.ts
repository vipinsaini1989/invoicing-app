import type { FastifyInstance } from "fastify";
import type { PgBoss } from "pg-boss";
import { SIGNATURE_HEADER, type WebhookResponse } from "@invoicing/shared";
import { z } from "zod";
import { pool, transaction } from "./db.ts";
import { AppError } from "./errors.ts";
import { gateway, type GatewayPayment } from "./gateway.ts";
import { enqueue } from "./queue.ts";

/** The only place an invoice becomes PAID. Used by the webhook and the recheck job. */
export async function recordPayment(boss: PgBoss, payment: GatewayPayment): Promise<WebhookResponse["status"]> {
  return transaction(async (tx) => {
    const { rows } = await tx.query(
      "SELECT id, total, payment_status FROM invoices WHERE gateway_order_id = $1 FOR UPDATE",
      [payment.orderId],
    );
    const invoice = rows[0];
    if (!invoice) throw new AppError(404, "not_found", "Unknown order");
    if (invoice.total !== payment.amountPaise) {
      console.error(`Amount mismatch on ${payment.orderId}: got ${payment.amountPaise}, expected ${invoice.total}`);
      throw new AppError(422, "amount_mismatch", "Amount does not match the invoice");
    }
    const inserted = await tx.query(
      `INSERT INTO payments (invoice_id, gateway_payment_id, amount, method) VALUES ($1, $2, $3, $4)
       ON CONFLICT (gateway_payment_id) DO NOTHING`,
      [invoice.id, payment.paymentId, payment.amountPaise, payment.method],
    );
    if (inserted.rowCount === 0) return "duplicate";
    if (invoice.payment_status === "PAID") {
      // Real money arrived twice: keep the record so it can be refunded.
      console.error(`Invoice ${invoice.id} received a second payment ${payment.paymentId}`);
      return "recorded";
    }
    await tx.query(
      "UPDATE invoices SET payment_status = 'PAID', paid_at = now(), next_payment_check_at = NULL WHERE id = $1",
      [invoice.id],
    );
    await enqueue(boss, tx, "receipt", invoice.id);
    return "recorded";
  });
}

const webhookSchema = z.object({
  event: z.literal("payment.captured"),
  orderId: z.string(),
  paymentId: z.string().min(1),
  amountPaise: z.number().int(),
  method: z.string(),
});

export function webhookRoutes(app: FastifyInstance, boss: PgBoss): void {
  app.register(async (scope) => {
    // The signature covers the exact bytes sent, so keep the body unparsed.
    scope.removeContentTypeParser("application/json");
    scope.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => done(null, body));

    scope.post("/webhooks/payment", async (req): Promise<WebhookResponse> => {
      const body = req.body;
      if (!Buffer.isBuffer(body) || !gateway.verifySignature(body, req.headers[SIGNATURE_HEADER])) {
        throw new AppError(401, "bad_signature", "Bad signature");
      }
      return { status: await recordPayment(boss, webhookSchema.parse(JSON.parse(body.toString("utf8")))) };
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
