import type { Hono } from "hono";

export function startServer(options: {
  app: Hono;
  host: string;
  port: number;
}): Bun.Server<undefined> {
  const { app, host, port } = options;
  const api = (request: Request) => app.fetch(request);

  return Bun.serve({
    hostname: host,
    port,
    routes: {
      "/api": api,
      "/api/*": api,
    },
  });
}
