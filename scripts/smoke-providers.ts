// Manual live check of both providers. It uses paid API credit.
// The text is invented and fixed: never feed this script real patient data.
import { z } from "zod";
import { loadConfig } from "../src/server/config.ts";
import { createElevenLabs } from "../src/server/providers/elevenlabs.ts";
import { createGroq } from "../src/server/providers/groq.ts";

const TEXT =
  "Biorę aspirynę, siedemdziesiąt pięć miligramów, raz dziennie. Nie mam alergii na penicylinę.";
const LLM_TIMEOUT_MS = 30_000;

const answer = z.object({
  medication: z.string(),
  dose: z.string(),
  penicillin_allergy: z.boolean(),
});

async function timed<T>(label: string, call: () => Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await call();
  } finally {
    console.log(`${label}: ${Math.round(performance.now() - start)} ms`);
  }
}

try {
  const config = loadConfig(process.env);
  const elevenLabs = createElevenLabs(config.elevenLabs);
  const groq = createGroq(config.groq);

  const audio = await timed("synthesis", () => elevenLabs.synthesize(TEXT));
  const transcript = await timed("transcription", () =>
    elevenLabs.transcribe(new Blob([new Uint8Array(audio)], { type: "audio/mpeg" })),
  );
  console.log(`transcript: ${transcript}`);

  const result = await timed("llm", () =>
    groq.generate({
      name: "medication_intake",
      system:
        "Wyciągnij z wypowiedzi pacjenta lek, jego dawkę i informację, czy pacjent ma alergię na penicylinę.",
      user: transcript,
      schema: answer,
      timeoutMs: LLM_TIMEOUT_MS,
    }),
  );
  console.log(JSON.stringify(result));

  if (result.penicillin_allergy !== false) {
    console.error("Check failed: penicillin_allergy should be false.");
    process.exit(1);
  }
} catch (error) {
  // ProviderError and config errors carry no keys or response bodies.
  console.error(error instanceof Error ? error.message : "Unknown error");
  process.exit(1);
}
