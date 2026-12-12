import "dotenv/config";
import express from "express";
import { auth } from "./middleware/auth";
import { validate } from "./middleware/validate";
import { ChatRequestSchema } from "./types";
import { AnthropicProvider } from "./providers/anthropic";
import { MockProvider } from "./providers/mock";
import { chatRouter } from "./routes/chat";
import { InMemoryTokenBucket } from "./ratelimit/inMemory";
import { rateLimit } from "./middleware/rateLimit";
import Redis from "ioredis";
import { RedisTokenBucket } from "./ratelimit/redis";
import { RetryProvider } from "./providers/retry";
import { FallbackProvider } from "./providers/fallback";

// const apiKey = process.env.ANTHROPIC_API_KEY;
// const provider = apiKey ? new AnthropicProvider(apiKey) : new MockProvider();
// console.log(`Using provider: ${provider.name}`);
// if (!apiKey) {
//   console.error("Missing ANTHROPIC_API_KEY");
//   process.exit(1);
// }
const apiKey = process.env.ANTHROPIC_API_KEY;
const primary = apiKey
  ? new AnthropicProvider(apiKey)
  : new MockProvider(
      "primary-mock",
      Number(process.env.PRIMARY_FAIL_RATE ?? 0),
    );
const backup = new MockProvider(
  "backup-mock",
  Number(process.env.BACKUP_FAIL_RATE ?? 0),
);

const retryOpts = { maxAttempts: 3, baseDelayMs: 200, maxDelayMs: 2000 };
const provider = new FallbackProvider([
  { provider: new RetryProvider(primary, retryOpts) },
  { provider: new RetryProvider(backup, retryOpts), model: "backup-model" },
]);
console.log(`Providers: ${primary.name} -> ${backup.name}`);

const CAPACITY = Number(process.env.RATE_LIMIT_CAPACITY ?? 5);
const REFILL_PER_SEC = Number(process.env.RATE_LIMIT_REFILL_PER_SEC ?? 1);
// const limiter = new InMemoryTokenBucket(CAPACITY, REFILL_PER_SEC);
const redisUrl = process.env.REDIS_URL;
const limiter = redisUrl
  ? new RedisTokenBucket(new Redis(redisUrl), CAPACITY, REFILL_PER_SEC)
  : new InMemoryTokenBucket(CAPACITY, REFILL_PER_SEC);
console.log(`Rate limiter: ${redisUrl ? "redis" : "in-memory"}`);
const app = express();
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.use(
  "/v1/chat",
  auth,
  rateLimit(limiter, CAPACITY),
  validate(ChatRequestSchema),
  chatRouter(provider),
);

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Gateway listening on ${port}`));
