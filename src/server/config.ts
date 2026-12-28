import { z } from "zod";

const required = z.string({ error: "is required" });
const portError = "must be a port number from 1 to 65535";

const webUrl = z
  .string()
  .refine((value) => /^https?:\/\//i.test(value) && URL.canParse(value), "must be an http or https URL");

const environment = z.object({
  HOST: z.string().default("127.0.0.1"),
  PORT: z
    .string()
    .default("3000")
    .pipe(
      z
        .string()
        .regex(/^\d+$/, portError)
        .transform(Number)
        .pipe(z.number().min(1, portError).max(65535, portError)),
    ),
  PUBLIC_BASE_URL: webUrl.optional(),
  DATABASE_PATH: z.string().default("data/app.sqlite"),
  AUDIO_DIR: z.string().default("data/audio"),
  ELEVENLABS_API_KEY: required,
  ELEVENLABS_BASE_URL: z.string().default("https://api.elevenlabs.io"),
  ELEVENLABS_VOICE_ID: z.string().default("JBFqnCBsd6RMkjVDRZzb"),
  ELEVENLABS_TTS_MODEL: z.string().default("eleven_multilingual_v2"),
  ELEVENLABS_STT_MODEL: z.string().default("scribe_v2_medical"),
  GROQ_API_KEY: required,
  GROQ_MODEL: z.string().default("openai/gpt-oss-120b"),
});

export type Config = {
  host: string;
  port: number;
  publicBaseUrl: string;
  databasePath: string;
  audioDir: string;
  elevenLabs: {
    apiKey: string;
    baseUrl: string;
    voiceId: string;
    ttsModel: string;
    sttModel: string;
  };
  groq: { apiKey: string; model: string };
};

export function loadConfig(env: Record<string, string | undefined>): Config {
  const present = Object.fromEntries(
    Object.entries(env)
      .map(([name, value]) => [name, value?.trim()])
      .filter(([, value]) => value),
  );
  const result = environment.safeParse(present);
  if (!result.success) {
    // Only names and our own messages: the values may be secrets.
    const problems = result.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`);
    throw new Error(`Invalid configuration: ${problems.join("; ")}`);
  }

  const values = result.data;
  return {
    host: values.HOST,
    port: values.PORT,
    publicBaseUrl: (values.PUBLIC_BASE_URL ?? `http://localhost:${values.PORT}`).replace(/\/+$/, ""),
    databasePath: values.DATABASE_PATH,
    audioDir: values.AUDIO_DIR,
    elevenLabs: {
      apiKey: values.ELEVENLABS_API_KEY,
      baseUrl: values.ELEVENLABS_BASE_URL,
      voiceId: values.ELEVENLABS_VOICE_ID,
      ttsModel: values.ELEVENLABS_TTS_MODEL,
      sttModel: values.ELEVENLABS_STT_MODEL,
    },
    groq: { apiKey: values.GROQ_API_KEY, model: values.GROQ_MODEL },
  };
}
