import type { Hono } from "hono";

// Above the slowest provider call (transcription, 60 s), so that Bun does not cut the request first.
export const IDLE_TIMEOUT_SECONDS = 90;

export function startServer(options: {
  app: Hono;
  page: Bun.HTMLBundle;
  development: boolean;
  host: string;
  port: number;
}): Bun.Server<undefined> {
  const { app, page, development, host, port } = options;
  const api = (request: Request) => app.fetch(request);

  return Bun.serve({
    hostname: host,
    port,
    idleTimeout: IDLE_TIMEOUT_SECONDS,
    // No console forwarding: browser logs could put patient text into the server output.
    // `false` must be explicit, because Bun turns development mode on by default.
    development: development && { hmr: true, console: false },
    routes: {
      "/api": api,
      "/api/*": api,
      "/*": page,
    },
  });
}
