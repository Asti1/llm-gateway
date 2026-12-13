import { createHash } from "crypto";
import Redis from "ioredis";
import { ChatRequest, ChatResponse } from "../types";
import { LLMProvider } from "./provider";

export interface CacheOptions {
  ttlSeconds: number;
  maxTemperature: number;
}

export class CacheProvider implements LLMProvider {
  private inflight = new Map<string, Promise<ChatResponse>>();

  constructor(
    private readonly inner: LLMProvider,
    private readonly redis: Redis,
    private readonly opts: CacheOptions,
  ) {}

  get name(): string {
    return this.inner.name;
  }

  private keyFor(req: ChatRequest): string {
    const canonical = JSON.stringify({
      model: req.model,
      messages: req.messages,
      maxTokens: req.maxTokens,
      temperature: req.temperature,
    });
    return "cache:" + createHash("sha256").update(canonical).digest("hex");
  }

  private count(field: "hits" | "misses") {
    this.redis.incr(`cachestats:${field}`).catch(() => {});
  }

  async complete(req: ChatRequest): Promise<ChatResponse> {
    if (req.temperature > this.opts.maxTemperature) {
      return this.inner.complete(req);
    }

    const key = this.keyFor(req);
    const started = Date.now();

    try {
      const hit = await this.redis.get(key);
      if (hit) {
        this.count("hits");
        const stored = JSON.parse(hit) as ChatResponse;
        return { ...stored, cached: true, latencyMs: Date.now() - started };
      }
    } catch (err) {
      console.warn(
        "[cache] read failed, continuing without cache:",
        (err as Error).message,
      );
    }

    let pending = this.inflight.get(key);
    if (!pending) {
      this.count("misses");
      pending = this.fetchAndStore(key, req).finally(() =>
        this.inflight.delete(key),
      );
      this.inflight.set(key, pending);
    }
    return pending;
  }

  private async fetchAndStore(
    key: string,
    req: ChatRequest,
  ): Promise<ChatResponse> {
    const result = await this.inner.complete(req);
    try {
      await this.redis.set(
        key,
        JSON.stringify(result),
        "EX",
        this.opts.ttlSeconds,
      );
    } catch (err) {
      console.warn("[cache] write failed:", (err as Error).message);
    }
    return result;
  }

  async stats() {
    const [hits, misses] = (
      await this.redis.mget("cachestats:hits", "cachestats:misses")
    ).map((v) => Number(v ?? 0));
    const total = hits + misses;
    return { hits, misses, hitRate: total === 0 ? 0 : hits / total };
  }
}
