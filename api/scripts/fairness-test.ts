// One shop bulk-creates invoices, then 10 other shops create one each. How long does each side wait?
// Uses its own temporary database and worker, so nothing else needs to be running except Postgres.
// Usage: npm run load:fair
import { spawn } from "node:child_process";
import { cleanUp, create, newShop, pool } from "./bench.ts";

const BULK = Number(process.env.FAIR_BULK ?? 500);
const SMALL_SHOPS = 10;
const TIMEOUT_MS = 30_000;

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
  const worker = spawn(process.execPath, ["--import", "tsx", "src/worker.ts"], {
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, WORKER_METRICS_PORT: "0" },
  });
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

await cleanUp();
const ok = !mixed.left && !alone.left && mixed.small !== null && mixed.small < mixed.bulk / 2;
console.log(`${ok ? "PASS" : "FAIL"}  small shops don't wait behind the bulk shop`);
process.exit(ok ? 0 : 1);
