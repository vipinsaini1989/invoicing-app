import "./setup.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { decideWorkers } from "../src/scaling.ts";
import { calculateTotals } from "../src/totals.ts";
import type { Invoice, LoginResponse, MeResponse, PublicInvoice } from "../src/types.ts";

const { config } = await import("../src/config.ts");
// A static import of anything that reads config would load it before setup.ts is done.
assert.match(config.databaseUrl, /invoicing_test$/, "tests must never touch another database");
const { migrate, pool } = await import("../src/db.ts");
const { createBoss, startBoss } = await import("../src/queue.ts");
const { buildServer } = await import("../src/server.ts");
const { makePdf, makeQr, sendReceipt } = await import("../src/jobs.ts");
const { recheckPayments } = await import("../src/payments.ts");
const { financialYear } = await import("../src/invoices.ts");
const { sendWebhook } = await import("../src/gateway.ts");
const { reportDatabaseMetrics, startMetricsServer } = await import("../src/metrics.ts");
const { LIMITS } = await import("../src/rate-limit.ts");

const boss = createBoss("api");
const app = buildServer(boss);

before(async () => {
  await migrate();
  await startBoss(boss);
  await app.listen({ port: config.apiPort });
});
after(async () => {
  await app.close();
  await boss.stop({ graceful: false });
  await pool.end();
});

async function call<T>(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(config.apiUrl + path, {
    method,
    headers: {
      ...(body !== undefined && { "content-type": "application/json" }),
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T & { error?: { code: string } } };
}

let nextPhone = 9100000000;
async function newShop(plan: "FREE" | "PAID" = "PAID") {
  const phone = String(nextPhone++);
  const { body } = await call<LoginResponse>("POST", "/auth/login", { phone, otp: "123456", shopName: "Test Shop" });
  await pool.query("UPDATE businesses SET plan = $2 WHERE id = $1", [body.business.id, plan]);
  return { token: body.token, id: body.business.id };
}
const invoiceBody = (idempotencyKey: string = randomUUID()) => ({
  idempotencyKey,
  customer: { name: "Ravi", phone: "9876543210" },
  items: [{ name: "Rice", qty: 2, pricePaise: 6000 }],
});
async function newInvoice(token: string) {
  const { body } = await call<Invoice>("POST", "/invoices", invoiceBody(), token);
  await makeQr(body.id);
  const { rows } = await pool.query("SELECT gateway_order_id FROM invoices WHERE id = $1", [body.id]);
  return { ...body, orderId: rows[0].gateway_order_id as string };
}
const view = async (id: string, token: string) => (await call<Invoice>("GET", `/invoices/${id}`, undefined, token)).body;
const reviews = async (id: string) =>
  (await pool.query("SELECT review_reason FROM payments WHERE invoice_id = $1 AND review_reason IS NOT NULL", [id])).rows.map(
    (r) => r.review_reason,
  );
const paymentCount = async (id: string) =>
  (await pool.query("SELECT count(*) AS n FROM payments WHERE invoice_id = $1", [id])).rows[0].n;

test("totals stay in whole paise", () => {
  const t = calculateTotals([{ name: "a", qty: 1.5, pricePaise: 6033 }, { name: "b", qty: 0.1, pricePaise: 10 }], 18);
  assert.deepEqual([t.subtotalPaise, t.taxPaise, t.totalPaise], [9051, 1629, 10680]);
});

test("financial year changes on 1 April, Indian time", () => {
  assert.equal(financialYear(new Date("2027-03-31T18:29:59Z")), "26-27");
  assert.equal(financialYear(new Date("2027-03-31T18:30:00Z")), "27-28");
});

test("20 simultaneous creates with one key make one invoice", async () => {
  const shop = await newShop();
  const body = invoiceBody();
  const results = await Promise.all(Array.from({ length: 20 }, () => call<Invoice>("POST", "/invoices", body, shop.token)));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(results.filter((r) => r.status === 200).length, 19);
  assert.equal(new Set(results.map((r) => r.body.id)).size, 1);
  const jobs = await pool.query("SELECT name FROM pgboss.job WHERE data->>'invoiceId' = $1 ORDER BY name", [results[0]!.body.id]);
  assert.deepEqual(jobs.rows.map((r) => r.name), ["pdf", "qr"]);
});

test("numbers have no gaps after a failed create", async () => {
  const shop = await newShop();
  const send = boss.send;
  boss.send = (() => Promise.reject(new Error("queue down"))) as typeof boss.send;
  const failed = await call("POST", "/invoices", invoiceBody(), shop.token);
  boss.send = send;
  assert.equal(failed.status, 500);
  const { body } = await call<Invoice>("POST", "/invoices", invoiceBody(), shop.token);
  assert.match(body.number, /\/0001$/);
});

test("each waiting invoice puts a shop further back in the queue, without affecting other shops", async () => {
  const [bulk, small] = [await newShop(), await newShop()];
  const create = async (token: string) => (await call<Invoice>("POST", "/invoices", invoiceBody(), token)).body.id;
  const priority = async (id: string) =>
    (await pool.query("SELECT name, priority FROM pgboss.job WHERE data->>'invoiceId' = $1 ORDER BY name", [id])).rows.map((r) => r.priority);

  const ids = await Promise.all([1, 2, 3].map(() => create(bulk.token)));
  const all = await Promise.all(ids.map(priority));
  assert.deepEqual(all.sort((a, b) => b[0] - a[0]), [[0, 0], [-1, -1], [-2, -2]]);
  assert.deepEqual(await priority(await create(small.token)), [0, 0]);

  // Once its work is done, the shop is back at the front.
  await Promise.all(ids.flatMap((id) => [makePdf(id), makeQr(id)]));
  assert.deepEqual(await priority(await create(bulk.token)), [0, 0]);
});

// Pretends to be a browser at the given address, behind the local proxy.
const from = (ip: string, path: string, body?: unknown, base = config.apiUrl) =>
  fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: { "x-forwarded-for": ip, ...(body !== undefined && { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const times = <T>(n: number, fn: (i: number) => Promise<T>) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
const countOf = (results: Response[], status: number) => results.filter((r) => r.status === status).length;

test("OTP guesses are limited per phone, even all at once from different IPs and servers", async () => {
  const second = buildServer(boss);
  const other = await second.listen({ port: 0, host: "127.0.0.1" });
  await new Promise((r) => setTimeout(r, 200)); // Lets it connect to Valkey.
  const phone = "9300000001";
  const guess = (i: number, otp = "000000") => from(`10.1.0.${i + 1}`, "/auth/login", { phone, otp }, i % 2 ? other : config.apiUrl);
  const results = await times(20, (i) => guess(i));
  await second.close();
  assert.deepEqual([countOf(results, 401), countOf(results, 429)], [LIMITS.loginPhone.points, 20 - LIMITS.loginPhone.points]);

  const blocked = await guess(40, "123456");
  assert.equal(blocked.status, 429, "even the right OTP waits, or guessing would still pay off");
  assert.ok(Number(blocked.headers.get("retry-after")) > 500);
  assert.equal((await blocked.json()).error.code, "rate_limited");
  assert.equal((await from("10.1.0.50", "/auth/login", { phone: "9300000002", otp: "000000" })).status, 401, "other phones are free");
});

test("a correct OTP clears the count", async () => {
  const phone = "9300000003";
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 3; i++) assert.equal((await from("10.2.0.1", "/auth/login", { phone, otp: "000000" })).status, 401);
    assert.equal((await from("10.2.0.1", "/auth/login", { phone, otp: "123456", shopName: "Shop" })).status, 200);
  }
});

test("one IP cannot try endless phones or invoice links, and other IPs are unaffected", async () => {
  const logins = await times(LIMITS.loginIp.points + 5, (i) =>
    from("10.3.0.1", "/auth/login", { phone: String(9310000000 + i), otp: "000000" }),
  );
  assert.equal(countOf(logins, 429), 5);
  const links = await times(LIMITS.publicIp.points + 5, () => from("10.3.0.1", "/public/nope"));
  assert.deepEqual([countOf(links, 404), countOf(links, 429)], [LIMITS.publicIp.points, 5]);
  assert.equal((await from("10.3.0.2", "/public/nope")).status, 404);
});

test("creates are limited per shop", async () => {
  const [busy, other] = [await newShop(), await newShop()];
  // Invalid bodies count too, and are quick.
  const results = await times(LIMITS.createShop.points + 5, () => call("POST", "/invoices", {}, busy.token));
  assert.equal(results.filter((r) => r.status === 429).length, 5);
  assert.equal((await call("POST", "/invoices", invoiceBody(), other.token)).status, 201);
  assert.equal((await call("GET", "/invoices", undefined, busy.token)).status, 200, "the shop can still see its invoices");
});

test("with Valkey down, billing works and logins are still limited", async () => {
  const shop = await newShop();
  const alone = buildServer(boss, "redis://127.0.0.1:1");
  const base = await alone.listen({ port: 0, host: "127.0.0.1" });
  const created = await fetch(`${base}/invoices`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${shop.token}` },
    body: JSON.stringify(invoiceBody()),
  });
  const guesses = await times(8, () => from("10.4.0.1", "/auth/login", { phone: "9300000004", otp: "000000" }, base));
  const rightOtp = await from("10.4.0.1", "/auth/login", { phone: "9300000005", otp: "123456", shopName: "Shop" }, base);
  await alone.close();
  assert.equal(created.status, 201);
  assert.equal(countOf(guesses, 429), 3);
  assert.equal(rightOtp.status, 200);
});

test("health fails when the database does, or when the server is about to stop", async () => {
  const health = () => call<{ ok: boolean }>("GET", "/health");
  assert.deepEqual([(await health()).status, (await health()).body], [200, { ok: true }]);
  const query = pool.query;
  pool.query = (() => Promise.reject(new Error("database down"))) as unknown as typeof pool.query;
  const down = await health().finally(() => (pool.query = query));
  assert.deepEqual([down.status, down.body], [503, { ok: false }]);

  // About to stop: health says no, but requests still work until the load balancer has moved on.
  app.draining = true;
  const [draining, stillServed] = await Promise.all([health(), call("GET", "/public/nope")]).finally(() => (app.draining = false));
  assert.deepEqual([draining.status, stillServed.status], [503, 404]);
});

test("metrics show requests by route, queue wait and payments to review, and nothing private", async () => {
  reportDatabaseMetrics();
  const server = startMetricsServer(0);
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const shop = await newShop();
  const invoice = await newInvoice(shop.token);
  await view(invoice.id, shop.token);
  await sendWebhook({ event: "payment.captured", orderId: invoice.orderId, paymentId: `pay_${randomUUID()}`, amountPaise: 1, method: "upi" });
  await makePdf(invoice.id);

  const res = await fetch(`http://127.0.0.1:${port}/metrics`);
  const text = await res.text();
  server.close();
  assert.equal(res.status, 200);
  assert.match(text, /http_request_duration_seconds_count\{method="GET",route="\/invoices\/:id",status="200"\} [1-9]/);
  assert.match(text, /queue_waiting_jobs\{queue="pdf"\} [1-9]/);
  assert.match(text, /queue_oldest_job_seconds\{queue="pdf"\} \d*\.\d+/);
  assert.match(text, /payments_needing_review [1-9]/);
  assert.match(text, /pdf_ready_seconds_count [1-9]/);
  for (const secret of [invoice.id, invoice.publicToken, shop.id, invoice.orderId]) assert.ok(!text.includes(secret));
  assert.equal((await call("GET", "/metrics")).status, 404, "not on the public port");
});

test("workers are added while jobs wait, up to a limit, and removed one at a time when quiet", () => {
  const rules = { min: 1, max: 3, upAfterSeconds: 10, upEverySeconds: 5, downAfterSeconds: 60 };
  const state = { lastAddedAt: 0, quietSince: null };
  let workers = 0;
  const at = (now: number, oldest: number) => (workers = decideWorkers(rules, state, now, workers, oldest));
  assert.equal(at(100, 0), 1, "starts the minimum");
  assert.equal(at(102, 9), 1, "a short wait is fine");
  assert.equal(at(104, 11), 2);
  assert.equal(at(106, 13), 2, "gives the new worker time to help");
  assert.equal(at(109, 16), 3);
  assert.equal(at(120, 40), 3, "never over the maximum");
  assert.equal(at(130, 0), 3);
  assert.equal(at(180, 2), 3, "a new job restarts the quiet time");
  assert.equal(at(190, 0), 3);
  assert.equal(at(249, 0), 3);
  assert.equal(at(250, 0), 2);
  assert.equal(at(252, 0), 2, "one at a time");
  assert.equal(at(310, 0), 1);
  assert.equal(at(999, 0), 1, "never under the minimum");
});

test("GST applies only once a GSTIN is set", async () => {
  const shop = await newShop();
  assert.equal((await newInvoice(shop.token)).totalPaise, 12000);
  const patched = await call("PATCH", "/me", { gstin: "27ABCDE1234F1Z5" }, shop.token);
  assert.equal(patched.status, 200);
  assert.equal((await newInvoice(shop.token)).totalPaise, 14160);
});

test("a shop cannot read another shop's invoice", async () => {
  const [a, b] = [await newShop(), await newShop()];
  const invoice = await newInvoice(a.token);
  assert.equal((await call("GET", `/invoices/${invoice.id}`, undefined, b.token)).status, 404);
  assert.equal((await call("GET", `/invoices/${invoice.id}`)).status, 401);
});

test("PDF is served once ready, and a failure shows Retrying then recovers", async () => {
  const shop = await newShop();
  const invoice = await newInvoice(shop.token);
  const pdfPath = `/public/${invoice.publicToken}/pdf`;
  assert.equal((await call("GET", pdfPath)).status, 409);

  const { storage } = await import("../src/storage.ts");
  const put = storage.put;
  storage.put = () => Promise.reject(new Error("disk full"));
  await assert.rejects(makePdf(invoice.id), /disk full/);
  storage.put = put;
  assert.equal((await view(invoice.id, shop.token)).pdfStatus, "RETRYING");

  await makePdf(invoice.id);
  const res = await fetch(config.apiUrl + pdfPath);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
});

test("editing the shop changes new invoices, never old ones", async () => {
  const shop = await newShop();
  const before = { name: "Sharma Store", address: "MG Road, Pune", gstin: null };
  const after = { name: "Sharma Traders", address: "FC Road, Pune", gstin: "27ABCDE1234F1Z5" };
  await call("PATCH", "/me", before, shop.token);
  const old = await newInvoice(shop.token);

  // Everything in the PDF except the time it was made.
  const { storage } = await import("../src/storage.ts");
  const pdfOf = async (id: string) => {
    const put = storage.put;
    let pdf = "";
    storage.put = async (_key, data) => void (pdf = data.toString("latin1"));
    await makePdf(id).finally(() => (storage.put = put));
    return pdf.replace(/\/CreationDate \(.*?\)|\/ID \[.*?\]/g, "");
  };
  const shopOn = async (token: string) => {
    const { name, address, gstin } = (await call<PublicInvoice>("GET", `/public/${token}`)).body.shop;
    return { name, address, gstin };
  };

  const oldPdf = await pdfOf(old.id);
  assert.ok(oldPdf === (await pdfOf(old.id)), "the same invoice should give the same PDF");
  await call("PATCH", "/me", after, shop.token);

  assert.deepEqual(await shopOn(old.publicToken), before);
  assert.ok(oldPdf === (await pdfOf(old.id)), "the old PDF changed");
  assert.deepEqual(await shopOn((await newInvoice(shop.token)).publicToken), after);
});

test("public page hides private fields", async () => {
  const shop = await newShop();
  const invoice = await newInvoice(shop.token);
  const { body } = await call<PublicInvoice>("GET", `/public/${invoice.publicToken}`);
  assert.equal(body.payUrl, `${config.webUrl}/gateway/${invoice.orderId}`);
  const text = JSON.stringify(body);
  for (const secret of [invoice.id, shop.id, "9876543210"]) assert.ok(!text.includes(secret));
});

test("the same webhook sent 10 times at once records one payment and one receipt", async () => {
  const shop = await newShop();
  const invoice = await newInvoice(shop.token);
  const payload = { event: "payment.captured", orderId: invoice.orderId, paymentId: `pay_${randomUUID()}`, amountPaise: 12000, method: "upi" } as const;
  const results = await Promise.all(Array.from({ length: 10 }, async () => (await sendWebhook(payload)).json()));
  assert.equal(results.filter((r) => r.status === "recorded").length, 1);
  assert.equal(results.filter((r) => r.status === "duplicate").length, 9);
  assert.equal(await paymentCount(invoice.id), 1);
  assert.equal((await view(invoice.id, shop.token)).paymentStatus, "PAID");
  const receipts = await pool.query("SELECT 1 FROM pgboss.job WHERE name = 'receipt' AND data->>'invoiceId' = $1", [invoice.id]);
  assert.equal(receipts.rowCount, 1);
  await sendReceipt(invoice.id);
});

test("bad signature and unknown order never mark an invoice paid", async () => {
  const shop = await newShop();
  const invoice = await newInvoice(shop.token);
  const payload = { event: "payment.captured", orderId: invoice.orderId, paymentId: `pay_${randomUUID()}`, amountPaise: 12000, method: "upi" } as const;
  assert.equal((await call("POST", "/webhooks/payment", payload)).status, 401);
  assert.equal((await sendWebhook({ ...payload, orderId: "order_nope" })).status, 404);
  assert.equal(await paymentCount(invoice.id), 0);
  assert.equal((await view(invoice.id, shop.token)).paymentStatus, "UNPAID");
});

test("a wrong amount is saved for review, and the invoice stays unpaid", async () => {
  const shop = await newShop();
  const invoice = await newInvoice(shop.token);
  const payload = { event: "payment.captured", orderId: invoice.orderId, paymentId: `pay_${randomUUID()}`, amountPaise: 1, method: "upi" } as const;
  const first = await sendWebhook(payload);
  assert.deepEqual([first.status, await first.json()], [200, { status: "needs_review" }]);
  assert.deepEqual(await (await sendWebhook(payload)).json(), { status: "duplicate" });
  assert.deepEqual(await reviews(invoice.id), ["WRONG_AMOUNT"]);
  assert.equal((await view(invoice.id, shop.token)).paymentStatus, "UNPAID");

  // The right amount still goes through afterwards.
  await sendWebhook({ ...payload, paymentId: `pay_${randomUUID()}`, amountPaise: 12000 });
  assert.equal((await view(invoice.id, shop.token)).paymentStatus, "PAID");
});

test("other signed events are accepted and ignored; broken payloads are rejected", async () => {
  const shop = await newShop();
  const invoice = await newInvoice(shop.token);
  for (const event of ["payment.failed", "refund.processed"]) {
    const res = await sendWebhook({ event, orderId: invoice.orderId, reason: "declined" });
    assert.deepEqual([res.status, await res.json()], [200, { status: "ignored" }]);
  }
  assert.equal((await sendWebhook({ event: "payment.captured" })).status, 400);
  assert.equal((await sendWebhook("not json {", true)).status, 400);
  assert.equal(await paymentCount(invoice.id), 0);
  assert.equal((await view(invoice.id, shop.token)).paymentStatus, "UNPAID");
});

test("a lost webhook is recovered by the recheck job", async () => {
  const shop = await newShop();
  const [paid, unpaid] = [await newInvoice(shop.token), await newInvoice(shop.token)];
  await call("POST", `/fake-gateway/orders/${paid.orderId}/pay`, { dropWebhook: true });
  assert.equal((await view(paid.id, shop.token)).paymentStatus, "UNPAID");

  await pool.query("UPDATE invoices SET next_payment_check_at = now() WHERE id = ANY($1)", [[paid.id, unpaid.id]]);
  assert.equal(await recheckPayments(boss), 1);
  assert.equal((await view(paid.id, shop.token)).paymentStatus, "PAID");
  assert.equal((await view(unpaid.id, shop.token)).paymentStatus, "UNPAID");

  // The late webhook then changes nothing.
  await call("POST", `/fake-gateway/orders/${paid.orderId}/pay`, {});
  assert.equal(await paymentCount(paid.id), 1);
});

test("cash marked 5 times at once is one payment, shown as cash", async () => {
  const shop = await newShop();
  const invoice = await newInvoice(shop.token);
  const results = await Promise.all(Array.from({ length: 5 }, () => call<Invoice>("POST", `/invoices/${invoice.id}/cash`, undefined, shop.token)));
  assert.ok(results.every((r) => r.status === 200 && r.body.paymentStatus === "PAID" && r.body.paidVia === "CASH"));
  assert.equal(await paymentCount(invoice.id), 1);
  const list = await call<{ unpaidTotalPaise: number }>("GET", "/invoices", undefined, shop.token);
  assert.equal(list.body.unpaidTotalPaise, 0);
  const customer = await call<PublicInvoice>("GET", `/public/${invoice.publicToken}`);
  assert.deepEqual([customer.body.paidVia, customer.body.payUrl], ["CASH", null]);
});

test("only the invoice's own shop can mark it as cash", async () => {
  const [a, b] = [await newShop(), await newShop()];
  const invoice = await newInvoice(a.token);
  assert.equal((await call("POST", `/invoices/${invoice.id}/cash`, undefined, b.token)).status, 404);
  assert.equal((await call("POST", `/invoices/${invoice.id}/cash`)).status, 401);
  assert.equal((await call("POST", "/invoices/nope/cash", undefined, a.token)).status, 404);
  assert.equal((await view(invoice.id, a.token)).paymentStatus, "UNPAID");
});

test("cash and online payments on one invoice keep whichever came first", async () => {
  const shop = await newShop();
  const [online, cash] = [await newInvoice(shop.token), await newInvoice(shop.token)];
  await call("POST", `/fake-gateway/orders/${online.orderId}/pay`, {});
  await call("POST", `/invoices/${online.id}/cash`, undefined, shop.token);
  assert.equal((await view(online.id, shop.token)).paidVia, "ONLINE");
  assert.equal(await paymentCount(online.id), 1);

  await call("POST", `/invoices/${cash.id}/cash`, undefined, shop.token);
  await call("POST", `/fake-gateway/orders/${cash.orderId}/pay`, {});
  assert.equal((await view(cash.id, shop.token)).paidVia, "CASH");
  // The online money really arrived, so it is kept on record for a refund.
  assert.equal(await paymentCount(cash.id), 2);
  assert.deepEqual(await reviews(cash.id), ["ALREADY_PAID"]);
});

test("free limit holds under concurrency and blocks only new invoices", async () => {
  const shop = await newShop("FREE");
  const bodies = Array.from({ length: 10 }, () => invoiceBody());
  const results = await Promise.all(bodies.map((b) => call<Invoice>("POST", "/invoices", b, shop.token)));
  const created = results.filter((r) => r.status === 201);
  assert.equal(created.length, 3);
  assert.ok(results.filter((r) => r.status !== 201).every((r) => r.status === 403 && r.body.error?.code === "free_limit_reached"));

  const first = created[0]!.body;
  assert.equal((await view(first.id, shop.token)).number, first.number);
  assert.equal((await call<{ invoices: unknown[] }>("GET", "/invoices", undefined, shop.token)).body.invoices.length, 3);
  assert.equal((await call("GET", `/public/${first.publicToken}`)).status, 200);
  // Retrying an invoice that was already created still returns it.
  const retry = await call<Invoice>("POST", "/invoices", bodies[results.indexOf(created[0]!)], shop.token);
  assert.equal(retry.status, 200);
});

test("upgrading lifts the free limit, and going back keeps every invoice", async () => {
  const shop = await newShop("FREE");
  const create = async () => (await call("POST", "/invoices", invoiceBody(), shop.token)).status;
  const plan = (to: string, token?: string) => call<MeResponse>("POST", "/me/plan", { plan: to }, token);
  for (const expected of [201, 201, 201, 403]) assert.equal(await create(), expected);

  const paid = await plan("PAID", shop.token);
  assert.deepEqual([paid.body.business.plan, paid.body.usage], ["PAID", { invoicesThisMonth: 3, monthlyLimit: null }]);
  assert.equal(await create(), 201);

  const free = await plan("FREE", shop.token);
  assert.deepEqual(free.body.usage, { invoicesThisMonth: 4, monthlyLimit: 3 });
  assert.equal(await create(), 403);
  assert.equal((await call<{ invoices: unknown[] }>("GET", "/invoices", undefined, shop.token)).body.invoices.length, 4);

  assert.equal((await plan("GOLD", shop.token)).status, 400);
  assert.equal((await plan("PAID")).status, 401);
});

test("list pages through every invoice once, newest first", async () => {
  const shop = await newShop();
  for (let i = 0; i < 5; i++) await call("POST", "/invoices", invoiceBody(), shop.token);
  const seen: string[] = [];
  let cursor: string | null = "";
  while (cursor !== null) {
    const { body }: { body: { invoices: Invoice[]; nextCursor: string | null; unpaidTotalPaise: number } } = await call(
      "GET", `/invoices?limit=2${cursor && `&cursor=${cursor}`}`, undefined, shop.token);
    assert.equal(body.unpaidTotalPaise, 60000);
    seen.push(...body.invoices.map((i) => i.number.slice(-4)));
    cursor = body.nextCursor;
  }
  assert.deepEqual(seen, ["0005", "0004", "0003", "0002", "0001"]);
});
