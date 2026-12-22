import { PgBoss } from "pg-boss";
import type pg from "pg";
import { config } from "./config.ts";

export type QueueName = "pdf" | "qr" | "receipt" | "recheck";

const retry = { retryLimit: 10, retryDelay: 2, retryBackoff: true, retryDelayMax: 300, expireInSeconds: 60 };

export function createBoss(role: "api" | "worker"): PgBoss {
  const boss = new PgBoss({
    connectionString: config.databaseUrl,
    max: role === "worker" ? 10 : 2,
    useListenNotify: role === "worker",
    supervise: role === "worker",
    schedule: role === "worker",
  });
  boss.on("error", (err) => console.error("Queue error:", err));
  return boss;
}

export async function startBoss(boss: PgBoss): Promise<void> {
  await boss.start();
  for (const name of ["pdf", "qr", "receipt"]) {
    await boss.createQueue(name, { ...retry, notify: true });
  }
  await boss.createQueue("recheck", { policy: "exclusive", retryLimit: 0, expireInSeconds: 300 });
}

/** Queues a job inside the caller's transaction: both commit or neither does. */
export async function enqueue(
  boss: PgBoss,
  tx: pg.PoolClient,
  queue: QueueName,
  job: { invoiceId: string; businessId: string },
): Promise<void> {
  await boss.send(queue, job, {
    group: { id: job.businessId },
    db: { executeSql: (text, values) => tx.query(text, values) },
  });
}
