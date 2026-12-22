// A month-end burst, once with one worker and once with the autoscaler. Needs only Postgres.
// Saving a PDF and creating a payment order each take 300 ms here, as if over a network. Without that,
// a PDF is 4 ms of pure CPU, and workers sharing one laptop's CPU only slow each other down.
// Adds workers after 2 seconds instead of 10, so the whole run stays short.
// Usage: npm run load:scale
import { spawn } from "node:child_process";
import { cleanUp, create, newShop, pool } from "./bench.ts";

const COUNT = Number(process.env.SCALE_COUNT ?? 1200);
const SHOPS = 50;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function run(max: number) {
  const shops = await Promise.all(Array.from({ length: SHOPS }, newShop));
  await Promise.all(Array.from({ length: COUNT }, (_, i) => create(shops[i % SHOPS]!)));
  const ids = shops.map((s) => s.id);
  // The backlog starts now, not while it was being created.
  await pool.query("UPDATE pgboss.job SET created_on = now(), start_after = now() WHERE state = 'created'");
  const scaler = spawn(process.execPath, ["--import", "tsx", "src/autoscaler.ts"], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, WORKERS_MAX: String(max), WORKERS_UP_AFTER_SECONDS: "2", WORKERS_DOWN_AFTER_SECONDS: "3", WORKER_METRICS_PORT: "9112", SIMULATED_NETWORK_MS: "300" },
  });
  let workers = 1;
  let most = 1;
  scaler.stdout.on("data", (text) => {
    for (const [line, to] of String(text).matchAll(/Workers \d+ -> (\d+).*/g)) {
      workers = Number(to);
      most = Math.max(most, workers);
      console.log(`  ${line}`);
    }
  });
  const waitFor = async (what: string, done: () => Promise<boolean> | boolean) => {
    const deadline = Date.now() + 60_000;
    while (!(await done())) {
      if (Date.now() > deadline) throw new Error(`${what}: not within 60 sec`);
      await sleep(200);
    }
  };
  let connections = 0;
  await waitFor("PDFs and QR codes", async () => {
    const { rows } = await pool.query(
      `SELECT count(*) AS n, (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()) AS connections
       FROM invoices WHERE business_id = ANY($1) AND (pdf_status <> 'READY' OR qr_status <> 'READY')`,
      [ids],
    );
    connections = Math.max(connections, rows[0].connections);
    return rows[0].n === 0;
  });
  const { rows } = await pool.query(
    "SELECT extract(epoch FROM max(pdf_ready_at) - min(pdf_ready_at))::float8 AS seconds FROM invoices WHERE business_id = ANY($1)",
    [ids],
  );
  await waitFor("Back to one worker", () => workers === 1);
  const stopped = new Promise((r) => scaler.once("exit", r));
  scaler.kill("SIGTERM");
  await stopped;
  const jobs = await pool.query("SELECT count(*) AS n FROM pgboss.job WHERE retry_count > 0 OR state = 'failed'");
  await pool.query("DELETE FROM pgboss.job");
  return { seconds: rows[0].seconds as number, most, connections, retried: jobs.rows[0].n as number };
}

console.log(`${COUNT} invoices, one worker only`);
const fixed = await run(1);
console.log(`${COUNT} invoices, up to 4 workers`);
const scaled = await run(4);
await cleanUp();

console.log(`One worker:   all PDFs in ${fixed.seconds.toFixed(1)} sec`);
console.log(`Autoscaled:   all PDFs in ${scaled.seconds.toFixed(1)} sec, up to ${scaled.most} workers and ${scaled.connections} DB connections`);
const checks: [string, boolean][] = [
  ["workers were added, then removed again", scaled.most > 1],
  ["faster than one worker", scaled.seconds < fixed.seconds],
  ["no job was interrupted when workers stopped", fixed.retried + scaled.retried === 0],
];
for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
