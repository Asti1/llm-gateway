import Redis from "ioredis";
import { ChatResponse } from "./types";
import { costMicroUsd } from "./pricing";

export class UsageTracker {
  constructor(private readonly redis: Redis) {}

  record(clientKey: string, result: ChatResponse): void {
    const key = `usage:${clientKey}`;
    const micro = costMicroUsd(result.model, result.usage);

    const tx = this.redis.multi();
    tx.hincrby(key, "requests", 1);
    if (result.cached) {
      tx.hincrby(key, "cachedRequests", 1);
      tx.hincrby(key, "savedMicroUsd", micro);
    } else {
      tx.hincrby(key, "inputTokens", result.usage.inputTokens);
      tx.hincrby(key, "outputTokens", result.usage.outputTokens);
      tx.hincrby(key, "spentMicroUsd", micro);
    }
    tx.exec().catch((err) =>
      console.warn("[usage] write failed:", err.message),
    );
  }

  async get(clientKey: string) {
    const raw = await this.redis.hgetall(`usage:${clientKey}`);
    const n = (field: string) => Number(raw[field] ?? 0);

    const spent = n("spentMicroUsd");
    const saved = n("savedMicroUsd");
    return {
      requests: n("requests"),
      cachedRequests: n("cachedRequests"),
      inputTokens: n("inputTokens"),
      outputTokens: n("outputTokens"),
      spentUsd: spent / 1_000_000,
      savedUsd: saved / 1_000_000,
      savingsPercent:
        spent + saved === 0
          ? 0
          : Math.round((saved / (spent + saved)) * 1000) / 10,
    };
  }
}
