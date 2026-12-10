import { ChatRequest, ChatResponse } from "../types";
import { LLMProvider, ProviderError } from "./provider";

const API_URL = "https://api.anthropic.com/v1/complete";

// Type of response returned by the Anthropic API
interface AnthropicResponse {
  id: string;
  model: string;
  content: { type: string; text?: string }[];
  usage: { input_tokens: number; output_tokens: number };
}

// Provider implementation for Anthropic's API
export class AnthropicProvider implements LLMProvider {
  readonly name = "anthropic";
  constructor(private readonly apiKey: string) {}
  async complete(req: ChatRequest): Promise<ChatResponse> {
    const system = req.messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n");
    const messages = req.messages.filter((m) => m.role !== "system");

    const started = Date.now();
    let res: Response;
    try {
      res = await fetch(API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: req.model,
          max_tokens: req.maxTokens,
          temperature: req.temperature,
          messages,
          ...(system && { system }),
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      throw new ProviderError(
        "Network error or timeout",
        this.name,
        undefined,
        true,
      );
    }
    if (!res.ok) {
      const detail = await res.text();
      throw new ProviderError(
        `Anthropic returned ${res.status}: ${detail}`,
        this.name,
        res.status,
        res.status === 429 || res.status >= 500,
      );
    }
    const data: AnthropicResponse = await res.json();
    const text = data.content
      .filter((b) => b.type === "text")
      .map((b) => b.text ?? "")
      .join("");
    return {
      id: data.id,
      provider: this.name,
      model: data.model,
      content: text,
      usage: {
        inputTokens: data.usage.input_tokens,
        outputTokens: data.usage.output_tokens,
      },
      latencyMs: Date.now() - started,
    };
  }
}
