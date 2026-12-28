import { describe, expect, test } from "bun:test";
import { providerRequest } from "./request.ts";
import { ProviderError, type FetchLike } from "./types.ts";

function request(fetch: FetchLike, options: { timeoutMs?: number; read?: (response: Response) => Promise<unknown> } = {}) {
  return providerRequest({
    provider: "elevenlabs",
    url: "https://provider.test/v1/thing?token=SECRET",
    init: { method: "POST" },
    timeoutMs: options.timeoutMs ?? 1_000,
    fetch,
    read: options.read ?? ((response) => response.json()),
  });
}

async function failure(promise: Promise<unknown>): Promise<ProviderError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ProviderError);
  return error as ProviderError;
}

describe("providerRequest", () => {
  test("returns what read makes of a successful response", async () => {
    let seen: { url: string; init?: RequestInit } | undefined;
    const result = await request(async (url, init) => {
      seen = { url, init };
      return Response.json({ ok: true });
    });
    expect(result).toEqual({ ok: true });
    expect(seen?.url).toBe("https://provider.test/v1/thing?token=SECRET");
    expect(seen?.init?.method).toBe("POST");
    expect(seen?.init?.signal).toBeInstanceOf(AbortSignal);
  });

  test.each([
    [429, "rate_limited"],
    [500, "unavailable"],
    [503, "unavailable"],
    [400, "rejected"],
    [401, "rejected"],
    [404, "rejected"],
    [422, "rejected"],
  ] as const)("maps status %i to %s without reading the body", async (status, code) => {
    let read = false;
    const error = await failure(
      request(async () => new Response("SECRET", { status }), {
        read: async () => {
          read = true;
        },
      }),
    );
    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
    expect(error.provider).toBe("elevenlabs");
    expect(read).toBe(false);
    expect(error.message).not.toContain("SECRET");
    expect(error.cause).toBeUndefined();
  });

  test("maps a network error to unavailable and drops its details", async () => {
    const error = await failure(
      request(async (url) => {
        throw new TypeError(`Unable to connect to ${url}`);
      }),
    );
    expect(error.code).toBe("unavailable");
    expect(error.status).toBeUndefined();
    expect(error.message).not.toContain("SECRET");
    expect(error.cause).toBeUndefined();
  });

  test("times out when fetch settles only on abort", async () => {
    const error = await failure(
      request(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
          }),
        { timeoutMs: 20 },
      ),
    );
    expect(error.code).toBe("timeout");
  });

  test("times out when the headers arrive but the body hangs", async () => {
    let signal: AbortSignal | null | undefined;
    const error = await failure(
      request(
        async (_url, init) => {
          signal = init?.signal;
          return new Response(new ReadableStream());
        },
        { timeoutMs: 20 },
      ),
    );
    expect(error.code).toBe("timeout");
    expect(signal?.aborted).toBe(true);
  });

  test("times out when read itself hangs", async () => {
    const error = await failure(
      request(async () => Response.json({}), { timeoutMs: 20, read: () => new Promise(() => {}) }),
    );
    expect(error.code).toBe("timeout");
  });

  test("maps a connection lost while reading the body to unavailable", async () => {
    const body = new ReadableStream({
      pull(controller) {
        controller.error(new TypeError("socket closed"));
      },
    });
    const error = await failure(request(async () => new Response(body)));
    expect(error.code).toBe("unavailable");
  });

  test("maps a read failure on an HTML body to invalid_response", async () => {
    const error = await failure(request(async () => new Response("<html>SECRET</html>")));
    expect(error.code).toBe("invalid_response");
    expect(error.status).toBe(200);
    expect(error.message).not.toContain("SECRET");
    expect(error.cause).toBeUndefined();
  });
});
