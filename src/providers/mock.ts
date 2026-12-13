import { ChatRequest, ChatResponse } from "../types";
import { LLMProvider, ProviderError } from "./provider";

export class MockProvider implements LLMProvider {
  private readonly startedAt = Date.now();

  constructor(
    public readonly name: string = "mock",
    private readonly failureRate: number = 0,
    private readonly downForMs: number = 0,
  ) {}

  async complete(req: ChatRequest): Promise<ChatResponse> {
    const started = Date.now();
    await new Promise((resolve) =>
      setTimeout(resolve, Number(process.env.MOCK_LATENCY_MS ?? 200)),
    );

    const inOutage = Date.now() - this.startedAt < this.downForMs;
    if (inOutage || Math.random() < this.failureRate) {
      throw new ProviderError(
        `${this.name} simulated failure`,
        this.name,
        503,
        true,
      );
    }

    const last = req.messages[req.messages.length - 1].content;
    return {
      id: `mock-${Date.now()}`,
      provider: this.name,
      model: req.model,
      content: `Mock reply to: ${last}`,
      usage: { inputTokens: last.split(" ").length, outputTokens: 5 },
      latencyMs: Date.now() - started,
    };
  }
}
