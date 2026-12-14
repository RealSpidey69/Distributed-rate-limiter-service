import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { AddressInfo } from "node:net";
import Redis from "ioredis";
import WebSocket from "ws";
import { createApp } from "../src/app";
import { rateLimit } from "../middleware/src";
test(
  "rule authorization, middleware and live totals",
  { timeout: 6000 },
  async (t) => {
    const db = new Redis(process.env.REDIS_URL || "redis://127.0.0.1:6379");
    const server = createApp(db, "test").listen(0);
    const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const app = express();
    app.get("/items", rateLimit(url, "/items"), (_, res) =>
      res.sendStatus(200),
    );
    const client = app.listen(0);
    const endpoint =
      "http://127.0.0.1:" + (client.address() as AddressInfo).port + "/items";
    const socket = new WebSocket(url.replace("http", "ws") + "/live");
    t.after(() => {
      socket.terminate();
      client.close();
      server.close();
      db.disconnect();
    });
    await once(socket, "open");
    const baseline = await db.hgetall("rl:counts");
    const apiKey = randomUUID();
    const put = (token: string) =>
      fetch(url + "/rules", {
        method: "PUT",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          apiKey,
          route: "/items",
          algorithm: "token-bucket",
          limit: 1,
          windowMs: 30000,
        }),
      });
    assert.equal((await put("wrong")).status, 401);
    assert.equal((await put("test")).status, 204);
    assert.equal((await fetch(endpoint)).status, 401);
    const get = () => fetch(endpoint, { headers: { "x-api-key": apiKey } });
    assert.equal((await get()).status, 200);
    const rejected = await get();
    assert.equal(rejected.status, 429);
    assert(Number(rejected.headers.get("retry-after")) > 0);
    const counts = JSON.parse(String((await once(socket, "message"))[0]));
    for (const k of ["allowed", "blocked"])
      assert(counts[k] > Number(baseline[k] || 0));
  },
);
