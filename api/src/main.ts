import { config } from "./config.ts";
import { migrate, pool } from "./db.ts";
import { createBoss, startBoss } from "./queue.ts";
import { buildServer } from "./server.ts";

await migrate();
const boss = createBoss("api");
await startBoss(boss);
const app = buildServer(boss);
await app.listen({ port: config.apiPort, host: "0.0.0.0" });
console.log(`API ready on ${config.apiUrl}`);

const stop = async () => {
  await app.close();
  await boss.stop();
  await pool.end();
  process.exit(0);
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
