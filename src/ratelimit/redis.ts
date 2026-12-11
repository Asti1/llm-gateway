import Redis from "ioredis";
import { RateLimiter, RateLimitResult } from "./limiter";

const SCRIPT = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill = tonumber(ARGV[2])

local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)

local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts = tonumber(data[2])
if tokens == nil then
  tokens = capacity
  ts = now
end

local elapsed = math.max(0, now - ts) / 1000
tokens = math.min(capacity, tokens + elapsed * refill)

local allowed = 0
local retry = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  retry = math.ceil((1 - tokens) / refill * 1000)
end

redis.call('HSET', key, 'tokens', tokens, 'ts', now)
redis.call('PEXPIRE', key, math.ceil(capacity / refill * 1000) * 2)

return { allowed, math.floor(tokens), retry }
`;

export class RedisTokenBucket implements RateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly capacity: number,
    private readonly refillPerSec: number,
  ) {}

  async take(key: string): Promise<RateLimitResult> {
    const [allowed, remaining, retryAfterMs] = (await this.redis.eval(
      SCRIPT,
      1,
      `rl:${key}`,
      this.capacity,
      this.refillPerSec,
    )) as [number, number, number];

    return { allowed: allowed === 1, remaining, retryAfterMs };
  }
}
