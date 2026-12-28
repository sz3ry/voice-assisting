import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { HTTPException } from "hono/http-exception";
import { createApp } from "./app";
import { ApiError } from "./http";
import { openDatabase } from "./db/database";
import { ProviderError } from "./providers/types";
import { throwingSynthesizer as synthesizer } from "./test-synthesizer";
import { throwingTranscriber as transcriber } from "./test-transcriber";

describe("createApp", () => {
  let consoleError: ReturnType<typeof spyOn> | undefined;
  let db: Database;

  beforeEach(() => {
    db = openDatabase(":memory:");
  });

  // No test here touches audio files, so the folder never has to exist.
  const deps = () => ({ db, synthesizer, transcriber, publicBaseUrl: "http://localhost:3000", audioDir: "unused-audio" });

  afterEach(() => {
    consoleError?.mockRestore();
    db.close();
  });

  test("answers the health check", async () => {
    const response = await createApp(deps()).request("/api/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  test("reports an unavailable database and logs only the error name", async () => {
    consoleError = spyOn(console, "error").mockImplementation(() => {});
    db.close();
    const response = await createApp(deps()).request("/api/health");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: { code: "database_unavailable" } });
    expect(consoleError.mock.calls).toHaveLength(1);
    expect(consoleError.mock.calls[0]![0]).toBe("RangeError");
    expect(consoleError.mock.calls.flat().join(" ")).not.toContain("closed database");
  });

  test("answers unknown API paths with a JSON 404", async () => {
    const response = await createApp(deps()).request("/api/missing");
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toStartWith("application/json");
    expect(await response.json()).toEqual({ error: { code: "not_found" } });
  });

  test("hides error messages and request paths", async () => {
    consoleError = spyOn(console, "error").mockImplementation(() => {});
    const app = createApp(deps());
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
    const app = createApp(deps());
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

  test("answers an ApiError with its status and code, without logging it", async () => {
    consoleError = spyOn(console, "error").mockImplementation(() => {});
    const app = createApp(deps());
    app.get("/api/boom", () => {
      throw new ApiError(409, "active_interview_exists");
    });

    const response = await app.request("/api/boom");

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: { code: "active_interview_exists" } });
    expect(consoleError).not.toHaveBeenCalled();
  });

  test.each([
    [400, "invalid_request"],
    [403, "cross_site_request"],
    [404, "not_found"],
    [413, "payload_too_large"],
    [415, "invalid_request"],
  ] as const)("keeps the status of an HTTPException %i", async (status, code) => {
    consoleError = spyOn(console, "error").mockImplementation(() => {});
    const app = createApp(deps());
    app.get("/api/boom", () => {
      throw new HTTPException(status, { message: "SECRET" });
    });

    const response = await app.request("/api/boom");

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: { code } });
    expect(consoleError).not.toHaveBeenCalled();
  });

  test("logs a server-side HTTPException without its message", async () => {
    consoleError = spyOn(console, "error").mockImplementation(() => {});
    const app = createApp(deps());
    app.get("/api/boom", () => {
      throw new HTTPException(500, { message: "SECRET" });
    });

    const response = await app.request("/api/boom");

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: { code: "internal_error" } });
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError.mock.calls.flat().join(" ")).not.toContain("SECRET");
  });

  test.each([
    ["GET", "/api/patients", 200],
    ["GET", "/api", 404],
    ["GET", "/api/missing", 404],
    ["GET", "/api/boom", 500],
    ["DELETE", "/api/patients/missing", 404],
    ["POST", "/api/patients", 400],
    ["POST", "/api/patients", 403, { "Sec-Fetch-Site": "cross-site" }],
    ["POST", "/api/patients", 413, { "content-length": String(1024 * 1024) }],
  ] as [string, string, number, Record<string, string>?][])(
    "forbids caching the answer to %s %s (%i)",
    async (method, path, status, headers = {}) => {
      consoleError = spyOn(console, "error").mockImplementation(() => {});
      const app = createApp(deps());
      app.get("/api/boom", () => {
        throw new Error();
      });

      const response = await app.request(path, { method, headers, body: method === "POST" ? "{" : undefined });

      expect(response.status).toBe(status);
      expect(response.headers.get("cache-control")).toBe("no-store");
    },
  );
});
