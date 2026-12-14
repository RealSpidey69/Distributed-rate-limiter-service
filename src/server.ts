import Redis from "ioredis";
import { createApp } from "./app";
const db = new Redis(process.env.REDIS_URL || "redis://127.0.0.1:6379", {
  enableOfflineQueue: false,
  commandTimeout: 1200,
});
const server = createApp(db, process.env.ADMIN_TOKEN || "");
db.once("ready", () => server.listen(Number(process.env.PORT || 3000)));
