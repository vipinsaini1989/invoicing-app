import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Business, LoginResponse, MeResponse } from "./types.ts";
import { z } from "zod";
import { config } from "./config.ts";
import { type Db, pool } from "./db.ts";
import { AppError } from "./errors.ts";
import type { RateLimits } from "./rate-limit.ts";

export const phoneSchema = z.string().regex(/^[6-9]\d{9}$/, "Enter a 10-digit mobile number");
const nameSchema = z.string().trim().min(1).max(100);
const loginSchema = z.object({ phone: phoneSchema, otp: z.string(), shopName: nameSchema.optional() });
const updateSchema = z.object({
  name: nameSchema.optional(),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/, "Enter a valid 15-character GSTIN")
    .nullable()
    .optional(),
  address: z.string().trim().max(300).nullable().optional(),
  taxRatePercent: z.number().min(0).max(40).multipleOf(0.01).optional(),
});

interface BusinessRow {
  id: string;
  name: string;
  phone: string;
  gstin: string | null;
  address: string | null;
  tax_rate_percent: number;
  plan: Business["plan"];
}

export const toBusiness = (r: BusinessRow): Business => ({
  id: r.id,
  name: r.name,
  phone: r.phone,
  gstin: r.gstin,
  address: r.address,
  taxRatePercent: r.tax_rate_percent,
  plan: r.plan,
});

const hashToken = (token: string) => createHash("sha256").update(token).digest();
const bearer = (req: FastifyRequest) => /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];

export async function requireBusiness(req: FastifyRequest): Promise<Business> {
  const token = bearer(req);
  if (token) {
    const { rows } = await pool.query(
      `SELECT b.* FROM sessions s JOIN businesses b ON b.id = s.business_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [hashToken(token)],
    );
    if (rows[0]) return toBusiness(rows[0]);
  }
  throw new AppError(401, "unauthorized", "Please log in again");
}

/** Counts from the 1st of the month, Indian time. */
export async function invoicesThisMonth(db: Db, businessId: string): Promise<number> {
  const { rows } = await db.query(
    `SELECT count(*) AS n FROM invoices WHERE business_id = $1
     AND created_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'`,
    [businessId],
  );
  return rows[0].n;
}

export async function createSession(businessId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await pool.query("INSERT INTO sessions VALUES ($1, $2, now() + interval '30 days')", [hashToken(token), businessId]);
  return token;
}

async function me(business: Business): Promise<MeResponse> {
  return {
    business,
    usage: {
      invoicesThisMonth: await invoicesThisMonth(pool, business.id),
      monthlyLimit: business.plan === "FREE" ? config.freeMonthlyInvoices : null,
    },
  };
}

export function authRoutes(app: FastifyInstance, limits: RateLimits): void {
  app.post("/auth/otp", async (req, reply) => {
    const { phone } = z.object({ phone: phoneSchema }).parse(req.body);
    await limits.hit("loginIp", req.ip);
    await limits.hit("otpPhone", phone);
    return reply.code(204).send(); // Fake: the code is always config.fakeOtp.
  });

  app.post("/auth/login", async (req): Promise<LoginResponse> => {
    const { phone, otp, shopName } = loginSchema.parse(req.body);
    // Counted before checking the OTP, so guesses sent all at once are limited too.
    await limits.hit("loginIp", req.ip);
    await limits.hit("loginPhone", phone);
    if (otp !== config.fakeOtp) throw new AppError(401, "wrong_otp", "Wrong OTP");
    await Promise.all([limits.reset("loginPhone", phone), limits.reset("otpPhone", phone)]);
    let { rows } = await pool.query("SELECT * FROM businesses WHERE phone = $1", [phone]);
    if (!rows[0]) {
      if (!shopName) throw new AppError(422, "shop_name_required", "Enter your shop name");
      ({ rows } = await pool.query(
        `INSERT INTO businesses (name, phone) VALUES ($1, $2)
         ON CONFLICT (phone) DO UPDATE SET phone = excluded.phone RETURNING *`,
        [shopName, phone],
      ));
    }
    const business = toBusiness(rows[0]);
    return { token: await createSession(business.id), business };
  });

  app.post("/auth/logout", async (req, reply) => {
    const token = bearer(req);
    if (token) await pool.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
    return reply.code(204).send();
  });

  app.get("/me", async (req): Promise<MeResponse> => me(await requireBusiness(req)));

  // Demo only: a real app changes the plan when the subscription payment is confirmed, never on request.
  app.post("/me/plan", async (req): Promise<MeResponse> => {
    const { id } = await requireBusiness(req);
    const { plan } = z.object({ plan: z.enum(["FREE", "PAID"]) }).parse(req.body);
    const { rows } = await pool.query("UPDATE businesses SET plan = $2 WHERE id = $1 RETURNING *", [id, plan]);
    return me(toBusiness(rows[0]));
  });

  app.patch("/me", async (req): Promise<Business> => {
    const current = await requireBusiness(req);
    const next = { ...current, ...updateSchema.parse(req.body) };
    const { rows } = await pool.query(
      "UPDATE businesses SET name = $2, gstin = $3, address = $4, tax_rate_percent = $5 WHERE id = $1 RETURNING *",
      [current.id, next.name, next.gstin || null, next.address || null, next.taxRatePercent],
    );
    return toBusiness(rows[0]);
  });
}
