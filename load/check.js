import http from "k6/http";
import { Counter } from "k6/metrics";
import exec from "k6/execution";
import { fail } from "k6";
const allowed = new Counter("allowed"),
  blocked = new Counter("blocked");
const base = "http://127.0.0.1:3000";
const headers = { "Content-Type": "application/json" };
const algorithms = ["token-bucket", "sliding-window-log"];
const scope = (i) => ({ apiKey: "k6-local", route: "/bench/" + algorithms[i] });
export const options = {
  scenarios: {
    traffic: {
      executor: "constant-arrival-rate",
      rate: 200,
      timeUnit: "1s",
      duration: "15s",
      preAllocatedVUs: 12,
    },
  },
  thresholds: {
    http_req_failed: ["rate==0"],
    dropped_iterations: ["count==0"],
    allowed: ["count>0"],
    blocked: ["count>0"],
  },
};
export function setup() {
  algorithms.forEach((algorithm, i) => {
    const result = http.put(
      base + "/rules",
      JSON.stringify({ ...scope(i), algorithm, limit: 40, windowMs: 1000 }),
      { headers: { ...headers, Authorization: "Bearer " + __ENV.ADMIN_TOKEN } },
    );
    if (result.status !== 204) fail("Rule creation failed");
  });
}
export default function () {
  const result = http.post(
    base + "/check",
    JSON.stringify(scope(exec.scenario.iterationInTest % 2)),
    { headers, responseCallback: http.expectedStatuses(200, 429) },
  );
  if (result.status === 200) allowed.add(1);
  if (result.status === 429) blocked.add(1);
}
