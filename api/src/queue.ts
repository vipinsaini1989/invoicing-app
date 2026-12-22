import { PgBoss } from "pg-boss";
import type pg from "pg";
import { config } from "./config.ts";

export type QueueName = "pdf" | "qr" | "receipt" | "recheck";

const retry = { retryLimit: 10, retryDelay: 2, retryBackoff: true, retryDelayMax: 300, expireInSeconds: 60 };

export function createBoss(role: "api" | "worker"): PgBoss {
  const boss = new PgBoss({
    connectionString: config.databaseUrl,
    max: role === "worker" ? config.queuePoolSize : 2,
    useListenNotify: role === "worker",
    supervise: role === "worker",
    schedule: role === "worker",
  });
  boss.on("error", (err) => console.error("Queue error:", err.message));
  return boss;
}

export async function startBoss(boss: PgBoss): Promise<void> {
  await boss.start();
  for (const name of ["pdf", "qr", "receipt"]) {
    await boss.createQueue(name, { ...retry, notify: true });
  }
  await boss.createQueue("recheck", { policy: "exclusive", retryLimit: 0, expireInSeconds: 300 });
}

/** Queues a job inside the caller's transaction: both commit or neither does. Higher priority runs first. */
export async function enqueue(
  boss: PgBoss,
  tx: pg.PoolClient,
  queue: QueueName,
  invoiceId: string,
  priority = 0,
): Promise<void> {
  await boss.send(queue, { invoiceId }, { priority, db: { executeSql: (text, values) => tx.query(text, values) } });
}
