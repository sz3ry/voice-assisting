import type { z } from "zod";

export type ProviderErrorCode =
  | "timeout"
  | "rate_limited"
  | "unavailable"
  | "rejected"
  | "invalid_response";

// Carries no cause, URL or response body: errors get logged, and those may hold patient data.
export class ProviderError extends Error {
  override readonly name = "ProviderError";

  constructor(
    readonly provider: "elevenlabs" | "groq",
    readonly code: ProviderErrorCode,
    readonly status?: number,
  ) {
    super(`${provider} request failed: ${code}${status === undefined ? "" : ` (status ${status})`}`);
  }
}

export interface SpeechSynthesizer {
  /** Returns MP3 audio. */
  synthesize(text: string): Promise<Uint8Array>;
}

export interface SpeechTranscriber {
  /** Returns the trimmed transcript; an empty string means nothing was heard. */
  transcribe(audio: Blob): Promise<string>;
}

export interface StructuredLlm {
  /** Groq strict mode needs every schema field to be required: use `.nullable()`, not `.optional()`. */
  generate<T>(request: {
    name: string;
    system: string;
    user: string;
    schema: z.ZodType<T>;
    timeoutMs: number;
  }): Promise<T>;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
