# LLM Gateway

A small HTTP gateway that sits between applications and LLM providers. Applications call one endpoint with one request format; the gateway handles authentication, rate limiting, caching, retries, provider failover and cost tracking.

## Live demo

**https://llm-gateway-459g.onrender.com** (health check: `/health`)

The demo runs on a **simulated provider**, so no real model is called and nothing costs money. Rate limiting, caching, retries, circuit breaking, failover and usage tracking are all real and run against a hosted Redis.

Request has an API key provided. Run it locally (see Quickstart).

```bash
curl -X POST https://llm-gateway-459g.onrender.com/v1/chat \
  -H "content-type: application/json" -H "x-api-key: 4391672e84d5df3e746af9e8789d03ff" \
  -d '{"model":"claude-sonnet-5-5","temperature":0,"messages":[{"role":"user","content":"Say hello"}]}'
```

Send the same request twice: the second response has `"cached": true` and returns in a few milliseconds. `GET /usage` shows tokens, spend and savings for your key, and `GET /stats` shows the cache hit rate and circuit breaker states.

The service is on a free tier and sleeps when idle, so the first request after a quiet period can take 30 seconds or more.

## Architecture

```
caller
  |
  v
auth -> rate limit (Redis) -> validate -> chat route
                                              |
                                              v
                                   cache (Redis, exact match)
                                              |
                                              v
                                   fallback across providers
                                     |                  |
                          circuit breaker        circuit breaker
                                |                       |
                             retries                 retries
                                |                       |
                            primary                  backup
```

Every layer below the route implements the same `LLMProvider` interface, so layers wrap each other like decorators and the route never knows how many are stacked underneath.

## Features

- **API-key auth** with per-key rate limiting. Token bucket implemented as an atomic Lua script in Redis, so the limit holds across multiple gateway instances.
- **Retries** with exponential backoff and full jitter. Only errors marked retryable (network failures, 429, 5xx) are retried.
- **Circuit breaker** per provider (closed, open, half-open with a single probe request) so a dead provider is skipped instead of retried on every request.
- **Provider fallback** from a primary to a backup, with per-provider model names.
- **Exact-match cache** in Redis. Keyed by a hash of model, messages, max tokens and temperature. Only requests at or below a configurable temperature are cached (default 0). Concurrent identical requests are coalesced into one provider call.
- **Usage and cost tracking** per API key: tokens, estimated spend, and spend avoided by cache hits (stored as integer micro-dollars to avoid floating-point drift).

## Quickstart

Requires Node 18+ and Redis.

```bash
brew install redis && brew services start redis   # or: docker run -d -p 6379:6379 redis
npm install
```

Create a `.env` file:

```
CLIENT_API_KEYS=dev-key-1,dev-key-2
REDIS_URL=redis://localhost:6379
ANTHROPIC_API_KEY=            # leave empty to use the built-in mock provider
```

```bash
npm run dev
curl -X POST http://localhost:3000/v1/chat \
  -H "content-type: application/json" -H "x-api-key: dev-key-1" \
  -d '{"model":"claude-sonnet-5-5","temperature":0,"messages":[{"role":"user","content":"Say hello"}]}'
```

## Endpoints

| Endpoint        | Purpose                                             |
| --------------- | --------------------------------------------------- |
| `POST /v1/chat` | Send a chat request (requires `x-api-key`)          |
| `GET /usage`    | Tokens, spend and cache savings for the calling key |
| `GET /stats`    | Cache hit rate and circuit breaker states           |
| `GET /health`   | Liveness check                                      |

## Configuration

| Variable                                                                      | Default | Meaning                                              |
| ----------------------------------------------------------------------------- | ------- | ---------------------------------------------------- |
| `RATE_LIMIT_CAPACITY`                                                         | 5       | Bucket size (max burst) per key                      |
| `RATE_LIMIT_REFILL_PER_SEC`                                                   | 1       | Sustained requests per second per key                |
| `CACHE_TTL_SECONDS`                                                           | 3600    | Cache entry lifetime                                 |
| `CACHE_MAX_TEMPERATURE`                                                       | 0       | Highest temperature that is cached (-1 disables)     |
| `BREAKER_THRESHOLD`                                                           | 5       | Consecutive failures before the circuit opens        |
| `BREAKER_COOLDOWN_MS`                                                         | 10000   | Time before a probe request is allowed               |
| `PRIMARY_FAIL_RATE`, `BACKUP_FAIL_RATE`, `PRIMARY_DOWN_MS`, `MOCK_LATENCY_MS` | 0       | Failure and latency injection for the mock providers |

## Benchmarks

Setup: Apple M1 laptop, gateway, Redis and load generator (autocannon) all on the same machine, 50 concurrent connections, 20 seconds per run, temperature 0. The provider is a **simulated** one with 200 ms latency unless noted, so these numbers describe the gateway, not a real model. Caches are cleared before each run. Each row is a single run. Reproduce with `npx tsx bench/run.ts "<label>"` (see `bench/results.jsonl` for raw output).

| Scenario                                         | Req/s | p50        | p99      | Errors | Cache hit rate |
| ------------------------------------------------ | ----- | ---------- | -------- | ------ | -------------- |
| Baseline, cache off                              | 228   | 218 ms     | 253 ms   | 0%     | n/a            |
| Cache on, 20% repeated prompts                   | 290   | 207 ms     | 250 ms   | 0%     | 19.3%          |
| Cache on, 50% repeated prompts                   | 467   | 200 ms     | 257 ms   | 0%     | 48.9%          |
| Cache on, 80% repeated prompts                   | 1,198 | under 1 ms | 206 ms   | 0%     | 79.9%          |
| Primary failing 50%, retries + fallback          | 104   | 258 ms     | 1,304 ms | 0%     | n/a            |
| Primary fully down, no circuit breaker           | 44    | 1,106 ms   | 1,368 ms | 0%     | n/a            |
| Primary fully down, with circuit breaker         | 222   | 213 ms     | 974 ms   | 0%     | n/a            |
| Gateway overhead only (0 ms provider), cache off | 8,000 | 5 ms       | 11 ms    | 0%     | n/a            |
| Gateway overhead only (0 ms provider), cache on  | 7,535 | 5 ms       | 12 ms    | 0%     | 80.0%          |

Takeaways:

- **Cache savings equal the repeat rate.** The cache only saves what repeats, so the real-world benefit depends on actual traffic. The 80% figure is an assumed workload, not a measurement of production traffic.
- **The circuit breaker fixes the cost of an outage.** Without it, every request spent about 900 ms retrying a dead provider. With it, steady-state throughput is within 3% of the healthy baseline. The p99 is still high because the first ~50 concurrent requests all take the slow path before the breaker opens.
- **Caching adds Redis calls**, so with an instant provider it is slightly slower than no cache. It pays off when provider latency exceeds a Redis round trip.

## Design decisions and trade-offs

- **Interfaces everywhere.** Providers and rate limiters are interfaces. Retries, breakers, fallback and caching are wrappers, so each can be tested alone and reordered.
- **Atomic rate limiting.** The read-calculate-write cycle runs as one Lua script inside Redis, so two gateway instances cannot both spend the last token. Redis's own clock is used so instance clocks cannot disagree.
- **Rate limiter fails closed; cache fails open.** The limiter protects the budget, so if Redis is down requests are refused. The cache is only an optimization, so if Redis is down requests go straight to the provider.
- **Breaker outside retries.** A "failure" is a request that exhausted its retries, and an open circuit rejects before any backoff time is spent.
- **Money as integer micro-dollars.** Redis counters are integers, and summing floating-point dollars drifts.

## Limitations

- Circuit breaker state is per process. Multiple instances each discover an outage separately.
- The breaker counts consecutive failures, not an error percentage, so a provider failing most but not all requests might never trip it.
- The cache is shared across all API keys. A multi-tenant deployment should include the caller's key in the cache key.
- Cache matching is exact. A reworded prompt is a miss (semantic caching is not implemented).
- Model prices in `src/pricing.ts` are placeholder values. Check them against provider pricing before trusting dollar figures.
- Benchmarks used mock providers; [add a line here if you later run against the real API].
