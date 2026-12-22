import { readdir, readFile } from "node:fs/promises";
import pg from "pg";
import { config } from "./config.ts";

// Amounts are capped far below 2^53, so bigint and numeric columns are safe as numbers.
pg.types.setTypeParser(pg.types.builtins.INT8, Number);
pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number);

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: config.dbPoolSize, keepAlive: true });
pool.on("error", (err) => console.error("Idle Postgres connection failed", err.message));

/**
 * Opens every connection and keeps it open. For the API only: otherwise they close after 10 idle
 * seconds, and the first requests of the next burst wait up to half a second to reopen them.
 */
export async function openConnections(): Promise<void> {
  pool.options.idleTimeoutMillis = 0;
  const clients = await Promise.all(Array.from({ length: config.dbPoolSize }, () => pool.connect()));
  for (const client of clients) client.release();
}

export type Db = pg.Pool | pg.PoolClient;

export async function transaction<T>(fn: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch((e: Error) => (broken = e));
    throw err;
  } finally {
    client.release(broken);
  }
}

/** Lets the servers start in any order: refused, still starting up, or database not created yet. */
async function waitForPostgres(): Promise<void> {
  const deadline = Date.now() + 60_000;
  for (let tries = 0; ; tries++) {
    try {
      await pool.query("SELECT 1");
      return;
    } catch (err) {
      const { code = "" } = err as { code?: string };
      if (!["ECONNREFUSED", "57P03", "3D000"].includes(code) || Date.now() > deadline) throw err;
      if (tries === 0) console.log("Waiting for Postgres...");
      await new Promise((r) => setTimeout(r, 300));
    }
  }
}

export async function migrate(): Promise<void> {
  await waitForPostgres();
  const dir = new URL("../migrations/", import.meta.url);
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  await transaction(async (tx) => {
    // API and worker may start together; only one migrates.
    await tx.query("SELECT pg_advisory_xact_lock(727001)");
    await tx.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)");
    const { rows } = await tx.query("SELECT name FROM schema_migrations");
    const done = new Set(rows.map((r) => r.name));
    for (const file of files.filter((f) => !done.has(f))) {
      await tx.query(await readFile(new URL(file, dir), "utf8"));
      await tx.query("INSERT INTO schema_migrations VALUES ($1)", [file]);
    }
  });
}
