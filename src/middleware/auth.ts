import { Request, Response, NextFunction } from "express";
const validKeys = new Set(
  (process.env.CLIENT_API_KEYS ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean),
);

export function auth(req: Request, res: Response, next: NextFunction) {
  const key = req.header("x-api-key");
  if (!key || !validKeys.has(key)) {
    res.status(401).json({ error: "Invalid or missing API key" });
    return;
  }
  res.locals.clientKey = key;
  next();
}
