import { describe, expect, test } from "bun:test";
import { createElevenLabs } from "./elevenlabs";
import type { FetchLike } from "./types";

const config = {
  apiKey: "test-key",
  baseUrl: "https://provider.test",
  voiceId: "voice-1",
  ttsModel: "eleven_multilingual_v2",
  sttModel: "scribe_v2_medical",
};

function fake(response: () => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init: init! });
    return response();
  };
  return { calls, fetch };
}

const mp3 = () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } });

describe("synthesize", () => {
  test("posts the text and returns the audio bytes", async () => {
    const { calls, fetch } = fake(mp3);
    const audio = await createElevenLabs(config, fetch).synthesize("Dzień dobry");

    expect(audio).toEqual(new Uint8Array([1, 2, 3]));
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe("https://provider.test/v1/text-to-speech/voice-1?output_format=mp3_44100_128");
    expect(init.method).toBe("POST");
    const headers = new Headers(init.headers);
    expect(headers.get("xi-api-key")).toBe("test-key");
    expect(headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(init.body as string)).toEqual({ text: "Dzień dobry", model_id: "eleven_multilingual_v2" });
  });

  test("adds the language code for eleven_v4", async () => {
    const { calls, fetch } = fake(mp3);
    await createElevenLabs({ ...config, ttsModel: "eleven_v4" }, fetch).synthesize("Dzień dobry");

    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      text: "Dzień dobry",
      model_id: "eleven_v4",
      language_code: "pl",
    });
  });

  test.each([
    ["an empty body", () => new Response(new Uint8Array(), { headers: { "content-type": "audio/mpeg" } })],
    ["an HTML page", () => new Response("<html></html>", { headers: { "content-type": "text/html" } })],
    ["a JSON document", () => Response.json({ detail: "nope" })],
  ])("rejects %s as invalid_response", async (_name, response) => {
    const { fetch } = fake(response);
    await expect(createElevenLabs(config, fetch).synthesize("Dzień dobry")).rejects.toMatchObject({
      provider: "elevenlabs",
      code: "invalid_response",
    });
  });
});

describe("transcribe", () => {
  const heard = () => Response.json({ text: "  Biorę aspirynę. " });

  test("posts the recording as multipart form data", async () => {
    const { calls, fetch } = fake(heard);
    const text = await createElevenLabs(config, fetch).transcribe(new Blob(["abc"], { type: "audio/webm" }));

    expect(text).toBe("Biorę aspirynę.");
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe("https://provider.test/v1/speech-to-text");
    expect(init.method).toBe("POST");
    const headers = new Headers(init.headers);
    expect(headers.get("xi-api-key")).toBe("test-key");
    expect(headers.has("content-type")).toBe(false);
    const form = init.body as FormData;
    expect([...form.keys()].sort()).toEqual(["file", "language_code", "model_id", "tag_audio_events"]);
    expect(form.get("model_id")).toBe("scribe_v2_medical");
    expect(form.get("language_code")).toBe("pl");
    expect(form.get("tag_audio_events")).toBe("false");
    expect(await (form.get("file") as File).text()).toBe("abc");
  });

  test.each([
    ["audio/webm;codecs=opus", "recording.webm"],
    ["audio/mp4", "recording.m4a"],
    ["audio/mpeg", "recording.mp3"],
    ["audio/ogg", "recording.bin"],
    ["", "recording.bin"],
  ])("names a '%s' recording %s", async (type, name) => {
    const { calls, fetch } = fake(heard);
    await createElevenLabs(config, fetch).transcribe(new Blob(["abc"], { type }));

    // Checked on the serialized request: that is what the provider receives.
    const sent = await new Request(calls[0]!.url, calls[0]!.init).text();
    expect(sent).toContain(`name="file"; filename="${name}"`);
  });

  test("does not send the name of the recording file", async () => {
    const { calls, fetch } = fake(heard);
    const file = new File(["abc"], "Jan-Kowalski.webm", { type: "audio/webm" });
    await createElevenLabs(config, fetch).transcribe(file);

    const sent = await new Request(calls[0]!.url, calls[0]!.init).text();
    expect(sent).toContain('name="file"; filename="recording.webm"');
    expect(sent).not.toContain("Jan-Kowalski");
  });

  test("returns an empty string when nothing was heard", async () => {
    const { fetch } = fake(() => Response.json({ text: " " }));
    expect(await createElevenLabs(config, fetch).transcribe(new Blob(["abc"]))).toBe("");
  });

  test("rejects a response without text as invalid_response", async () => {
    const { fetch } = fake(() => Response.json({}));
    await expect(createElevenLabs(config, fetch).transcribe(new Blob(["abc"]))).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});
