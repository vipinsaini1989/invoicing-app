// A temporary database and file folder for the queue tests. Import before anything from src/.
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import pg from "pg";

const DB = "invoicing_bench";
const url = new URL(process.env.DATABASE_URL ?? "postgres://postgres:password@localhost:5433/postgres");
url.pathname = "/postgres";
const admin = new pg.Client({ connectionString: url.href });
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${DB}`);
url.pathname = `/${DB}`;
Object.assign(process.env, { DATABASE_URL: url.href, STORAGE_DIR: ".data/bench-files" });

const { config } = await import("../src/config.ts");
export const { migrate, pool } = await import("../src/db.ts");
const { toBusiness } = await import("../src/auth.ts");
const { createInvoice } = await import("../src/invoices.ts");
const { createBoss, startBoss } = await import("../src/queue.ts");

await migrate();
const boss = createBoss("api");
await startBoss(boss);

let nextPhone = 9200000000;
export async function newShop() {
  const { rows } = await pool.query("INSERT INTO businesses (name, phone, plan) VALUES ('Shop', $1, 'PAID') RETURNING *", [
    String(nextPhone++),
  ]);
  return toBusiness(rows[0]);
}
export const create = (shop: Awaited<ReturnType<typeof newShop>>) =>
  createInvoice(boss, shop, {
    idempotencyKey: randomUUID(),
    customer: { name: "Ravi", phone: "9876543210" },
    items: [{ name: "Rice", qty: 2, pricePaise: 6000 }],
  });

export async function cleanUp() {
  await boss.stop({ graceful: false });
  await pool.end();
  await admin.query(`DROP DATABASE ${DB} WITH (FORCE)`);
  await admin.end();
  await rm(config.storageDir, { recursive: true, force: true });
}
