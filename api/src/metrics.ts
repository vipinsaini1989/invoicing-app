import { createServer, type Server } from "node:http";
import type { FastifyInstance } from "fastify";
import { collectDefaultMetrics, Gauge, Histogram, register } from "prom-client";
import { config } from "./config.ts";
import { pool } from "./db.ts";

// Prometheus reads these every few seconds and keeps the history; the app only holds current numbers.
// Labels must have few possible values: never a shop, invoice or phone.

collectDefaultMetrics();

const httpDuration = new Histogram({
  name: "http_request_duration_seconds",
  help: "Time to answer a request",
  labelNames: ["method", "route", "status"],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 1.5, 2, 3, 5, 10],
});

const jobDuration = new Histogram({
  name: "job_duration_seconds",
  help: "Time a worker spent on one job",
  labelNames: ["queue", "result"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 5, 30],
});

/** What the shop owner feels: invoice saved to PDF ready, waiting included. */
export const pdfReady = new Histogram({
  name: "pdf_ready_seconds",
  help: "Time from creating an invoice to its PDF being ready",
  buckets: [0.5, 1, 2, 5, 10, 20, 30, 60, 300],
});

/** Counts and times every request by its route pattern, e.g. /invoices/:id. */
export function measureRequests(app: FastifyInstance): void {
  // Alerts look for an increase, so the first rejected webhook only shows if the count starts at 0.
  for (const status of [400, 401, 404, 500]) httpDuration.zero({ method: "POST", route: "/webhooks/payment", status });
  app.addHook("onResponse", async (req, reply) => {
    const labels = { method: req.method, route: req.routeOptions.url ?? "unknown", status: reply.statusCode };
    httpDuration.observe(labels, reply.elapsedTime / 1000);
  });
}

export async function measureJob(queue: string, run: () => Promise<void>): Promise<void> {
  const stop = jobDuration.startTimer({ queue });
  try {
    await run();
    stop({ result: "ok" });
  } catch (err) {
    stop({ result: "failed" });
    throw err;
  }
}

interface QueueState {
  queue: string;
  waiting: number;
  oldestSeconds: number;
}

/** Jobs that could run now, per queue. "NOT blocked" lets Postgres use pg-boss's index of waiting jobs. */
export async function readQueues(): Promise<QueueState[]> {
  const { rows } = await pool.query(
    `SELECT q.name AS queue, w.n AS waiting, w.age AS "oldestSeconds"
     FROM unnest(ARRAY['pdf', 'qr', 'receipt']) AS q(name),
     LATERAL (
       SELECT count(*) AS n, coalesce(extract(epoch FROM now() - min(greatest(created_on, start_after))), 0)::float8 AS age
       FROM pgboss.job WHERE name = q.name AND state < 'active' AND NOT blocked AND start_after <= now()
     ) w`,
  );
  return rows;
}

/**
 * Numbers that live in the database, read when Prometheus asks. The API reports them, not the
 * worker, so a growing queue is still visible when every worker is dead.
 */
export function reportDatabaseMetrics(): void {
  // Both gauges come from one reading; each waits for it, or it could be shown before it is set.
  let reading: Promise<QueueState[]> | null = null;
  const read = () => (reading ??= readQueues().finally(() => (reading = null)));
  new Gauge({
    name: "queue_oldest_job_seconds",
    help: "How long the oldest waiting job has been ready to run",
    labelNames: ["queue"],
    async collect() {
      for (const q of await read()) this.set({ queue: q.queue }, q.oldestSeconds);
    },
  });
  new Gauge({
    name: "queue_waiting_jobs",
    help: "Jobs ready to run and not started",
    labelNames: ["queue"],
    async collect() {
      for (const q of await read()) this.set({ queue: q.queue }, q.waiting);
    },
  });
  new Gauge({
    name: "payments_needing_review",
    help: "Payments saved but not matched to an invoice",
    async collect() {
      this.set((await pool.query("SELECT count(*) AS n FROM payments WHERE review_reason IS NOT NULL")).rows[0].n);
    },
  });
}

/** Serves /metrics on its own port, on this machine only, so it is never reachable through the public API. */
export function startMetricsServer(port: number): Server {
  const server = createServer(async (req, res) => {
    if (req.url !== "/metrics") return void res.writeHead(404).end();
    try {
      const body = await register.metrics();
      res.writeHead(200, { "content-type": register.contentType }).end(body);
    } catch (err) {
      console.error("Metrics failed:", (err as Error).message);
      res.writeHead(500).end();
    }
  });
  // Monitoring must never take the app down with it.
  server.on("error", (err) => console.error(`Metrics not available: ${err.message}`));
  server.listen(port, config.metricsHost);
  return server;
}
