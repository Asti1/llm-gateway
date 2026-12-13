import "dotenv/config";
import autocannon from "autocannon";
import Redis from "ioredis";
import { appendFileSync } from "fs";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const KEY = "dev-key-1";
const DURATION = Number(process.env.DURATION ?? 20);
const CONNECTIONS = Number(process.env.CONNECTIONS ?? 50);
const REPEAT_RATIO = Number(process.env.REPEAT_RATIO ?? 0.8);
const POOL = Number(process.env.POOL_SIZE ?? 50);
const label = process.argv[2] ?? "run";

async function getJson(path: string): Promise<Record<string, any>> {
  const res = await fetch(BASE + path, { headers: { "x-api-key": KEY } });
  return (await res.json()) as Record<string, any>;
}

function makeBody(counter: number): string {
  const repeated = Math.random() < REPEAT_RATIO;
  const text = repeated
    ? `shared question ${Math.floor(POOL * Math.random() ** 2)}`
    : `unique question ${Date.now()}-${counter}`;
  return JSON.stringify({
    model: "claude-sonnet-5-5",
    temperature: 0,
    messages: [{ role: "user", content: text }],
  });
}

async function main() {
  const redis = new Redis(process.env.REDIS_URL!);
  const cached = await redis.keys("cache:*");
  if (cached.length) await redis.del(...cached);
  await redis.del(
    "cachestats:hits",
    "cachestats:misses",
    `usage:${KEY}`,
    `rl:${KEY}`,
  );

  let counter = 0;
  const result = await autocannon({
    url: BASE,
    connections: CONNECTIONS,
    duration: DURATION,
    requests: [
      {
        method: "POST",
        path: "/v1/chat",
        headers: { "content-type": "application/json", "x-api-key": KEY },
        setupRequest: (req) => {
          req.body = makeBody(counter++);
          return req;
        },
      },
    ],
  });

  const stats = await getJson("/stats");
  const usage = await getJson("/usage");
  const total = result.requests.total;

  const summary = {
    label,
    durationSec: DURATION,
    connections: CONNECTIONS,
    repeatRatio: REPEAT_RATIO,
    totalRequests: total,
    requestsPerSec: Math.round(result.requests.average),
    latencyMs: {
      p50: result.latency.p50,
      p90: result.latency.p90,
      p99: result.latency.p99,
    },
    errorRatePercent:
      Math.round(((result.non2xx + result.errors) / total) * 1000) / 10,
    cacheHitRate: stats.hitRate ?? null,
    spentUsd: usage.spentUsd,
    savedUsd: usage.savedUsd,
  };

  console.log(JSON.stringify(summary, null, 2));
  appendFileSync("bench/results.jsonl", JSON.stringify(summary) + "\n");
  await redis.quit();
}

main();
