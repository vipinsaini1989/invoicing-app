// Shops keep creating invoices while the API servers are replaced one by one, and then while one crashes.
// Uses its own temporary database and servers. Needs Postgres, Valkey and Caddy.
// Usage: npm run load:failover
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cleanUp, newShop, pool } from "./bench.ts";

const { createSession } = await import("../src/auth.ts");
const CLIENTS = 20;
const PORT = 4100;
const url = `http://localhost:${PORT}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let log = "";
const cluster = spawn(process.execPath, ["--import", "tsx", "src/api-servers.ts"], {
  stdio: ["ignore", "pipe", "ignore"],
  env: { ...process.env, API_PORT: String(PORT), API_URL: url, API_METRICS_PORT: "9141", RATE_LIMIT_PREFIX: `failover-${Date.now()}` },
});
cluster.stdout.on("data", (text) => (log += text));
async function waitFor(text: string, from = 0) {
  const deadline = Date.now() + 30_000;
  while (!log.slice(from).includes(text)) {
    if (Date.now() > deadline || cluster.exitCode !== null) throw new Error(`Never saw "${text}". Log:\n${log}`);
    await sleep(50);
  }
}

/** Creates invoices from every client until `event` is over. A failed create is retried with the same key. */
async function during(pauseMs: number, event: () => Promise<void>) {
  const shops = await Promise.all(
    Array.from({ length: CLIENTS }, async () => {
      const { id } = await newShop();
      return { id, token: await createSession(id) };
    }),
  );
  let running = true;
  let created = 0;
  let failed = 0;
  let slowest = 0;
  const clients = shops.map(async ({ token }) => {
    while (running) {
      const body = JSON.stringify({
        idempotencyKey: randomUUID(),
        customer: { name: "Ravi", phone: "9876543210" },
        items: [{ name: "Rice", qty: 2, pricePaise: 6000 }],
      });
      const started = Date.now();
      for (;;) {
        const res = await fetch(`${url}/invoices`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
          body,
        }).catch(() => null);
        await res?.arrayBuffer().catch(() => {});
        // 200 means the first try did save it, and only its reply was lost.
        if (res?.status === 201 || res?.status === 200) break;
        failed++;
        await sleep(100);
      }
      created++;
      slowest = Math.max(slowest, Date.now() - started);
      await sleep(pauseMs);
    }
  });
  await sleep(1000);
  await event();
  await sleep(1000);
  running = false;
  await Promise.all(clients);
  const { rows } = await pool.query(
    `SELECT sum(n)::int AS saved, bool_and(n = last) AS no_gaps, bool_and(n = numbers) AS no_repeats FROM (
       SELECT count(*) AS n, count(DISTINCT number) AS numbers, max(split_part(number, '/', 2)::int) AS last
       FROM invoices WHERE business_id = ANY($1) GROUP BY business_id) s`,
    [shops.map((s) => s.id)],
  );
  return { created, failed, slowest, saved: rows[0].saved as number, clean: rows[0].no_gaps && rows[0].no_repeats };
}

await waitFor("Two API servers ready");
const release = await during(100, async () => {
  cluster.kill("SIGHUP");
  await waitFor("Release done");
});
// No pause, so the server is busy with several requests at the moment it dies.
const crash = await during(0, async () => {
  const from = log.length;
  process.kill(Number([...log.matchAll(/API 1 starting on port \d+, pid (\d+)/g)].at(-1)![1]), "SIGKILL");
  await waitFor("API 1 starting", from);
  await sleep(1000);
});
const jobs = await pool.query("SELECT count(*) AS n FROM pgboss.job WHERE name IN ('pdf', 'qr')");
const stopped = new Promise((r) => cluster.once("exit", r));
cluster.kill("SIGTERM");
await stopped;
await cleanUp();

const line = (r: typeof release) => `${r.created} invoices, ${r.failed} failed tries, slowest ${r.slowest} ms`;
console.log(`Servers replaced one by one:  ${line(release)}`);
console.log(`One server killed:            ${line(crash)}`);
const checks: [string, boolean][] = [
  ["a release fails no requests", release.failed === 0],
  ["no invoice lost or doubled", release.saved === release.created && crash.saved === crash.created],
  ["no missing or repeated numbers", release.clean && crash.clean],
  ["every invoice has its PDF and QR job", jobs.rows[0].n === 2 * (release.saved + crash.saved)],
];
for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
