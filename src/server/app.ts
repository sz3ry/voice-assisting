import type { Database } from "bun:sqlite";
import { Hono } from "hono";

export function createApp({ db }: { db: Database }): Hono {
  const app = new Hono();

  app.get("/api/health", (c) => {
    try {
      db.query("SELECT 1").get();
    } catch {
      return c.json({ error: { code: "database_unavailable" } }, 503);
    }
    return c.json({ status: "ok" });
  });

  app.notFound((c) => c.json({ error: { code: "not_found" } }, 404));

  app.onError((error, c) => {
    console.error(error.name, stackFrames(error));
    return c.json({ error: { code: "internal_error" } }, 500);
  });

  return app;
}

// Error messages may carry patient text, so only the frames after the message are logged.
function stackFrames({ stack = "", message }: Error): string {
  const messageStart = stack.indexOf(message);
  if (messageStart < 0) return "";
  return stack
    .slice(messageStart + message.length)
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .join("\n");
}
