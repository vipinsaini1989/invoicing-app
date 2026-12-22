import Fastify, { type FastifyInstance } from "fastify";
import type { ApiError } from "./types.ts";
import type { PgBoss } from "pg-boss";
import { ZodError } from "zod";
import { authRoutes } from "./auth.ts";
import { AppError } from "./errors.ts";
import { fakeGatewayRoutes } from "./gateway.ts";
import { pool } from "./db.ts";
import { measureRequests } from "./metrics.ts";
import { invoiceRoutes } from "./invoices.ts";
import { paymentRoutes } from "./payments.ts";
import { publicRoutes } from "./public.ts";
import { createRateLimits } from "./rate-limit.ts";
import { config } from "./config.ts";

declare module "fastify" {
  interface FastifyInstance {
    /** True once this server is about to stop. */
    draining: boolean;
  }
}

export function buildServer(boss: PgBoss, valkeyUrl = config.valkeyUrl): FastifyInstance {
  // Believe X-Forwarded-For only from a proxy on this machine; anyone else could fake their IP.
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "warn" }, trustProxy: "loopback" });
  app.decorate("draining", false);
  const limits = createRateLimits(valkeyUrl);
  app.addHook("onClose", async () => limits.close());

  measureRequests(app);

  app.setErrorHandler((err, req, reply) => {
    const send = (status: number, code: ApiError["error"]["code"], message: string) =>
      reply.code(status).send({ error: { code, message } } satisfies ApiError);
    if (err instanceof AppError && err.retryAfterSeconds) reply.header("retry-after", err.retryAfterSeconds);
    if (err instanceof AppError) return send(err.status, err.code, err.message);
    if (err instanceof ZodError) return send(400, "invalid_request", err.issues[0]?.message ?? "Invalid request");
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return send(status, "invalid_request", (err as Error).message);
    req.log.error(err);
    return send(500, "internal", "Something went wrong. Please try again.");
  });
  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send({ error: { code: "not_found", message: "Not found" } } satisfies ApiError),
  );

  // For a load balancer: false means "send requests elsewhere". Valkey is left out, as we work without it.
  app.get("/health", async (req, reply) => {
    if (app.draining) return reply.code(503).send({ ok: false });
    try {
      const timeout = AbortSignal.timeout(2000);
      await Promise.race([
        pool.query("SELECT 1"),
        new Promise((_, reject) => timeout.addEventListener("abort", () => reject(new Error("Database too slow")))),
      ]);
      return { ok: true };
    } catch (err) {
      req.log.error(err, "Health check failed");
      return reply.code(503).send({ ok: false });
    }
  });
  authRoutes(app, limits);
  invoiceRoutes(app, boss, limits);
  publicRoutes(app, limits);
  paymentRoutes(app, boss);
  fakeGatewayRoutes(app);
  return app;
}
