import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { PgBoss } from "pg-boss";
import { calculateTotals, effectiveTaxRate, LIMITS } from "./totals.ts";
import type {
  Business,
  CreateInvoiceRequest,
  Invoice,
  InvoiceItem,
  InvoiceSummary,
  ListInvoicesResponse,
  PublicInvoice,
  SuggestionsResponse,
} from "./types.ts";
import { z } from "zod";
import { invoicesThisMonth, phoneSchema, requireBusiness } from "./auth.ts";
import { config } from "./config.ts";
import { type Db, pool, transaction } from "./db.ts";
import { AppError } from "./errors.ts";
import { enqueue } from "./queue.ts";
import type { RateLimits } from "./rate-limit.ts";

const createSchema = z.object({
  idempotencyKey: z.string().min(8).max(100),
  customer: z.object({ name: z.string().trim().min(1).max(100), phone: phoneSchema }),
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        qty: z
          .number()
          .positive()
          .max(LIMITS.maxQty)
          .refine((q) => Math.abs(q * 1000 - Math.round(q * 1000)) < 1e-6, "Use at most 3 decimals"),
        pricePaise: z.number().int().min(0).max(LIMITS.maxPricePaise),
      }),
    )
    .min(1)
    .max(LIMITS.maxItems),
}) satisfies z.ZodType<CreateInvoiceRequest>;

export interface InvoiceRow {
  id: string;
  seq: number;
  business_id: string;
  shop_name: string;
  shop_phone: string;
  shop_gstin: string | null;
  shop_address: string | null;
  customer_name: string;
  customer_phone: string;
  number: string;
  subtotal: number;
  tax: number;
  total: number;
  payment_status: Invoice["paymentStatus"];
  paid_via: Invoice["paidVia"];
  paid_at: Date | null;
  pdf_status: Invoice["pdfStatus"];
  qr_status: Invoice["qrStatus"];
  qr_svg: string | null;
  gateway_order_id: string | null;
  public_token: string;
  created_at: Date;
}

/** The seller as it was when the invoice was issued. Never read this from businesses. */
export const shopOf = (r: InvoiceRow): PublicInvoice["shop"] => ({
  name: r.shop_name,
  phone: r.shop_phone,
  gstin: r.shop_gstin,
  address: r.shop_address,
});

const toSummary = (r: InvoiceRow): InvoiceSummary => ({
  id: r.id,
  number: r.number,
  createdAt: r.created_at.toISOString(),
  customerName: r.customer_name,
  totalPaise: r.total,
  paymentStatus: r.payment_status,
  paidVia: r.paid_via,
  pdfStatus: r.pdf_status,
});

const toInvoice = (r: InvoiceRow, items: InvoiceItem[]): Invoice => ({
  ...toSummary(r),
  customerPhone: r.customer_phone,
  items,
  subtotalPaise: r.subtotal,
  taxPaise: r.tax,
  paidAt: r.paid_at?.toISOString() ?? null,
  qrStatus: r.qr_status,
  qrSvg: r.qr_svg,
  publicToken: r.public_token,
});

/** Loads one of the shop's own invoices; anything else, malformed ids included, is a 404. */
export async function loadInvoice(businessId: string, id: string): Promise<Invoice> {
  const { rows } = await pool.query<InvoiceRow>("SELECT * FROM invoices WHERE id = $1 AND business_id = $2", [
    z.uuid().safeParse(id).data ?? null,
    businessId,
  ]);
  if (!rows[0]) throw new AppError(404, "not_found", "Invoice not found");
  return toInvoice(rows[0], await loadItems(pool, rows[0].id));
}

export async function loadItems(db: Db, invoiceId: string): Promise<InvoiceItem[]> {
  const { rows } = await db.query("SELECT * FROM invoice_items WHERE invoice_id = $1 ORDER BY position", [invoiceId]);
  return rows.map((r) => ({
    name: r.name,
    qty: r.qty,
    pricePaise: r.price,
    taxRatePercent: r.tax_rate_percent,
    amountPaise: r.amount,
    taxPaise: r.tax,
  }));
}

/** Indian financial year (April to March), e.g. "26-27". */
export function financialYear(date: Date): string {
  const ist = new Date(date.getTime() + 5.5 * 3600_000);
  const start = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  return `${String(start % 100).padStart(2, "0")}-${String((start + 1) % 100).padStart(2, "0")}`;
}

// Half the pool, so lists, customer pages and webhooks always find a free connection.
const MAX_CREATES = Math.floor(config.dbPoolSize / 2);
let activeCreates = 0;
const waitingCreates: (() => void)[] = [];

async function withCreateSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeCreates < MAX_CREATES) activeCreates++;
  else await new Promise<void>((resolve) => waitingCreates.push(resolve));
  try {
    return await fn();
  } finally {
    // Hand the slot straight to the next in line, or free it.
    const next = waitingCreates.shift();
    if (next) next();
    else activeCreates--;
  }
}

const lastCreate = new Map<string, Promise<unknown>>();

/**
 * Runs one create at a time per shop in this process. The row lock already does this in the
 * database, but waiting there holds a connection, so one shop's burst would stall every other shop.
 */
function inShopOrder<T>(businessId: string, fn: () => Promise<T>): Promise<T> {
  const run = (lastCreate.get(businessId) ?? Promise.resolve()).then(() => withCreateSlot(fn));
  const settled = run.catch(() => {}).then(() => {
    if (lastCreate.get(businessId) === settled) lastCreate.delete(businessId);
  });
  lastCreate.set(businessId, settled);
  return run;
}

export async function createInvoice(
  boss: PgBoss,
  business: Business,
  input: CreateInvoiceRequest,
): Promise<{ invoice: Invoice; created: boolean }> {
  const totals = calculateTotals(input.items, effectiveTaxRate(business));
  if (totals.totalPaise <= 0) throw new AppError(400, "invalid_request", "Total must be more than zero");

  return inShopOrder(business.id, () => transaction(async (tx) => {
    // One create at a time per shop: makes the key check and number allocation exact.
    await tx.query("SELECT 1 FROM businesses WHERE id = $1 FOR UPDATE", [business.id]);

    const existing = await tx.query<InvoiceRow>(
      "SELECT * FROM invoices WHERE business_id = $1 AND idempotency_key = $2",
      [business.id, input.idempotencyKey],
    );
    if (existing.rows[0]) {
      const row = existing.rows[0];
      return { invoice: toInvoice(row, await loadItems(tx, row.id)), created: false };
    }

    // Blocks only new invoices; lists, old invoices and customer links keep working.
    if (business.plan === "FREE" && (await invoicesThisMonth(tx, business.id)) >= config.freeMonthlyInvoices) {
      throw new AppError(
        403,
        "free_limit_reached",
        `You have used all ${config.freeMonthlyInvoices} free invoices this month. Your existing invoices are still available.`,
      );
    }

    // Shops take turns: a shop's first waiting invoice gets priority 0, its hundredth -99. So one shop's
    // bulk upload can't hold up the others, and no worker sits idle as it would with a limit per shop.
    const waiting = await tx.query(
      "SELECT count(*) AS n FROM invoices WHERE business_id = $1 AND (pdf_status <> 'READY' OR qr_status <> 'READY')",
      [business.id],
    );
    const priority = -waiting.rows[0].n;

    const fy = financialYear(new Date());
    const counter = await tx.query(
      `INSERT INTO invoice_counters VALUES ($1, $2, 1)
       ON CONFLICT (business_id, financial_year) DO UPDATE SET last_number = invoice_counters.last_number + 1
       RETURNING last_number`,
      [business.id, fy],
    );
    const number = `${fy}/${String(counter.rows[0].last_number).padStart(4, "0")}`;

    const { rows } = await tx.query<InvoiceRow>(
      `WITH customer AS (
         INSERT INTO customers (business_id, name, phone) VALUES ($1, $2, $3)
         ON CONFLICT (business_id, phone, name) DO UPDATE SET last_used_at = now()
         RETURNING id
       )
       INSERT INTO invoices (business_id, customer_id, customer_name, customer_phone, number,
                             subtotal, tax, total, public_token, idempotency_key,
                             shop_name, shop_phone, shop_gstin, shop_address)
       SELECT $1, id, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13 FROM customer
       RETURNING *`,
      [
        business.id,
        input.customer.name,
        input.customer.phone,
        number,
        totals.subtotalPaise,
        totals.taxPaise,
        totals.totalPaise,
        randomBytes(16).toString("base64url"),
        input.idempotencyKey,
        business.name,
        business.phone,
        business.gstin,
        business.address,
      ],
    );
    const row = rows[0]!;
    await tx.query(
      `INSERT INTO invoice_items (invoice_id, position, name, qty, price, tax_rate_percent, amount, tax)
       SELECT $1, * FROM unnest($2::int[], $3::text[], $4::numeric[], $5::bigint[], $6::numeric[], $7::bigint[], $8::bigint[])`,
      [
        row.id,
        totals.items.map((_, i) => i),
        totals.items.map((i) => i.name),
        totals.items.map((i) => i.qty),
        totals.items.map((i) => i.pricePaise),
        totals.items.map((i) => i.taxRatePercent),
        totals.items.map((i) => i.amountPaise),
        totals.items.map((i) => i.taxPaise),
      ],
    );
    await enqueue(boss, tx, "pdf", row.id, priority);
    await enqueue(boss, tx, "qr", row.id, priority);
    return { invoice: toInvoice(row, totals.items), created: true };
  }));
}

export function invoiceRoutes(app: FastifyInstance, boss: PgBoss, limits: RateLimits): void {
  app.post("/invoices", async (req, reply) => {
    // Under the same cap as the create itself, or a burst of these lookups would hold up every other request.
    const business = await withCreateSlot(() => requireBusiness(req));
    await limits.hit("createShop", business.id);
    const { invoice, created } = await createInvoice(boss, business, createSchema.parse(req.body));
    return reply.code(created ? 201 : 200).send(invoice);
  });

  app.get("/invoices", async (req): Promise<ListInvoicesResponse> => {
    const business = await requireBusiness(req);
    const { cursor, limit } = z
      .object({ cursor: z.coerce.number().int().optional(), limit: z.coerce.number().int().min(1).max(100).default(30) })
      .parse(req.query);
    const [page, unpaid] = await Promise.all([
      pool.query<InvoiceRow>(
        `SELECT * FROM invoices WHERE business_id = $1 AND ($2::bigint IS NULL OR seq < $2)
         ORDER BY seq DESC LIMIT $3`,
        [business.id, cursor ?? null, limit + 1],
      ),
      pool.query(
        "SELECT coalesce(sum(total), 0)::bigint AS total FROM invoices WHERE business_id = $1 AND payment_status = 'UNPAID'",
        [business.id],
      ),
    ]);
    const rows = page.rows.slice(0, limit);
    return {
      invoices: rows.map(toSummary),
      nextCursor: page.rows.length > limit ? String(rows.at(-1)!.seq) : null,
      unpaidTotalPaise: unpaid.rows[0].total,
    };
  });

  app.get("/invoices/:id", async (req): Promise<Invoice> => {
    const business = await requireBusiness(req);
    return loadInvoice(business.id, (req.params as { id: string }).id);
  });

  app.get("/suggestions", async (req): Promise<SuggestionsResponse> => {
    const business = await requireBusiness(req);
    const [customers, items] = await Promise.all([
      pool.query("SELECT name, phone FROM customers WHERE business_id = $1 ORDER BY last_used_at DESC LIMIT 200", [
        business.id,
      ]),
      // Latest price for each item seen in the shop's last 200 invoices.
      pool.query(
        `SELECT DISTINCT ON (lower(it.name)) it.name, it.price
         FROM (SELECT id, seq FROM invoices WHERE business_id = $1 ORDER BY seq DESC LIMIT 200) inv
         JOIN invoice_items it ON it.invoice_id = inv.id
         ORDER BY lower(it.name), inv.seq DESC`,
        [business.id],
      ),
    ]);
    return {
      customers: customers.rows,
      items: items.rows.map((r) => ({ name: r.name, pricePaise: r.price })),
    };
  });
}
