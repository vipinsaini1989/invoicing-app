// 500 creates at once, every webhook sent twice, against a running API and worker.
// Usage: npm run load                  one shop creates all 500
//        LOAD_SHOPS=500 npm run load   500 shops create one each
import { randomUUID } from "node:crypto";
import type { Invoice } from "@invoicing/shared";
import { createSession } from "../src/auth.ts";
import { config } from "../src/config.ts";
import { pool } from "../src/db.ts";
import { sendWebhook } from "../src/gateway.ts";

const COUNT = Number(process.env.LOAD_COUNT ?? 500);
const SHOPS = Number(process.env.LOAD_SHOPS ?? 1);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const percentile = (xs: number[], p: number) =>
  Math.round([...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))] ?? 0);
const stats = (xs: number[]) => `p50 ${percentile(xs, 0.5)} ms, p95 ${percentile(xs, 0.95)} ms, max ${percentile(xs, 1)} ms`;

async function newShop(name: string) {
  const phone = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
  const { rows } = await pool.query("INSERT INTO businesses (name, phone, plan) VALUES ($1, $2, 'PAID') RETURNING id", [name, phone]);
  return { id: rows[0].id as string, token: await createSession(rows[0].id) };
}
async function create(token: string) {
  const started = performance.now();
  const res = await fetch(`${config.apiUrl}/invoices`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({
      idempotencyKey: randomUUID(),
      customer: { name: "Load Customer", phone: "9876543210" },
      items: [
        { name: "Rice 5kg", qty: 2, pricePaise: 32000 },
        { name: "Sugar", qty: 1.5, pricePaise: 4400 },
        { name: "Tea", qty: 1, pricePaise: 12500 },
      ],
    }),
  });
  if (res.status !== 201) throw new Error(`Create failed: ${res.status} ${await res.text()}`);
  return { invoice: (await res.json()) as Invoice, ms: performance.now() - started };
}

const load = await Promise.all(Array.from({ length: SHOPS }, () => newShop("Load Shop")));
const loadIds = load.map((s) => s.id);
const small = await newShop("Small Shop");

// A second shop keeps using the app throughout.
let running = true;
const listMs: number[] = [];
const probe = (async () => {
  while (running) {
    const started = performance.now();
    const res = await fetch(`${config.apiUrl}/invoices`, { headers: { authorization: `Bearer ${small.token}` } });
    if (!res.ok) throw new Error(`List failed: ${res.status}`);
    await res.arrayBuffer();
    listMs.push(performance.now() - started);
    await sleep(50);
  }
})();

const [created] = await Promise.all([
  Promise.all(Array.from({ length: COUNT }, (_, i) => create(load[i % SHOPS]!.token))),
  sleep(500).then(() => create(small.token)),
]);

const deadline = Date.now() + 60_000;
const shops = [...loadIds, small.id];
for (;;) {
  const { rows } = await pool.query(
    "SELECT count(*) AS n FROM invoices WHERE business_id = ANY($1) AND (pdf_status <> 'READY' OR qr_status <> 'READY')",
    [shops],
  );
  if (rows[0].n === 0) break;
  if (Date.now() > deadline) throw new Error(`${rows[0].n} invoices still unfinished after 60 sec. Is the worker running?`);
  await sleep(250);
}

const orders = await pool.query("SELECT gateway_order_id, total FROM invoices WHERE business_id = ANY($1)", [loadIds]);
const webhookMs: number[] = [];
await Promise.all(
  orders.rows.flatMap((o) => {
    const payload = { event: "payment.captured", orderId: o.gateway_order_id, paymentId: `pay_${randomUUID()}`, amountPaise: o.total, method: "upi" } as const;
    return [1, 2].map(async () => {
      const started = performance.now();
      const res = await sendWebhook(payload);
      if (!res.ok) throw new Error(`Webhook failed: ${res.status}`);
      webhookMs.push(performance.now() - started);
    });
  }),
);
running = false;
await probe;

const { rows } = await pool.query(
  `SELECT count(*) AS invoices, count(DISTINCT (business_id, number)) AS numbers,
     count(*) FILTER (WHERE payment_status = 'PAID') AS paid,
     (SELECT count(*) FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE i.business_id = ANY($1)) AS payments
   FROM invoices WHERE business_id = ANY($1)`,
  [loadIds],
);
const pdf = await pool.query(
  "SELECT business_id, extract(epoch FROM pdf_ready_at - created_at)::float8 * 1000 AS ms FROM invoices WHERE business_id = ANY($1)",
  [shops],
);
const pdfMs = pdf.rows.map((r) => r.ms as number);
const r = rows[0];

console.log(`Create:         ${stats(created.map((c) => c.ms))}`);
console.log(`PDF ready:      ${stats(pdfMs)}`);
console.log(`Small shop PDF: ${Math.round(pdf.rows.find((x) => x.business_id === small.id).ms)} ms`);
console.log(`Webhook:        ${stats(webhookMs)}`);
console.log(`List (probe):   ${stats(listMs)}`);

const checks: [string, boolean][] = [
  [`${r.invoices} invoices created`, r.invoices === COUNT],
  [`${r.numbers} unique numbers`, r.numbers === COUNT],
  [`${r.payments} payments from ${COUNT * 2} webhooks`, r.payments === COUNT && r.paid === COUNT],
  ["every PDF under 30 sec", Math.max(...pdfMs) < 30_000],
  ["list stayed under 1 sec", Math.max(...listMs) < 1000],
];
for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
await pool.end();
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
