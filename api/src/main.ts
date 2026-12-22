import { config } from "./config.ts";
import { migrate, pool } from "./db.ts";
import { reportDatabaseMetrics, startMetricsServer } from "./metrics.ts";
import { createBoss, startBoss } from "./queue.ts";
import { buildServer } from "./server.ts";

await migrate();
const boss = createBoss("api");
await startBoss(boss);
const app = buildServer(boss);
await app.listen({ port: config.apiPort, host: "0.0.0.0" });
reportDatabaseMetrics();
const metrics = startMetricsServer(config.apiMetricsPort);
console.log(`API ready on ${config.apiUrl}`);

const stop = async () => {
  metrics.close();
  await app.close();
  await boss.stop();
  await pool.end();
  process.exit(0);
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
