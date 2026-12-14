import express from "express";
import { createServer } from "node:http";
import Redis from "ioredis";
import { WebSocketServer, WebSocket } from "ws";
import { scope, rule, check, configure } from "./engine";

export function createApp(db: Redis, secret: string) {
  if (!secret) throw Error("Set ADMIN_TOKEN");
  const app = express();
  app.use(express.json({ limit: "8kb" }));
  app.put("/rules", async (req, res) => {
    if (req.get("authorization") !== "Bearer " + secret)
      return res.sendStatus(401);
    const parsed = rule.safeParse(req.body);
    if (!parsed.success) return res.sendStatus(400);
    await configure(db, parsed.data);
    res.sendStatus(204);
  });
  app.post("/check", async (req, res) => {
    const parsed = scope.safeParse(req.body);
    if (!parsed.success) return res.sendStatus(400);
    const decision = await check(db, parsed.data);
    if (!decision.allowed)
      res
        .set("Retry-After", String(Math.ceil(decision.retryAfterMs / 1000)))
        .status(429);
    res.json(decision);
  });
  app.use(express.static("dist/public"));
  const errors: express.ErrorRequestHandler = (err, _req, res, _next) => {
    res.sendStatus(err.status === 400 ? 400 : err.status === 413 ? 413 : 503);
  };
  app.use(errors);
  const server = createServer(app);
  const sockets = new WebSocketServer({
    server,
    path: "/live",
    maxPayload: 1024,
  });
  // One read per replica per second regardless of dashboard viewer count.
  let busy = false;
  const timer = setInterval(async () => {
    if (!sockets.clients.size || busy) return;
    busy = true;
    try {
      const { allowed = 0, blocked = 0 } = await db.hgetall("rl:counts");
      const message = JSON.stringify({
        allowed: Number(allowed),
        blocked: Number(blocked),
      });
      for (const s of sockets.clients)
        if (s.readyState === WebSocket.OPEN && !s.bufferedAmount)
          s.send(message);
    } catch {
      for (const s of sockets.clients) s.terminate();
    } finally {
      busy = false;
    }
  }, 1000);
  server.on("close", () => clearInterval(timer));
  return server;
}
