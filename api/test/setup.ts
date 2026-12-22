// Points config at a throwaway database. Must be imported before anything from src/.
import pg from "pg";

const base = new URL(process.env.DATABASE_URL ?? "postgres://postgres:password@localhost:5433/postgres");
base.pathname = "/postgres";
const admin = new pg.Client({ connectionString: base.href });
await admin.connect();
await admin.query("DROP DATABASE IF EXISTS invoicing_test WITH (FORCE)");
await admin.query("CREATE DATABASE invoicing_test");
await admin.end();

base.pathname = "/invoicing_test";
process.env.DATABASE_URL = base.href;
// A fresh prefix each run, so counts from the last run don't carry over.
process.env.RATE_LIMIT_PREFIX = `test-${Date.now()}`;
process.env.API_PORT = "4010";
process.env.API_URL = "http://localhost:4010";
process.env.STORAGE_DIR = ".data/test-files";
process.env.FREE_MONTHLY_INVOICES = "3";
process.env.LOG_LEVEL = "silent";
