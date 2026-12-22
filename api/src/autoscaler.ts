// Runs workers on this machine and changes how many there are, by how long jobs wait.
// In production KEDA (Kubernetes) or ECS autoscaling does this, across machines.
import { type ChildProcess, spawn } from "node:child_process";
import { config } from "./config.ts";
import { pool } from "./db.ts";
import { readQueues } from "./metrics.ts";
import { decideWorkers, type ScalingState } from "./scaling.ts";

const CHECK_MS = 2000;
const { scaling } = config;
/** Slot number to worker. The slot sets its metrics port, so Prometheus knows where to look. */
const workers = new Map<number, ChildProcess>();
const state: ScalingState = { lastAddedAt: 0, quietSince: null };
let stopping = false;

function add(): void {
  let slot = 0;
  while (workers.has(slot)) slot++;
  const child = spawn(process.execPath, ["--import", "tsx", "src/worker.ts"], {
    // The ipc channel closes if this process dies, and the worker then stops too.
    stdio: ["ignore", "inherit", "inherit", "ipc"],
    env: {
      ...process.env,
      WORKER_METRICS_PORT: String(config.workerMetricsPort + slot),
      // Up to 15 connections each, so the most workers and the API fit in Postgres's default of 100.
      DB_POOL_SIZE: "10",
      QUEUE_POOL_SIZE: "5",
    },
  });
  workers.set(slot, child);
  child.once("exit", (code) => {
    if (workers.get(slot) !== child) return;
    workers.delete(slot);
    if (!stopping && !leaving.has(child)) console.error(`Worker ${slot + 1} stopped unexpectedly (${code}); the queue will retry its jobs`);
  });
}

/** Lets the newest worker finish its current jobs, then stop. Its slot stays taken until it has. */
const leaving = new Set<ChildProcess>();
function remove(): void {
  const child = [...workers.values()].filter((c) => !leaving.has(c)).at(-1);
  if (!child) return;
  leaving.add(child);
  child.once("exit", () => leaving.delete(child));
  child.kill("SIGTERM");
}

async function check(): Promise<void> {
  const queues = await readQueues();
  const oldest = Math.max(...queues.filter((q) => q.queue !== "receipt").map((q) => q.oldestSeconds));
  const now = workers.size - leaving.size;
  const wanted = decideWorkers(scaling, state, Date.now() / 1000, now, oldest);
  // A worker still on its way out holds its connections, so it counts towards the maximum.
  for (let n = now; n < wanted && workers.size < scaling.max; n++) add();
  if (wanted < now) remove();
  if (wanted !== now) console.log(`Workers ${now} -> ${wanted} (oldest job waited ${oldest.toFixed(1)} sec)`);
}

for (let i = 0; i < scaling.min; i++) add();
console.log(`Autoscaler ready: ${scaling.min} to ${scaling.max} workers, adding one when a job waits over ${scaling.upAfterSeconds} sec`);

let timer = setTimeout(function tick() {
  // If the database can't be read, keep the workers we have.
  check()
    .catch((err: Error) => console.error("Could not check the queue:", err.message))
    .finally(() => {
      if (!stopping) timer = setTimeout(tick, CHECK_MS);
    });
}, CHECK_MS);

const stop = async () => {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  const running = [...workers.values()];
  await Promise.all(running.map((c) => new Promise((done) => { c.once("exit", done); c.kill("SIGTERM"); })));
  await pool.end();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
