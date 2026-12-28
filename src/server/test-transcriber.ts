import type { SpeechTranscriber } from "./providers/types";

/** For tests that must not send a recording. */
export const throwingTranscriber: SpeechTranscriber = {
  transcribe: () => Promise.reject(new Error("No transcription expected")),
};
