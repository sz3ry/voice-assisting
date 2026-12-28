import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { createApp } from "./app";
import { openDatabase } from "./db/database";
import { ProviderError } from "./providers/types";

describe("createApp", () => {
  let consoleError: ReturnType<typeof spyOn> | undefined;
  let db: Database;

  beforeEach(() => {
    db = openDatabase(":memory:");
  });

  afterEach(() => {
    consoleError?.mockRestore();
    db.close();
  });

  test("answers the health check", async () => {
    const response = await createApp({ db }).request("/api/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  test("reports an unavailable database and logs only the error name", async () => {
    consoleError = spyOn(console, "error").mockImplementation(() => {});
    db.close();
    const response = await createApp({ db }).request("/api/health");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: { code: "database_unavailable" } });
    expect(consoleError.mock.calls).toEqual([["RangeError"]]);
  });

  test("answers unknown API paths with a JSON 404", async () => {
    const response = await createApp({ db }).request("/api/missing");
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toStartWith("application/json");
    expect(await response.json()).toEqual({ error: { code: "not_found" } });
  });

  test("hides error messages and request paths", async () => {
    consoleError = spyOn(console, "error").mockImplementation(() => {});
    const app = createApp({ db });
    app.get("/api/boom/:token", () => {
      // A message line shaped like a stack frame must not slip through the frame filter.
      throw new Error("SECRET\n    at SECRET");
    });

    const response = await app.request("/api/boom/private-token");

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: { code: "internal_error" } });
    const logged = consoleError.mock.calls.flat().join(" ");
    expect(logged).toContain("Error");
    expect(logged).toContain("app.test.ts");
    expect(logged).not.toContain("SECRET");
    expect(logged).not.toContain("/api/boom");
    expect(logged).not.toContain("private-token");
  });

  test("logs which provider failed and how", async () => {
    consoleError = spyOn(console, "error").mockImplementation(() => {});
    const app = createApp({ db });
    app.get("/api/boom/:token", () => {
      throw new ProviderError("groq", "rate_limited", 429);
    });

    const response = await app.request("/api/boom/private-token");

    expect(response.status).toBe(500);
    expect(consoleError.mock.calls[0]!.slice(0, 4)).toEqual(["ProviderError", "groq", "rate_limited", 429]);
    const logged = consoleError.mock.calls.flat().join(" ");
    expect(logged).not.toContain("request failed");
    expect(logged).not.toContain("/api/boom");
    expect(logged).not.toContain("private-token");
  });
});
