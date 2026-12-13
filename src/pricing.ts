import { ChatResponse } from "./types";

export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
}

// USD per 1 million tokens. These are EXAMPLE numbers: check each
// provider's pricing page and update them before trusting any totals.
const PRICES: Record<string, ModelPrice> = {
  "claude-sonnet-5-5": { inputPerMTok: 3, outputPerMTok: 15 },
  "backup-model": { inputPerMTok: 1, outputPerMTok: 5 },
};

const DEFAULT_PRICE: ModelPrice = { inputPerMTok: 3, outputPerMTok: 15 };

export function costMicroUsd(
  model: string,
  usage: ChatResponse["usage"],
): number {
  const price = PRICES[model] ?? DEFAULT_PRICE;
  return Math.round(
    usage.inputTokens * price.inputPerMTok +
      usage.outputTokens * price.outputPerMTok,
  );
}
