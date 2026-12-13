import { z } from "zod";

// Defining Schemas for request validation
export const MessageSchema = z.object({
  role: z.enum(["system", "user", "assistant"]),
  content: z.string().min(1),
});

export const ChatRequestSchema = z.object({
  model: z.string().min(1),
  messages: z.array(MessageSchema).min(1),
  maxTokens: z.number().int().positive().max(4096).default(1024),
  temperature: z.number().min(0).max(1).default(1),
});

// Chat request type inferred from schema
export type ChatRequest = z.infer<typeof ChatRequestSchema>;

// Chat response type
export interface ChatResponse {
  id: string;
  provider: string;
  model: string;
  content: string;
  usage: { inputTokens: number; outputTokens: number };
  latencyMs: number;
  cached?: boolean;
}
