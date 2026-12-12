import { ChatRequest, ChatResponse } from "../types";
import { LLMProvider, ProviderError } from "./provider";

export interface FallbackEntry {
  provider: LLMProvider;
  model?: string;
}

export class FallbackProvider implements LLMProvider {
  readonly name = "fallback";

  constructor(private readonly entries: FallbackEntry[]) {
    if (entries.length === 0) {
      throw new Error("FallbackProvider needs at least one provider");
    }
  }

  async complete(req: ChatRequest): Promise<ChatResponse> {
    const started = Date.now();
    let lastError: ProviderError | undefined;

    for (const { provider, model } of this.entries) {
      try {
        const result = await provider.complete(model ? { ...req, model } : req);
        return { ...result, latencyMs: Date.now() - started };
      } catch (err) {
        if (!(err instanceof ProviderError)) throw err;
        lastError = err;
        console.warn(
          `[fallback] ${provider.name} failed (${err.message}), trying next`,
        );
      }
    }
    throw lastError ?? new ProviderError("No providers available", this.name);
  }
}
