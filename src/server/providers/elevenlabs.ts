import { z } from "zod";
import type { Config } from "../config";
import { providerRequest } from "./request";
import type { FetchLike, SpeechSynthesizer, SpeechTranscriber } from "./types";

export const SYNTHESIS_TIMEOUT_MS = 30_000;
export const TRANSCRIPTION_TIMEOUT_MS = 60_000;
const LANGUAGE = "pl";

const transcript = z.object({ text: z.string() });

const extensions: Record<string, string> = {
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
};

export function createElevenLabs(
  config: Config["elevenLabs"],
  fetch: FetchLike = globalThis.fetch,
): SpeechSynthesizer & SpeechTranscriber {
  function post<T>(
    path: string,
    request: { headers?: Record<string, string>; body: string | FormData },
    timeoutMs: number,
    read: (response: Response) => Promise<T>,
  ) {
    return providerRequest({
      provider: "elevenlabs",
      url: `${config.baseUrl}${path}`,
      init: {
        method: "POST",
        headers: { ...request.headers, "xi-api-key": config.apiKey },
        body: request.body,
      },
      timeoutMs,
      fetch,
      read,
    });
  }

  return {
    synthesize(text) {
      return post(
        `/v1/text-to-speech/${encodeURIComponent(config.voiceId)}?output_format=mp3_44100_128`,
        {
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            text,
            model_id: config.ttsModel,
            // eleven_multilingual_v2 does not support this field.
            ...(config.ttsModel === "eleven_v4" && { language_code: LANGUAGE }),
          }),
        },
        SYNTHESIS_TIMEOUT_MS,
        readAudio,
      );
    },

    transcribe(audio) {
      const type = audio.type.split(";")[0]!.trim().toLowerCase();
      const form = new FormData();
      form.append("model_id", config.sttModel);
      form.append("language_code", LANGUAGE);
      form.append("tag_audio_events", "false");
      form.append("file", audio, `recording.${extensions[type] ?? "bin"}`);

      // No content-type header: fetch adds it together with the multipart boundary.
      return post("/v1/speech-to-text", { body: form }, TRANSCRIPTION_TIMEOUT_MS, async (response) =>
        transcript.parse(await response.json()).text.trim(),
      );
    },
  };
}

async function readAudio(response: Response): Promise<Uint8Array> {
  // An error page served with status 200 must not be stored as a recording.
  const type = response.headers.get("content-type") ?? "";
  if (/^(text\/|application\/json)/i.test(type)) throw new Error("not audio");

  const audio = new Uint8Array(await response.arrayBuffer());
  if (audio.length === 0) throw new Error("empty audio");
  return audio;
}
