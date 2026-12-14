# Distributed rate limiter

Node.js and TypeScript service with Redis-backed quotas, Express middleware and a React traffic monitor.

```mermaid
flowchart LR
  Client --> App[Express + middleware]
  App -->|POST /check| API[Limiter replicas]
  Admin -->|PUT /rules| API
  API -->|Atomic Lua decisions| DB[(Redis)]
  DB -->|Counters every second| API
  API -->|WebSocket /live| UI[React dashboard]
```

## Setup

With Docker Compose v2, run from the repository root in a POSIX shell.

```sh
export ADMIN_TOKEN="$(openssl rand -hex 32)"
docker compose up -d --build
```

Open http://127.0.0.1:3000 and keep this shell for the examples. Compose binds the service to loopback and persists Redis in a named volume. Stop with `docker compose down`.

For local development use Node 24 and a dedicated Redis 7. Run these commands instead of Compose.

```sh
docker run --rm -d --name limiter-dev -p 127.0.0.1:6379:6379 redis:7-alpine
export ADMIN_TOKEN="$(openssl rand -hex 32)"
npm ci
npm run build
npm test
npm start
```

Override `REDIS_URL` and `PORT` to change the defaults. Tests write random rule keys and increment counters in the configured database. CI builds the packages, runs unit and Redis integration tests and builds the Docker image.

## Create a rule and check it

```sh
curl -i -X PUT http://127.0.0.1:3000/rules \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"apiKey":"demo","route":"/orders","algorithm":"sliding-window-log","limit":2,"windowMs":10000}'

for i in 1 2 3; do
  curl -i http://127.0.0.1:3000/check -H 'Content-Type: application/json' \
    -d '{"apiKey":"demo","route":"/orders"}'
done
```

PUT returns 204 and resets the exact pair's quota on every write. Missing or incorrect admin credentials return 401. Invalid rule fields return 400. Use integer limits of 1–10,000 and windows of 1–86,400,000 ms. Within ten seconds the first two checks return 200 and the third returns 429 with `Retry-After` in whole seconds. Both outcomes include JSON fields `allowed` and `retryAfterMs`.

## Express package

After the root build, run `npm pack ./middleware`. Install the resulting tarball from your Express project with `npm install /path/to/realspidey69-limiter-1.0.0.tgz`. Use Node 22 or newer.

```ts
import express from "express"
import { rateLimit } from "@realspidey69/limiter"

const app = express()
app.get("/orders", rateLimit("http://127.0.0.1:3000", "/orders"),
  (_req, res) => res.json([]))
app.listen(4000)
```

Send `X-API-Key: demo` to the example. Missing keys return 401. In production authenticate keys upstream, since unknown key/route pairs pass by default. Use stable route templates such as `/orders/:id` on both sides.

## Design decisions and trade-offs

- `token-bucket` starts full and refills continuously at limit/window. It supports bursts with constant state. `sliding-window-log` counts accepted requests in the last window exactly, storing up to one sorted-set member per admitted request.
- Redis serializes each decision and counter increment in Lua. One primary keeps replicas consistent but limits throughput. The script uses multiple keys and requires standalone Redis. Rule identifiers hash the key and route together. Idle state expires after one window. Rules and totals persist.
- Middleware fails closed with 503 after a 1.5 s timeout or invalid service response. This prioritizes enforcement over availability. A timed-out check may already have consumed quota.
- Keep the API on a trusted network. Protect access with TLS and network controls before exposing it. Checks consume quota and the dashboard exposes aggregate totals without authentication.
- Each connected replica samples shared counters once per second. The chart shows differences between snapshots and clears on reconnect. Short spikes within a sample are aggregated.

## Project layout

| Directory | Contents |
| --- | --- |
| src/ | HTTP server, WebSockets, validation and Redis engine |
| middleware/src/ | Independently packable Express adapter |
| dashboard/ | React UI and CSS |
| tests/ | Unit, concurrency and end-to-end HTTP tests |
| load/ | Local k6 workload |
| .github/workflows/ | GitHub Actions CI |

## k6 load test

With the local service running and ADMIN_TOKEN exported, run `k6 run load/check.js`. This replaces two rules under the k6-local key. Each allows 40 requests per second. The script alternates algorithms at a combined 200 checks/s for 15 seconds with 12 preallocated virtual users.

Measured on 2026-12-14 using k6 1.0.0 on the same Linux cloud host as Docker Compose (one Node 24 Alpine container and one Redis 7 Alpine container). The local Docker build used an offline npm cache because build containers could not reach the registry.

| Metric | Result |
| --- | ---: |
| Checks | 3,000 |
| Allowed (200) | 1,239 |
| Blocked (429) | 1,761 |
| Median HTTP duration | 0.540 ms |
| p95 HTTP duration | 3.07 ms |
| Unexpected HTTP failures | 0 / 3,002 |
| Dropped iterations | 0 |

HTTP metrics include two setup calls. Expected 429 responses count as successful enforcement. The initially full token bucket permits an extra burst. This short loopback run verifies behavior at the stated rate and does not establish maximum throughput.
