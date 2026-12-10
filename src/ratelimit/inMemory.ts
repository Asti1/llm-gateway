import { RateLimitResult, RateLimiter } from "./limiter";

interface Bucket {
  tokens: number;
  lastRefill: number;
}

export class InMemoryTokenBucket implements RateLimiter {
  private buckets = new Map<string, Bucket>();
  constructor(
    private readonly capacity: number,
    private readonly refillPerSec: number,
  ) {}
  async take(key: string): Promise<RateLimitResult> {
    const now = Date.now();
    const bucket = this.buckets.get(key) ?? {
      tokens: this.capacity,
      lastRefill: now,
    };
    const elapsedSec = (now - bucket.lastRefill) / 1000;
    bucket.tokens = Math.min(
      this.capacity,
      bucket.tokens + elapsedSec * this.refillPerSec,
    );
    bucket.lastRefill = now;
    let allowed = false;
    let retryAfterMs = 0;
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      allowed = true;
    } else {
      retryAfterMs = Math.ceil(
        ((1 - bucket.tokens) / this.refillPerSec) * 1000,
      );
    }
    this.buckets.set(key, bucket);
    return { allowed, remaining: Math.floor(bucket.tokens), retryAfterMs };
  }
}
