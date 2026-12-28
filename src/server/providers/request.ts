import { ProviderError, type FetchLike } from "./types.ts";

/**
 * Calls a provider and reads its answer within one time limit.
 * Every failure is a ProviderError. `read` only ever sees a fully received, successful response.
 */
export async function providerRequest<T>(options: {
  provider: ProviderError["provider"];
  url: string;
  init: RequestInit;
  timeoutMs: number;
  fetch: FetchLike;
  read: (response: Response) => Promise<T>;
}): Promise<T> {
  const { provider, url, init, timeoutMs, fetch, read } = options;
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Raced against the work, so the limit holds even for a step that ignores the signal.
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ProviderError(provider, "timeout"));
    }, timeoutMs);
  });

  async function exchange(): Promise<T> {
    let response: Response;
    let body: ArrayBuffer;
    try {
      response = await fetch(url, { ...init, signal });
      if (!response.ok) {
        // Discard the unread body; the status says enough.
        response.body?.cancel().catch(() => {});
        throw new ProviderError(provider, codeForStatus(response.status), response.status);
      }
      body = await response.arrayBuffer();
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(provider, signal.aborted ? "timeout" : "unavailable");
    }

    try {
      return await read(new Response(body, { headers: response.headers }));
    } catch {
      throw new ProviderError(provider, "invalid_response", response.status);
    }
  }

  try {
    return await Promise.race([exchange(), timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

function codeForStatus(status: number) {
  if (status === 429) return "rate_limited";
  return status >= 500 ? "unavailable" : "rejected";
}
