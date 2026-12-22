import Fastify, { type FastifyInstance } from "fastify";
import type { ApiError } from "@invoicing/shared";
import type { PgBoss } from "pg-boss";
import { ZodError } from "zod";
import { authRoutes } from "./auth.ts";
import { AppError } from "./errors.ts";
import { fakeGatewayRoutes } from "./gateway.ts";
import { invoiceRoutes } from "./invoices.ts";
import { webhookRoutes } from "./payments.ts";
import { publicRoutes } from "./public.ts";

export function buildServer(boss: PgBoss): FastifyInstance {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "warn" } });

  app.setErrorHandler((err, req, reply) => {
    const send = (status: number, code: ApiError["error"]["code"], message: string) =>
      reply.code(status).send({ error: { code, message } } satisfies ApiError);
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

  app.get("/health", async () => ({ ok: true }));
  authRoutes(app);
  invoiceRoutes(app, boss);
  publicRoutes(app);
  webhookRoutes(app, boss);
  fakeGatewayRoutes(app);
  return app;
}
