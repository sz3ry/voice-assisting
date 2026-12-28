import { z } from "zod";
import type { Config } from "../config.ts";
import { providerRequest } from "./request.ts";
import type { FetchLike, StructuredLlm } from "./types.ts";

const COMPLETIONS_URL = "https://api.groq.com/openai/v1/chat/completions";
// Reasoning tokens count against this limit too, so it is far above the size of an answer.
const MAX_COMPLETION_TOKENS = 8192;

// Anything but "stop" means the answer may be incomplete.
const completion = z.object({
  choices: z.tuple(
    [z.object({ finish_reason: z.literal("stop"), message: z.object({ content: z.string() }) })],
    z.unknown(),
  ),
});

export function createGroq(config: Config["groq"], fetch: FetchLike = globalThis.fetch): StructuredLlm {
  return {
    async generate({ name, system, user, schema, timeoutMs }) {
      const { $schema, ...jsonSchema } = z.toJSONSchema(schema);

      return providerRequest({
        provider: "groq",
        url: COMPLETIONS_URL,
        init: {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${config.apiKey}` },
          body: JSON.stringify({
            model: config.model,
            temperature: 0,
            reasoning_effort: "low",
            max_completion_tokens: MAX_COMPLETION_TOKENS,
            messages: [
              { role: "system", content: system },
              { role: "user", content: user },
            ],
            response_format: { type: "json_schema", json_schema: { name, strict: true, schema: jsonSchema } },
          }),
        },
        timeoutMs,
        fetch,
        read: async (response) => {
          const [choice] = completion.parse(await response.json()).choices;
          return schema.parse(JSON.parse(choice.message.content));
        },
      });
    },
  };
}
