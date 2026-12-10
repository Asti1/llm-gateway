import { ChatRequest, ChatResponse } from "../types";
import { LLMProvider } from "./provider";

export class MockProvider implements LLMProvider {
  readonly name = "mock";

  async complete(req: ChatRequest): Promise<ChatResponse> {
    const started = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 200));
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
