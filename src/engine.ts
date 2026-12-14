import Redis from "ioredis";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";

export const scope = z
  .object({
    apiKey: z.string().min(1).max(512),
    route: z.string().startsWith("/").max(512),
  })
  .strict();
export const rule = scope.extend({
  algorithm: z.enum(["token-bucket", "sliding-window-log"]),
  limit: z.number().int().min(1).max(10000),
  windowMs: z.number().int().min(1).max(86400000),
});
type Scope = z.infer<typeof scope>;
function keys({ apiKey, route }: Scope) {
  const id = createHash("sha256")
    .update(JSON.stringify([apiKey, route]))
    .digest("hex");
  return ["rl:rule:" + id, "rl:state:" + id, "rl:counts"];
}
export async function configure(db: Redis, r: z.infer<typeof rule>) {
  const [config, state] = keys(r);
  // Reset atomically because the algorithms use different Redis data types.
  const result = await db
    .multi()
    .set(
      config,
      JSON.stringify({
        algorithm: r.algorithm,
        limit: r.limit,
        windowMs: r.windowMs,
      }),
    )
    .del(state)
    .exec();
  if (!result || result.some(([err]) => err)) throw Error("Rule write failed");
}

const script = `
local raw=redis.call('GET',KEYS[1])
local key=KEYS[2]
local wait=0
if raw then
 local r=cjson.decode(raw)
 local n,w=r.limit,r.windowMs
 -- Redis time keeps independent application replicas on the same clock.
 local t=redis.call('TIME')
 local now=t[1]*1000+math.floor(t[2]/1000)
 if r.algorithm=='token-bucket' then
  -- Integer credits avoid rounding away fractional tokens. One token costs w.
  local old=redis.call('HMGET',key,'credits','time')
  local credits=math.min(n*w,(tonumber(old[1]) or n*w)+math.max(0,now-(tonumber(old[2]) or now))*n)
  if credits>=w then credits=credits-w else wait=math.ceil((w-credits)/n) end
  redis.call('HSET',key,'credits',credits,'time',now)
 else
  redis.call('ZREMRANGEBYSCORE',key,'-inf',now-w)
  if redis.call('ZCARD',key)<n then
   -- Unique members preserve concurrent arrivals in the same millisecond.
   redis.call('ZADD',key,now,ARGV[1])
  else
   wait=redis.call('ZRANGE',key,0,0,'WITHSCORES')[2]+w-now
  end
 end
 redis.call('PEXPIRE',key,w)
end
redis.call('HINCRBY',KEYS[3],wait==0 and 'allowed' or 'blocked',1)
return wait
`;
export async function check(db: Redis, s: Scope) {
  const retryAfterMs = Number(
    await db.eval(script, 3, ...keys(s), randomUUID()),
  );
  return { allowed: retryAfterMs === 0, retryAfterMs };
}
