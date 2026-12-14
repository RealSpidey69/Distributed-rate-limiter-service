import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
type Counts = { allowed: number; blocked: number };
function App() {
  const [data, setData] = useState<Counts[]>([]);
  const [live, setLive] = useState(false);
  useEffect(() => {
    let timer: number;
    function connect() {
      const socket = new WebSocket(
        location.origin.replace(/^http/, "ws") + "/live",
      );
      socket.onmessage = (e) => {
        const current = JSON.parse(e.data);
        setLive(true);
        setData((history) => [...history.slice(-60), current]);
      };
      socket.onclose = () => {
        setLive(false);
        setData([]);
        timer = window.setTimeout(connect, 1500);
      };
    }
    connect();
    return () => clearTimeout(timer);
  }, []);
  const last = data.at(-1);
  const points = data
    .slice(1)
    .map((v, i) => ({
      a: Math.max(0, v.allowed - data[i].allowed),
      b: Math.max(0, v.blocked - data[i].blocked),
    }));
  const max = Math.max(1, ...points.map((p) => p.a + p.b));
  return (
    <main>
      <header>
        <b>◈ &nbsp; FLOW / MONITOR</b>
        <span>{live ? "● Live" : "○ Connecting"}</span>
      </header>
      <h1>Request traffic</h1>
      <p>All routes · Cumulative decisions</p>
      <section>
        {(["allowed", "blocked"] as const).map((k) => (
          <article key={k}>
            <label>{k}</label>
            <strong>{last?.[k].toLocaleString() ?? "—"}</strong>
          </article>
        ))}
      </section>
      <article>
        <b>Requests per sample</b>
        <p>
          Last 60 samples · Peak{" "}
          {max === 1 && !points.some((p) => p.a + p.b) ? 0 : max}
        </p>
        <div className="plot">
          {points.map(({ a, b }, i) => (
            <div key={i} title={a + " allowed, " + b + " blocked"}>
              <i style={{ height: (b / max) * 100 + "%" }} />
              <i style={{ height: (a / max) * 100 + "%" }} />
            </div>
          ))}
        </div>
        <footer>
          60s ago <span>Now</span>
        </footer>
      </article>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
