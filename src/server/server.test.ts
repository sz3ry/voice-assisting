import { afterEach, expect, test } from "bun:test";
import { createApp } from "./app";
import { openDatabase } from "./db/database";
import { startServer } from "./server";

const db = openDatabase(":memory:");
let server: ReturnType<typeof startServer> | undefined;

afterEach(async () => {
  await server?.stop(true);
  db.close();
});

test("serves the API over HTTP", async () => {
  server = startServer({ app: createApp({ db }), host: "127.0.0.1", port: 0 });
  const response = await fetch(new URL("/api/health", server.url));
  expect(response.status).toBe(200);
});
