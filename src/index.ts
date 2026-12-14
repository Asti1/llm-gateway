import "dotenv/config";
import express from "express";
import Redis from "ioredis";

import { auth } from "./middleware/auth";
import { rateLimit } from "./middleware/rateLimit";
import { validate } from "./middleware/validate";
import { ChatRequestSchema } from "./types";

import { LLMProvider } from "./providers/provider";
import { AnthropicProvider } from "./providers/anthropic";
import { MockProvider } from "./providers/mock";
import { RetryProvider } from "./providers/retry";
import { CircuitBreakerProvider } from "./providers/breaker";
import { FallbackProvider } from "./providers/fallback";
import { CacheProvider } from "./providers/cache";

import { InMemoryTokenBucket } from "./ratelimit/inMemory";
import { RedisTokenBucket } from "./ratelimit/redis";
import { UsageTracker } from "./usage";
import { chatRouter } from "./routes/chat";

const app = express();
app.use(express.json({ limit: "1mb" }));

// Shared Redis connection (rate limiter, cache and usage tracking)
const redisUrl = process.env.REDIS_URL;
const redis = redisUrl ? new Redis(redisUrl) : undefined;

// Providers: real Anthropic if a key exists, otherwise mocks
const apiKey = process.env.ANTHROPIC_API_KEY;
const primary = apiKey
  ? new AnthropicProvider(apiKey)
  : new MockProvider(
      "primary-mock",
      Number(process.env.PRIMARY_FAIL_RATE ?? 0),
      Number(process.env.PRIMARY_DOWN_MS ?? 0),
    );
const backup = new MockProvider(
  "backup-mock",
  Number(process.env.BACKUP_FAIL_RATE ?? 0),
);

// Each provider gets retries, wrapped in a circuit breaker
const retryOpts = { maxAttempts: 3, baseDelayMs: 200, maxDelayMs: 2000 };
const breakerOpts = {
  failureThreshold: Number(process.env.BREAKER_THRESHOLD ?? 5),
  cooldownMs: Number(process.env.BREAKER_COOLDOWN_MS ?? 10000),
};
const primaryBreaker = new CircuitBreakerProvider(
  new RetryProvider(primary, retryOpts),
  breakerOpts,
);
const backupBreaker = new CircuitBreakerProvider(
  new RetryProvider(backup, retryOpts),
  breakerOpts,
);

// Fall back from primary to backup
const fallback = new FallbackProvider([
  { provider: primaryBreaker },
  { provider: backupBreaker, model: "backup-model" },
]);

// Cache sits outermost so a hit skips retries, breakers and fallback entirely
const cache = redis
  ? new CacheProvider(fallback, redis, {
      ttlSeconds: Number(process.env.CACHE_TTL_SECONDS ?? 3600),
      maxTemperature: Number(process.env.CACHE_MAX_TEMPERATURE ?? 0),
    })
  : undefined;
const provider: LLMProvider = cache ?? fallback;
console.log(
  `Providers: ${primary.name} -> ${backup.name}, cache: ${cache ? "on" : "off"}`,
);

// Usage and cost tracking
const usage = redis ? new UsageTracker(redis) : undefined;

// Rate limiter: Redis if available, otherwise in-memory
const CAPACITY = Number(process.env.RATE_LIMIT_CAPACITY ?? 5);
const REFILL_PER_SEC = Number(process.env.RATE_LIMIT_REFILL_PER_SEC ?? 1);
const limiter = redis
  ? new RedisTokenBucket(redis, CAPACITY, REFILL_PER_SEC)
  : new InMemoryTokenBucket(CAPACITY, REFILL_PER_SEC);
console.log(`Rate limiter: ${redis ? "redis" : "in-memory"}`);

app.get("/", (_req, res) => {
  res.json({
    name: "llm-gateway",
    description:
      "LLM gateway with rate limiting, caching, retries, circuit breaking and failover. Running on a simulated provider.",
    repo: "https://github.com/Asti1/llm-gateway",
    endpoints: ["POST /v1/chat", "GET /usage", "GET /stats", "GET /health"],
  });
});
app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.get("/stats", auth, async (_req, res) => {
  const cacheStats = cache ? await cache.stats() : { cache: "off" };
  res.json({
    ...cacheStats,
    breakers: [primaryBreaker.status, backupBreaker.status],
  });
});

app.get("/usage", auth, async (_req, res) => {
  if (!usage) {
    res.json({ usage: "off" });
    return;
  }
  res.json(await usage.get(res.locals.clientKey as string));
});

app.use(
  "/v1/chat",
  auth,
  rateLimit(limiter, CAPACITY),
  validate(ChatRequestSchema),
  chatRouter(provider, usage),
);

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Gateway listening on ${port}`));
