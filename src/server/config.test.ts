import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config";

const keys = { ELEVENLABS_API_KEY: "eleven-key", GROQ_API_KEY: "groq-key" };

function errorMessage(env: Record<string, string | undefined>): string {
  try {
    loadConfig(env);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("loadConfig did not throw");
}

describe("loadConfig", () => {
  test("applies defaults", () => {
    expect(loadConfig(keys)).toEqual({
      host: "127.0.0.1",
      port: 3000,
      publicBaseUrl: "http://localhost:3000",
      databasePath: "data/app.sqlite",
      audioDir: "data/audio",
      elevenLabs: {
        apiKey: "eleven-key",
        baseUrl: "https://api.elevenlabs.io",
        voiceId: "JBFqnCBsd6RMkjVDRZzb",
        ttsModel: "eleven_multilingual_v2",
        sttModel: "scribe_v2_medical",
      },
      groq: { apiKey: "groq-key", model: "openai/gpt-oss-120b" },
    });
  });

  test("removes a trailing slash from the public base URL", () => {
    const config = loadConfig({ ...keys, PUBLIC_BASE_URL: "https://intake.example/" });
    expect(config.publicBaseUrl).toBe("https://intake.example");
  });

  test("removes all trailing slashes from the public base URL", () => {
    expect(loadConfig({ ...keys, PUBLIC_BASE_URL: "https://x//" }).publicBaseUrl).toBe("https://x");
  });

  test.each(["intake.example", "ftp://x"])("rejects %s as the public base URL", (url) => {
    const message = errorMessage({ ...keys, PUBLIC_BASE_URL: url });
    expect(message).toContain("PUBLIC_BASE_URL");
    expect(message).not.toContain(url);
  });

  test("derives the default public base URL from the port", () => {
    expect(loadConfig({ ...keys, PORT: "4000" }).publicBaseUrl).toBe("http://localhost:4000");
  });

  test("treats blank values as missing", () => {
    expect(() => loadConfig({ ...keys, GROQ_API_KEY: "  " })).toThrow("GROQ_API_KEY");
    expect(loadConfig({ ...keys, HOST: "" }).host).toBe("127.0.0.1");
  });

  test("reports all problems without values", () => {
    const message = errorMessage({ GROQ_API_KEY: "groq-key", PORT: "secret-x" });
    expect(message).toContain("ELEVENLABS_API_KEY");
    expect(message).toContain("PORT");
    expect(message).not.toContain("secret-x");
  });

  test("rejects ports outside 1-65535", () => {
    expect(() => loadConfig({ ...keys, PORT: "0" })).toThrow("PORT");
    expect(() => loadConfig({ ...keys, PORT: "65536" })).toThrow("PORT");
    expect(loadConfig({ ...keys, PORT: "1" }).port).toBe(1);
    expect(loadConfig({ ...keys, PORT: "65535" }).port).toBe(65535);
  });
});
