import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import type { z } from "zod";
import { LIMITS } from "../shared/contract";

const MAX_BODY_BYTES = 256 * 1024;

export class ApiError extends Error {
  override readonly name = "ApiError";

  constructor(
    readonly status: 400 | 403 | 404 | 409 | 413 | 415 | 502,
    readonly code: string,
  ) {
    super(code);
  }
}

// The answers hold patient data and links, so no browser or proxy may keep them.
export const noStore = createMiddleware(async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});

// There is no login, so another website must not change data through the operator's browser.
export function sameSiteGuard(publicBaseUrl: string) {
  const publicHost = new URL(publicBaseUrl).host;

  return createMiddleware(async (c, next) => {
    const reads = c.req.method === "GET" || c.req.method === "HEAD" || c.req.method === "OPTIONS";
    if (!reads && !isOwnPage(c, publicHost)) throw new ApiError(403, "cross_site_request");
    await next();
  });
}

function isOwnPage(c: Context, publicHost: string): boolean {
  const site = c.req.header("Sec-Fetch-Site");
  if (site !== undefined) return site !== "cross-site" && site !== "same-site";

  // Older browsers send only Origin; other clients send neither.
  const origin = c.req.header("Origin");
  if (origin === undefined) return true;
  if (!URL.canParse(origin)) return false;
  // Only the hosts are compared: behind a tunnel that ends TLS the schemes differ.
  const { host } = new URL(origin);
  return host !== "" && (host === c.req.header("Host")?.toLowerCase() || host === publicHost);
}

export const limitBody = limitTo(MAX_BODY_BYTES);
export const limitRecording = limitTo(LIMITS.recordingBytes);

function limitTo(maxSize: number) {
  return bodyLimit({
    maxSize,
    onError: () => {
      throw new ApiError(413, "payload_too_large");
    },
  });
}

export async function readJson<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new ApiError(400, "invalid_json");
    throw error;
  }
  const result = schema.safeParse(body);
  if (!result.success) throw new ApiError(400, "invalid_request");
  return result.data;
}
