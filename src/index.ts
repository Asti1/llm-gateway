import "dotenv/config";
import express from "express";
import { auth } from "./middleware/auth";
import { validate } from "./middleware/validate";
import { ChatRequestSchema } from "./types";
import { AnthropicProvider } from "./providers/anthropic";
import { MockProvider } from "./providers/mock";
import { chatRouter } from "./routes/chat";

const apiKey = process.env.ANTHROPIC_API_KEY;
const provider = apiKey ? new AnthropicProvider(apiKey) : new MockProvider();
console.log(`Using provider: ${provider.name}`);
// if (!apiKey) {
//   console.error("Missing ANTHROPIC_API_KEY");
//   process.exit(1);
// }

const app = express();
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.use("/v1/chat", auth, validate(ChatRequestSchema), chatRouter(provider));

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Gateway listening on ${port}`));
