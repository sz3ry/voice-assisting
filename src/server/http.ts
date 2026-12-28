import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import type { z } from "zod";

const MAX_BODY_BYTES = 256 * 1024;

export class ApiError extends Error {
  override readonly name = "ApiError";

  constructor(
    readonly status: 400 | 403 | 404 | 409 | 413,
    readonly code: string,
  ) {
    super(code);
  }
}

// There is no login, so another website must not change data through the operator's browser.
export const sameSiteGuard = createMiddleware(async (c, next) => {
  const site = c.req.header("Sec-Fetch-Site");
  const reads = c.req.method === "GET" || c.req.method === "HEAD" || c.req.method === "OPTIONS";
  if (!reads && (site === "cross-site" || site === "same-site")) {
    throw new ApiError(403, "cross_site_request");
  }
  await next();
});

export const limitBody = bodyLimit({
  maxSize: MAX_BODY_BYTES,
  onError: () => {
    throw new ApiError(413, "payload_too_large");
  },
});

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
