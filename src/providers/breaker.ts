import { ChatRequest, ChatResponse } from "../types";
import { LLMProvider, ProviderError } from "./provider";

export interface BreakerOptions {
  failureThreshold: number;
  cooldownMs: number;
}

type State = "closed" | "open" | "half-open";

export class CircuitBreakerProvider implements LLMProvider {
  private state: State = "closed";
  private consecutiveFailures = 0;
  private openedAt = 0;
  private probeInFlight = false;

  constructor(
    private readonly inner: LLMProvider,
    private readonly opts: BreakerOptions,
  ) {}

  get name(): string {
    return this.inner.name;
  }

  get status() {
    return {
      provider: this.name,
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
    };
  }

  private transition(next: State) {
    if (this.state !== next) {
      console.warn(`[breaker] ${this.name}: ${this.state} -> ${next}`);
      this.state = next;
    }
  }

  private reject(): never {
    throw new ProviderError(
      `${this.name} circuit open`,
      this.name,
      undefined,
      false,
    );
  }

  private trip() {
    this.openedAt = Date.now();
    this.transition("open");
  }

  async complete(req: ChatRequest): Promise<ChatResponse> {
    if (this.state === "open") {
      if (Date.now() - this.openedAt < this.opts.cooldownMs) this.reject();
      this.transition("half-open");
    }

    let isProbe = false;
    if (this.state === "half-open") {
      if (this.probeInFlight) this.reject();
      this.probeInFlight = true;
      isProbe = true;
    }

    try {
      const result = await this.inner.complete(req);
      this.onSuccess(isProbe);
      return result;
    } catch (err) {
      this.onError(err, isProbe);
      throw err;
    }
  }

  private onSuccess(isProbe: boolean) {
    if (isProbe) {
      this.probeInFlight = false;
      this.consecutiveFailures = 0;
      this.transition("closed");
    } else if (this.state === "closed") {
      this.consecutiveFailures = 0;
    }
  }

  private onError(err: unknown, isProbe: boolean) {
    const healthFailure = err instanceof ProviderError && err.retryable;

    if (isProbe) {
      this.probeInFlight = false;
      if (healthFailure) this.trip();
      return;
    }

    if (!healthFailure || this.state !== "closed") return;
    this.consecutiveFailures++;
    if (this.consecutiveFailures >= this.opts.failureThreshold) this.trip();
  }
}
