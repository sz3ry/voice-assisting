import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { createGroq } from "./groq.ts";
import type { FetchLike } from "./types.ts";

const config = { apiKey: "test-key", model: "test-model" };

const request = {
  name: "intake",
  system: "Extract the medication.",
  user: "I take aspirin.",
  schema: z.object({ medication: z.string() }),
  timeoutMs: 1_000,
};

function fake(response: () => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init: init! });
    return response();
  };
  return { calls, fetch };
}

const completion = (content: string | null, finishReason = "stop") =>
  Response.json({ choices: [{ message: { role: "assistant", content }, finish_reason: finishReason }] });

test("posts a strict JSON schema request", async () => {
  const { calls, fetch } = fake(() => completion('{"medication":"aspiryna"}'));
  await createGroq(config, fetch).generate(request);

  expect(calls).toHaveLength(1);
  const { url, init } = calls[0]!;
  expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
  expect(init.method).toBe("POST");
  const headers = new Headers(init.headers);
  expect(headers.get("authorization")).toBe("Bearer test-key");
  expect(headers.get("content-type")).toBe("application/json");
  expect(JSON.parse(init.body as string)).toEqual({
    model: "test-model",
    temperature: 0,
    reasoning_effort: "low",
    max_completion_tokens: 8192,
    messages: [
      { role: "system", content: "Extract the medication." },
      { role: "user", content: "I take aspirin." },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "intake",
        strict: true,
        schema: {
          type: "object",
          properties: { medication: { type: "string" } },
          required: ["medication"],
          additionalProperties: false,
        },
      },
    },
  });
});

test("returns the parsed answer", async () => {
  const { fetch } = fake(() => completion('{"medication":"aspiryna"}'));
  expect(await createGroq(config, fetch).generate(request)).toEqual({ medication: "aspiryna" });
});

describe("rejects as invalid_response", () => {
  test.each([
    ["no choices", () => Response.json({ choices: [] })],
    ["null content", () => completion(null)],
    ["broken JSON", () => completion('{"medication":')],
    ["a schema mismatch", () => completion('{"medication":5}')],
    ["a cut off answer", () => completion('{"medication":"aspiryna"}', "length")],
  ])("%s", async (_name, response) => {
    const { fetch } = fake(response);
    await expect(createGroq(config, fetch).generate(request)).rejects.toMatchObject({
      provider: "groq",
      code: "invalid_response",
    });
  });
});

test("honours the time limit of the call", async () => {
  const fetch: FetchLike = () => new Promise<Response>(() => {});
  await expect(createGroq(config, fetch).generate({ ...request, timeoutMs: 20 })).rejects.toMatchObject({
    provider: "groq",
    code: "timeout",
  });
}, 1_000);
