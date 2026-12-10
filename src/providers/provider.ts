import { ChatRequest, ChatResponse } from "../types";

export interface LLMProvider {
  readonly name: string;
  complete(req: ChatRequest): Promise<ChatResponse>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly provider: string,
    public readonly status?: number,
    public readonly retryable: boolean = false,
  ) {
    super(message);
  }
}
