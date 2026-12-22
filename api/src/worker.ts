import type { PgBoss, WorkOptions } from "pg-boss";
import { config } from "./config.ts";
import { migrate, pool } from "./db.ts";
import { makePdf, makeQr, requeueUnfinished, sendReceipt } from "./jobs.ts";
import { measureJob, startMetricsServer } from "./metrics.ts";
import { recheckPayments } from "./payments.ts";
import { createBoss, type QueueName, startBoss } from "./queue.ts";

type InvoiceJob = { invoiceId: string };

async function handle(boss: PgBoss, queue: QueueName, batchSize: number, run: (invoiceId: string) => Promise<void>) {
  await boss.work<InvoiceJob, unknown, WorkOptions & { perJobResults: true }>(
    queue,
    // NOTIFY wakes an idle worker; full batches keep a busy one fetching without a pause.
    { batchSize, perJobResults: true, burstWhenBatchFull: true, notifyPollingIntervalSeconds: 5 },
    (jobs) =>
      Promise.all(
        jobs.map(async (job) => {
          try {
            await measureJob(queue, () => run(job.data.invoiceId));
            return { id: job.id, status: "completed" as const };
          } catch (err) {
            const message = (err as Error).message;
            console.error(`${queue} job failed for invoice ${job.data.invoiceId}, attempt ${job.retryCount + 1}: ${message}`);
            return { id: job.id, status: "failed" as const, output: { message } };
          }
        }),
      ),
  );
}

await migrate();
const boss = createBoss("worker");
await startBoss(boss);
await handle(boss, "qr", 20, makeQr);
await handle(boss, "pdf", 20, makePdf);
await handle(boss, "receipt", 10, sendReceipt);
await boss.work("recheck", async () => {
  const recovered = await recheckPayments(boss);
  if (recovered) console.log(`Recovered ${recovered} payment(s) with missed webhooks`);
  await requeueUnfinished(boss);
});
await boss.schedule("recheck", "* * * * *");
const metrics = startMetricsServer(config.workerMetricsPort);
console.log("Worker ready");

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  metrics.close();
  await boss.stop();
  await pool.end();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
// Started by the autoscaler: stop if it dies.
process.on("disconnect", stop);
