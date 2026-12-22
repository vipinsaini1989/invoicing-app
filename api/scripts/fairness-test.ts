// One shop bulk-creates invoices, then 10 other shops create one each. How long does each side wait?
// Uses its own temporary database and worker, so nothing else needs to be running except Postgres.
// Usage: npm run load:fair
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import pg from "pg";

const BULK = Number(process.env.FAIR_BULK ?? 500);
const SMALL_SHOPS = 10;
const TIMEOUT_MS = 30_000;
const DB = "invoicing_fairness";

const url = new URL(process.env.DATABASE_URL ?? "postgres://postgres:password@localhost:5433/postgres");
url.pathname = "/postgres";
const admin = new pg.Client({ connectionString: url.href });
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${DB}`);
url.pathname = `/${DB}`;
Object.assign(process.env, { DATABASE_URL: url.href, STORAGE_DIR: ".data/fairness-files", WORKER_METRICS_PORT: "0" });

const { config } = await import("../src/config.ts");
const { migrate, pool } = await import("../src/db.ts");
const { toBusiness } = await import("../src/auth.ts");
const { createInvoice } = await import("../src/invoices.ts");
const { createBoss, startBoss } = await import("../src/queue.ts");

await migrate();
const boss = createBoss("api");
await startBoss(boss);

let nextPhone = 9200000000;
async function newShop() {
  const { rows } = await pool.query("INSERT INTO businesses (name, phone, plan) VALUES ('Shop', $1, 'PAID') RETURNING *", [
    String(nextPhone++),
  ]);
  return toBusiness(rows[0]);
}
const create = (shop: Awaited<ReturnType<typeof newShop>>) =>
  createInvoice(boss, shop, {
    idempotencyKey: randomUUID(),
    customer: { name: "Ravi", phone: "9876543210" },
    items: [{ name: "Rice", qty: 2, pricePaise: 6000 }],
  });

/** Queues everything first, then starts a worker, so the backlog is the same on every run. */
async function run(smallShops: number) {
  const bulk = await newShop();
  await Promise.all(Array.from({ length: BULK }, () => create(bulk)));
  const small = [];
  for (let i = 0; i < smallShops; i++) {
    const shop = await newShop();
    await create(shop);
    small.push(shop.id);
  }
  const ids = [bulk.id, ...small];
  const worker = spawn(process.execPath, ["--import", "tsx", "src/worker.ts"], { stdio: ["ignore", "ignore", "inherit"] });
  const deadline = Date.now() + TIMEOUT_MS;
  let left = 1;
  while (left > 0 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    left = (await pool.query("SELECT count(*) AS n FROM invoices WHERE business_id = ANY($1) AND pdf_status <> 'READY'", [ids])).rows[0].n;
  }
  worker.kill("SIGKILL");
  // Timed from the first finished PDF, which leaves out the worker's own start-up.
  const { rows } = await pool.query(
    `SELECT extract(epoch FROM max(pdf_ready_at) FILTER (WHERE business_id = $2) - min(pdf_ready_at))::float8 AS bulk,
       extract(epoch FROM max(pdf_ready_at) FILTER (WHERE business_id <> $2) - min(pdf_ready_at))::float8 AS small
     FROM invoices WHERE business_id = ANY($1)`,
    [ids, bulk.id],
  );
  await pool.query("DELETE FROM pgboss.job");
  return { bulk: rows[0].bulk as number, small: rows[0].small as number | null, left };
}

const seconds = (r: { left: number }, s: number) => (r.left ? `NOT DONE after 30 sec, ${r.left} left` : `${s.toFixed(1)} sec`);
const mixed = await run(SMALL_SHOPS);
const alone = await run(0);
console.log(`Small shops, last PDF ready:      ${mixed.small === null ? "NONE FINISHED" : `${mixed.small.toFixed(1)} sec`}`);
console.log(`Bulk shop, all ${BULK} PDFs ready:    ${seconds(mixed, mixed.bulk)}`);
console.log(`Bulk shop alone, all PDFs ready:  ${seconds(alone, alone.bulk)}`);

await boss.stop({ graceful: false });
await pool.end();
await admin.query(`DROP DATABASE ${DB} WITH (FORCE)`);
await admin.end();
await rm(config.storageDir, { recursive: true, force: true });
const ok = !mixed.left && !alone.left && mixed.small !== null && mixed.small < mixed.bulk / 2;
console.log(`${ok ? "PASS" : "FAIL"}  small shops don't wait behind the bulk shop`);
process.exit(ok ? 0 : 1);
