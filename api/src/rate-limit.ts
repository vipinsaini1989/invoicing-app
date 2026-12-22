import { Valkey } from "iovalkey";
import { RateLimiterMemory, RateLimiterRes, RateLimiterValkey } from "rate-limiter-flexible";
import { config } from "./config.ts";
import { AppError } from "./errors.ts";

/** At most `points` requests per key in each window of `duration` seconds. */
export const LIMITS = {
  // An OTP costs an SMS to send, and is short enough to guess.
  otpPhone: { points: 5, duration: 600 },
  loginPhone: { points: 5, duration: 600 },
  // Many phones share one IP on Indian mobile networks, so limits by IP stay loose.
  loginIp: { points: 100, duration: 600 },
  // An open customer page refreshes itself up to 40 times a minute.
  publicIp: { points: 600, duration: 60 },
  // Enough for a real bulk upload.
  createShop: { points: 600, duration: 60 },
} as const;

type LimitName = keyof typeof LIMITS;

export interface RateLimits {
  /** Counts one request. Throws a 429 once the key is over its limit. */
  hit(name: LimitName, key: string): Promise<void>;
  /** Forgets the count, e.g. after a correct OTP. */
  reset(name: LimitName, key: string): Promise<void>;
  close(): void;
}

/**
 * Counts live in Valkey so all API servers share them. If Valkey is down, each server counts
 * in its own memory instead: billing carries on, and logins stay protected.
 */
export function createRateLimits(valkeyUrl: string): RateLimits {
  const valkey = new Valkey(valkeyUrl, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    connectTimeout: 1000,
    commandTimeout: 250,
    retryStrategy: (attempt) => Math.min(attempt * 200, 5000),
  });
  let down = false;
  valkey.on("ready", () => {
    if (down) console.log("Valkey is back; rate limits are shared again");
    down = false;
  });
  valkey.on("error", (err) => {
    if (!down) console.error(`Valkey unavailable, counting rate limits in memory: ${err.message || "cannot connect"}`);
    down = true;
  });

  const limiter = (name: LimitName) => {
    const options = { ...LIMITS[name], keyPrefix: `${config.rateLimitPrefix}:${name}` };
    return new RateLimiterValkey({
      ...options,
      storeClient: valkey,
      rejectIfValkeyNotReady: true,
      insuranceLimiter: new RateLimiterMemory(options),
    });
  };
  const limiters = Object.fromEntries(Object.keys(LIMITS).map((n) => [n, limiter(n as LimitName)])) as Record<
    LimitName,
    RateLimiterValkey
  >;

  return {
    async hit(name, key) {
      try {
        await limiters[name].consume(key);
      } catch (err) {
        if (!(err instanceof RateLimiterRes)) throw err;
        const seconds = Math.max(1, Math.ceil(err.msBeforeNext / 1000));
        const wait = seconds < 60 ? "a minute" : `${Math.ceil(seconds / 60)} minutes`;
        throw new AppError(429, "rate_limited", `Too many tries. Please wait ${wait} and try again.`, seconds);
      }
    },
    async reset(name, key) {
      await limiters[name].delete(key);
    },
    close: () => valkey.disconnect(),
  };
}
