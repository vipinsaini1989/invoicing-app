// Runs a real Postgres from npm binaries, for machines without Docker.
import EmbeddedPostgres from "embedded-postgres";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { config } from "../src/config.ts";

const url = new URL(config.databaseUrl);
const databaseDir = fileURLToPath(new URL("../../.data/pg", import.meta.url));
const db = new EmbeddedPostgres({
  databaseDir,
  port: Number(url.port),
  user: url.username,
  password: url.password,
  persistent: true,
  autoRehydrateSymlinks: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  onLog: () => {},
});

const fresh = !existsSync(`${databaseDir}/PG_VERSION`);
if (fresh) await db.initialise();
await db.start();
if (fresh) await db.createDatabase(url.pathname.slice(1));
console.log(`Postgres ready on port ${url.port} (Ctrl+C to stop)`);

const stop = async () => {
  await db.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
setInterval(() => {}, 1 << 30);
