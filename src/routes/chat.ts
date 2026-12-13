import { Router } from "express";
import { ChatRequest } from "../types";
import { LLMProvider, ProviderError } from "../providers/provider";
import { UsageTracker } from "../usage";

export function chatRouter(provider: LLMProvider, usage?: UsageTracker) {
  const router = Router();

  router.post("/", async (req, res) => {
    try {
      const result = await provider.complete(req.body as ChatRequest);
      usage?.record(res.locals.clientKey as string, result);
      res.json(result);
    } catch (err) {
      if (err instanceof ProviderError) {
        console.error(err.message);
        res
          .status(502)
          .json({ error: "Upstream provider failed", provider: err.provider });
        return;
      }
      console.error(err);
      res.status(500).json({ error: "Internal error" });
    }
  });

  return router;
}
