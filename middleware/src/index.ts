import type { RequestHandler } from "express";
// Pass the canonical route template so dynamic IDs cannot split a quota.
export function rateLimit(url: string, route: string): RequestHandler {
  return async (req, res, next) => {
    const apiKey = req.get("x-api-key");
    if (!apiKey) {
      res.sendStatus(401);
      return;
    }
    try {
      const response = await fetch(new URL("/check", url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ apiKey, route }),
        signal: AbortSignal.timeout(1500),
      });
      const data = await response.json();
      if (
        response.status === 429 &&
        data.allowed === false &&
        Number.isFinite(data.retryAfterMs)
      ) {
        res
          .set("Retry-After", String(Math.ceil(data.retryAfterMs / 1000)))
          .status(429)
          .json(data);
        return;
      }
      if (response.status !== 200 || data.allowed !== true)
        throw Error("Invalid decision");
    } catch {
      res.sendStatus(503);
      return;
    }
    next();
  };
}
