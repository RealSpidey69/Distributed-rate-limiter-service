import test from "node:test";
import assert from "node:assert/strict";
import Redis from "ioredis";
import { check, configure, rule } from "../src/engine";
import { randomUUID } from "node:crypto";
const base = {
  apiKey: randomUUID(),
  route: "/orders",
  limit: 3,
  windowMs: 60000,
  algorithm: "token-bucket" as const,
};
test("reject invalid policies", () => {
  for (const patch of [
    { limit: 0 },
    { windowMs: -1 },
    { route: "" },
    { algorithm: "unknown" },
    { limit: 1.1 },
  ])
    assert(!rule.safeParse({ ...base, ...patch }).success);
});
for (const algorithm of ["token-bucket", "sliding-window-log"] as const)
  test(algorithm, async (t) => {
    const db = new Redis(process.env.REDIS_URL || "redis://127.0.0.1:6379");
    t.after(() => db.disconnect());
    const r = { ...base, algorithm };
    await configure(db, r);
    const results = await Promise.all(
      Array.from({ length: 50 }, () => check(db, r)),
    );
    assert.equal(results.filter((x) => x.allowed).length, 3);
    assert(results[49].retryAfterMs > 0);
    assert((await check(db, { ...r, route: "/other" })).allowed);
    assert((await check(db, { ...r, apiKey: randomUUID() })).allowed);
    await configure(db, { ...r, limit: 1, windowMs: 80 });
    assert((await check(db, r)).allowed);
    assert(!(await check(db, r)).allowed);
    await new Promise((resolve) => setTimeout(resolve, 110));
    assert((await check(db, r)).allowed);
  });
