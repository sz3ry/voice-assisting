import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { z } from "zod";
import { createApp } from "./app";
import { openDatabase } from "./db/database";
import { throwingSynthesizer as synthesizer } from "./test-synthesizer";
import { readJson } from "./http";

const LIMIT = 256 * 1024;

let db: Database;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = openDatabase(":memory:");
  app = createApp({ db, synthesizer, publicBaseUrl: "http://localhost:3000", audioDir: "unused-audio" });
  const schema = z.object({ text: z.string() });
  app.on(["GET", "POST", "PUT", "DELETE"], "/api/echo", async (c) => {
    if (c.req.method !== "POST") return c.json({ text: "" });
    return c.json(await readJson(c, schema));
  });
});

afterEach(() => {
  db.close();
});

function post(body: string, headers: Record<string, string> = {}) {
  return app.request("/api/echo", { method: "POST", body, headers });
}

// A JSON body of exactly `bytes` bytes.
function bodyOf(bytes: number) {
  return JSON.stringify({ text: "a".repeat(bytes - '{"text":""}'.length) });
}

test("returns the parsed body without unknown keys", async () => {
  const response = await post('{"text":"ok","extra":1}');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ text: "ok" });
});

test.each(["", "{", "text=ok"])("answers the broken JSON %j with invalid_json", async (body) => {
  const response = await post(body);
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: { code: "invalid_json" } });
});

test.each(["{}", "null", '{"text":1}'])("answers %s with invalid_request", async (body) => {
  const response = await post(body);
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: { code: "invalid_request" } });
});

test("accepts a body of 256 KiB", async () => {
  expect((await post(bodyOf(LIMIT))).status).toBe(200);
});

test.each<Record<string, string>>([{}, { "content-length": String(LIMIT + 1) }])(
  "rejects a body one byte over 256 KiB, headers %j",
  async (headers) => {
    const response = await post(bodyOf(LIMIT + 1), headers);
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: { code: "payload_too_large" } });
  },
);

test.each(["POST", "PUT", "DELETE"].flatMap((method) => [[method, "cross-site"], [method, "same-site"]]))(
  "rejects a %s from a %s page",
  async (method, site) => {
    const response = await app.request("/api/echo", {
      method,
      body: '{"text":"ok"}',
      headers: { "Sec-Fetch-Site": site },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: { code: "cross_site_request" } });
  },
);

test.each(["POST", "DELETE"].flatMap((method) => [[method, "same-origin"], [method, "none"], [method, null]]))(
  "lets a %s through when Sec-Fetch-Site is %s",
  async (method, site) => {
    const response = await app.request("/api/echo", {
      method: method!,
      body: '{"text":"ok"}',
      headers: site ? { "Sec-Fetch-Site": site } : {},
    });
    expect(response.status).toBe(200);
  },
);

test.each(["cross-site", "same-site"])("lets a GET from a %s page through", async (site) => {
  const response = await app.request("/api/echo", { headers: { "Sec-Fetch-Site": site } });
  expect(response.status).toBe(200);
});
