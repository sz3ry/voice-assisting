import type { Database } from "bun:sqlite";
import { Hono } from "hono";
import { ProviderError } from "./providers/types";

export function createApp({ db }: { db: Database }): Hono {
  const app = new Hono();

  app.get("/api/health", (c) => {
    try {
      db.query("SELECT 1").get();
    } catch (error) {
      console.error(errorName(error));
      return c.json({ error: { code: "database_unavailable" } }, 503);
    }
    return c.json({ status: "ok" });
  });

  app.notFound((c) => c.json({ error: { code: "not_found" } }, 404));

  app.onError((error, c) => {
    const details = error instanceof ProviderError ? [error.provider, error.code, error.status] : [];
    console.error(error.name, ...details, stackFrames(error));
    return c.json({ error: { code: "internal_error" } }, 500);
  });

  return app;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "UnknownError";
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
