import { ChatRequest, ChatResponse } from "../types";
import { LLMProvider, ProviderError } from "./provider";

export interface RetryOptions {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export class RetryProvider implements LLMProvider {
  constructor(
    private readonly inner: LLMProvider,
    private readonly opts: RetryOptions,
  ) {}

  get name(): string {
    return this.inner.name;
  }

  async complete(req: ChatRequest): Promise<ChatResponse> {
    let lastError: unknown;

    for (let attempt = 1; attempt <= this.opts.maxAttempts; attempt++) {
      try {
        return await this.inner.complete(req);
      } catch (err) {
        lastError = err;
        const retryable = err instanceof ProviderError && err.retryable;
        if (!retryable || attempt === this.opts.maxAttempts) throw err;

        const ceiling = Math.min(
          this.opts.maxDelayMs,
          this.opts.baseDelayMs * 2 ** (attempt - 1),
        );
        const delay = Math.random() * ceiling;
        console.warn(
          `[retry] ${this.inner.name} attempt ${attempt} failed, waiting ${Math.round(delay)}ms`,
        );
        await sleep(delay);
      }
    }
    throw lastError;
  }
}
