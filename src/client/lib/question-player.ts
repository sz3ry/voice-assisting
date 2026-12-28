/** 0.05 s of silence: a WAV header followed by 400 samples. */
const SILENCE = `data:audio/wav;base64,UklGRrQBAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YZABAACA${"gICA".repeat(133)}`;

export type QuestionPlayer = ReturnType<typeof createQuestionPlayer>;

/**
 * Plays the questions of a whole visit with one audio element: iOS lets an element play without a tap
 * only after it has played inside one.
 */
export function createQuestionPlayer() {
  const audio = new Audio();

  return {
    /** Call directly in a tap, before anything is awaited. */
    unlock(): void {
      audio.src = SILENCE;
      // A refusal here shows up again in `play`.
      audio.play().catch(() => {});
    },

    /** Plays from the beginning, in place of whatever was playing. Gives `false` when the browser refuses. */
    async play(url: string): Promise<boolean> {
      audio.src = url;
      try {
        await audio.play();
        return true;
      } catch (error) {
        // Stopped or replaced before it began, which is no refusal.
        return error instanceof DOMException && error.name === "AbortError";
      }
    },

    stop(): void {
      audio.pause();
    },
  };
}
