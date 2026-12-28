import type { SpeechSynthesizer } from "./providers/types";

/** For tests that must not produce audio. */
export const throwingSynthesizer: SpeechSynthesizer = {
  synthesize: () => Promise.reject(new Error("No synthesis expected")),
};

export type SynthesisCall = { text: string; resolve(): void; reject(error: unknown): void };

/** Every synthesis stays pending until the test settles it. The audio is the question text. */
export function fakeSynthesizer() {
  const calls: SynthesisCall[] = [];
  let running = 0;
  let maxRunning = 0;
  const synthesizer: SpeechSynthesizer = {
    synthesize(text) {
      const { promise, resolve, reject } = Promise.withResolvers<Uint8Array>();
      maxRunning = Math.max(maxRunning, ++running);
      calls.push({
        text,
        resolve() {
          running -= 1;
          resolve(new TextEncoder().encode(text));
        },
        reject(error) {
          running -= 1;
          reject(error);
        },
      });
      return promise;
    },
  };
  return { synthesizer, calls, maxRunning: () => maxRunning };
}

/** Polls for the outcome of work that nothing awaits. */
export async function until(done: () => boolean, limitMs = 2000): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (!done()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting");
    await Bun.sleep(1);
  }
}
