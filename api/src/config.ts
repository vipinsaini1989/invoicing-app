import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const envFile = resolve(root, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const env = process.env;

// The OTP, gateway and WhatsApp are fakes with a well-known code and secret.
if (env.NODE_ENV === "production") {
  throw new Error("This build uses a fake OTP and payment gateway; replace them before running in production");
}

export const config = {
  databaseUrl: env.DATABASE_URL ?? "postgres://postgres:password@localhost:5433/invoicing",
  valkeyUrl: env.VALKEY_URL ?? "redis://localhost:6379",
  rateLimitPrefix: env.RATE_LIMIT_PREFIX ?? "limit",
  apiPort: Number(env.API_PORT ?? 4000),
  apiMetricsPort: Number(env.API_METRICS_PORT ?? 9101),
  workerMetricsPort: Number(env.WORKER_METRICS_PORT ?? 9102),
  metricsHost: env.METRICS_HOST ?? "127.0.0.1",
  apiUrl: env.API_URL ?? "http://localhost:4000",
  webUrl: env.WEB_URL ?? "http://localhost:5173",
  webhookSecret: env.GATEWAY_WEBHOOK_SECRET ?? "dev-webhook-secret",
  storageDir: resolve(root, env.STORAGE_DIR ?? ".data/files"),
  freeMonthlyInvoices: Number(env.FREE_MONTHLY_INVOICES ?? 50),
  fakeOtp: "123456",
};
