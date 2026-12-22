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
  dbPoolSize: Number(env.DB_POOL_SIZE ?? 20),
  queuePoolSize: Number(env.QUEUE_POOL_SIZE ?? 10),
  /** On stop, how long /health says no before requests are refused. Behind a load balancer only. */
  drainMs: Number(env.DRAIN_MS ?? 0),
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
  /** Makes the local stand-ins for S3 and the gateway as slow as a real network call. For load tests. */
  simulatedNetworkMs: Number(env.SIMULATED_NETWORK_MS ?? 0),
  scaling: {
    min: Number(env.WORKERS_MIN ?? 1),
    max: Number(env.WORKERS_MAX ?? 4),
    upAfterSeconds: Number(env.WORKERS_UP_AFTER_SECONDS ?? 10),
    upEverySeconds: 5,
    downAfterSeconds: Number(env.WORKERS_DOWN_AFTER_SECONDS ?? 60),
  },
  fakeOtp: "123456",
};
