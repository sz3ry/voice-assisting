import { afterEach, beforeEach, expect, test } from "bun:test";
import page from "../client/index.html";
import { createApp } from "./app";
import { openDatabase } from "./db/database";
import { SYNTHESIS_TIMEOUT_MS, TRANSCRIPTION_TIMEOUT_MS } from "./providers/elevenlabs";
import { IDLE_TIMEOUT_SECONDS, startServer } from "./server";
import { throwingSynthesizer as synthesizer } from "./test-synthesizer";
import { throwingTranscriber as transcriber } from "./test-transcriber";

let db: ReturnType<typeof openDatabase>;
let server: ReturnType<typeof startServer>;

beforeEach(() => {
  db = openDatabase(":memory:");
  const app = createApp({ db, synthesizer, transcriber, publicBaseUrl: "http://localhost:3000", audioDir: "unused-audio" });
  app.get("/api/slow", async (c) => {
    await Bun.sleep(15_000);
    return c.json({ status: "ok" });
  });
  server = startServer({
    app,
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

test("keeps a connection open longer than the slowest provider call", () => {
  expect(SYNTHESIS_TIMEOUT_MS).toBe(30_000);
  expect(TRANSCRIPTION_TIMEOUT_MS).toBe(60_000);
  expect(IDLE_TIMEOUT_SECONDS).toBe(90);
  expect(IDLE_TIMEOUT_SECONDS * 1000).toBeGreaterThan(TRANSCRIPTION_TIMEOUT_MS);
});

// Bun's default idle timeout is 10 s.
test("answers a request that takes 15 s", async () => {
  const response = await fetch(new URL("/api/slow", server.url));
  expect(response.status).toBe(200);
}, 25_000);
