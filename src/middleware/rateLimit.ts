import { Request, Response, NextFunction } from "express";
import { RateLimiter } from "../ratelimit/limiter";

export const rateLimit =
  (limiter: RateLimiter, capacity: number) =>
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const key = res.locals.clientKey as string;
      const result = await limiter.take(key);

      res.setHeader("X-RateLimit-Limit", capacity);
      res.setHeader("X-RateLimit-Remaining", result.remaining);

      if (!result.allowed) {
        res.setHeader("Retry-After", Math.ceil(result.retryAfterMs / 1000));
        res.status(429).json({
          error: "Rate limit exceeded",
          retryAfterMs: result.retryAfterMs,
        });
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
