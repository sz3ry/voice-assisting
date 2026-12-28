import { afterEach, beforeEach, expect, test } from "bun:test";
import page from "../client/index.html";
import { createApp } from "./app";
import { openDatabase } from "./db/database";
import { startServer } from "./server";

let db: ReturnType<typeof openDatabase>;
let server: ReturnType<typeof startServer>;

beforeEach(() => {
  db = openDatabase(":memory:");
  server = startServer({
    app: createApp({ db }),
    page,
    development: false,
    host: "127.0.0.1",
    port: 0,
  });
});

afterEach(async () => {
  await server.stop(true);
  db.close();
});

test("serves the API over HTTP", async () => {
  const response = await fetch(new URL("/api/health", server.url));
  expect(response.status).toBe(200);
});

test("serves the Polish page with its compiled theme on a client route", async () => {
  const response = await fetch(new URL("/patients", server.url));
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).toContain('lang="pl"');

  const stylesheet = /href="([^"]+\.css)"/.exec(html)![1]!;
  const css = await (await fetch(new URL(stylesheet, server.url))).text();
  expect(css).toContain("--primary");
  expect(css).not.toContain("@tailwind");
});

test.each(["/api", "/api/missing"])("answers %s with a JSON 404, not the page", async (path) => {
  const response = await fetch(new URL(path, server.url));
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: { code: "not_found" } });
});
