import { config } from "./config.ts";
import { migrate, openConnections, pool } from "./db.ts";
import { reportDatabaseMetrics, startMetricsServer } from "./metrics.ts";
import { createBoss, startBoss } from "./queue.ts";
import { buildServer } from "./server.ts";

await migrate();
const boss = createBoss("api");
await startBoss(boss);
await openConnections();
const app = buildServer(boss);
await app.listen({ port: config.apiPort, host: "0.0.0.0" });
reportDatabaseMetrics();
const metrics = startMetricsServer(config.apiMetricsPort);
console.log(`API ready on ${config.apiUrl}`);

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  // First let the load balancer send new requests elsewhere, then finish the ones already here.
  app.draining = true;
  await new Promise((r) => setTimeout(r, config.drainMs));
  metrics.close();
  await app.close();
  await boss.stop();
  await pool.end();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
// Started by api-servers.ts: stop if it dies.
process.on("disconnect", stop);
