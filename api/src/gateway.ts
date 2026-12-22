import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { FastifyInstance } from "fastify";
import type { FakeOrder, PaymentWebhook } from "./types.ts";
import { z } from "zod";
import { config } from "./config.ts";
import { pool } from "./db.ts";
import { AppError } from "./errors.ts";

export const SIGNATURE_HEADER = "x-gateway-signature";
export type GatewayPayment = Omit<PaymentWebhook, "event">;

interface OrderRow {
  order_id: string;
  amount: number;
  payment_id: string | null;
  method: string | null;
}

const newId = (prefix: string) => `${prefix}_${randomBytes(9).toString("base64url")}`;
const sign = (body: string | Buffer) => createHmac("sha256", config.webhookSecret).update(body).digest();

/** What the app needs from a payment provider. A real one replaces these four functions. */
export const gateway = {
  /** Returns the same order when called again for the same invoice. */
  async createOrder(invoiceId: string, amountPaise: number): Promise<string> {
    if (config.simulatedNetworkMs) await sleep(config.simulatedNetworkMs);
    const { rows } = await pool.query(
      `INSERT INTO fake_gateway.orders (order_id, receipt, amount) VALUES ($1, $2, $3)
       ON CONFLICT (receipt) DO UPDATE SET receipt = excluded.receipt RETURNING order_id`,
      [newId("order"), invoiceId, amountPaise],
    );
    return rows[0].order_id;
  },

  payUrl: (orderId: string) => `${config.webUrl}/gateway/${orderId}`,

  /** The captured payment for an order, or null if nobody has paid. */
  async findPayment(orderId: string): Promise<GatewayPayment | null> {
    const order = await findOrder(orderId);
    if (!order?.payment_id) return null;
    return { orderId, paymentId: order.payment_id, amountPaise: order.amount, method: order.method! };
  },

  verifySignature(body: Buffer, signature: unknown): boolean {
    if (typeof signature !== "string") return false;
    const given = Buffer.from(signature, "hex");
    const expected = sign(body);
    return given.length === expected.length && timingSafeEqual(given, expected);
  },
};

async function findOrder(orderId: string): Promise<OrderRow | undefined> {
  const { rows } = await pool.query<OrderRow>("SELECT * FROM fake_gateway.orders WHERE order_id = $1", [orderId]);
  return rows[0];
}

const toFakeOrder = (o: OrderRow): FakeOrder => ({
  orderId: o.order_id,
  amountPaise: o.amount,
  status: o.payment_id ? "PAID" : "CREATED",
});

/** The provider's side of the demo: a checkout that signs and sends webhooks. */
export function fakeGatewayRoutes(app: FastifyInstance): void {
  const params = z.object({ orderId: z.string() });

  app.get("/fake-gateway/orders/:orderId", async (req): Promise<FakeOrder> => {
    const order = await findOrder(params.parse(req.params).orderId);
    if (!order) throw new AppError(404, "not_found", "Payment link not found");
    return toFakeOrder(order);
  });

  app.post("/fake-gateway/orders/:orderId/pay", async (req): Promise<FakeOrder> => {
    const { orderId } = params.parse(req.params);
    const { dropWebhook } = z.object({ dropWebhook: z.boolean().default(false) }).parse(req.body ?? {});
    const { rows } = await pool.query<OrderRow>(
      `UPDATE fake_gateway.orders SET payment_id = coalesce(payment_id, $2), method = 'upi'
       WHERE order_id = $1 RETURNING *`,
      [orderId, newId("pay")],
    );
    const order = rows[0];
    if (!order) throw new AppError(404, "not_found", "Payment link not found");
    if (!dropWebhook) {
      const payload: PaymentWebhook = {
        event: "payment.captured",
        orderId,
        paymentId: order.payment_id!,
        amountPaise: order.amount,
        method: order.method!,
      };
      await sendWebhook(payload).catch((err) => req.log.warn(err, "Webhook not delivered; the recheck job will recover it"));
    }
    return toFakeOrder(order);
  });
}

/** Signs and sends any event, as a real provider would. `raw` sends a string exactly as given. */
export async function sendWebhook(payload: object | string, raw = false): Promise<Response> {
  const body = raw ? String(payload) : JSON.stringify(payload);
  return fetch(`${config.apiUrl}/webhooks/payment`, {
    method: "POST",
    headers: { "content-type": "application/json", [SIGNATURE_HEADER]: sign(body).toString("hex") },
    body,
    signal: AbortSignal.timeout(10_000),
  });
}
