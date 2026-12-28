import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createApp } from "./app";

describe("createApp", () => {
  let consoleError: ReturnType<typeof spyOn> | undefined;

  afterEach(() => consoleError?.mockRestore());

  test("answers the health check", async () => {
    const response = await createApp().request("/api/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  test("answers unknown API paths with a JSON 404", async () => {
    const response = await createApp().request("/api/missing");
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toStartWith("application/json");
    expect(await response.json()).toEqual({ error: { code: "not_found" } });
  });

  test("hides error messages and request paths", async () => {
    consoleError = spyOn(console, "error").mockImplementation(() => {});
    const app = createApp();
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
});
