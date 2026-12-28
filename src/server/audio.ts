import type { Database } from "bun:sqlite";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { logError } from "./log";
import type { SpeechSynthesizer } from "./providers/types";

export const PARALLEL_SYNTHESES = 2;

/** Runs a task when there is a free slot, in the order of asking. */
export type Limiter = <T>(task: () => Promise<T>) => Promise<T>;

/** `limitSynthesis` is shared by all jobs of a server, because the provider limits parallel calls per account. */
export type AudioDeps = { db: Database; synthesizer: SpeechSynthesizer; audioDir: string; limitSynthesis: Limiter };

type Question = { id: string; text: string };

export function createLimiter(slots: number): Limiter {
  let free = slots;
  const waiting: (() => void)[] = [];

  return async (task) => {
    if (free > 0) free -= 1;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await task();
    } finally {
      // The slot goes straight to the next in line.
      const next = waiting.shift();
      if (next) next();
      else free += 1;
    }
  };
}

/**
 * Makes the missing question audio of a `preparing` interview and then marks it `ready` or `preparation_failed`.
 * Never rejects: nothing awaits it.
 */
export async function prepareAudio(deps: AudioDeps, interviewId: string): Promise<void> {
  const { db, synthesizer, limitSynthesis } = deps;
  try {
    const missing = db
      .query<Question, [string]>(
        "SELECT id, text FROM interview_questions WHERE interview_id = ? AND audio_path IS NULL ORDER BY position",
      )
      .all(interviewId);
    let failed = false;

    // The wait for a slot can be long, so everything is checked again before the paid call.
    async function synthesize(text: string) {
      if (failed || !isPreparing(db, interviewId)) return null;
      try {
        return await synthesizer.synthesize(text);
      } catch (error) {
        // Set before the slot is free: it may go to the other worker of this job.
        failed = true;
        throw error;
      }
    }

    // A worker never rejects, so the status changes only after every running synthesis has ended.
    // Otherwise a retry could overlap this job and pay for the same audio twice.
    async function work() {
      try {
        // Stops after a cancellation, an expiry or a deletion.
        while (!failed && isPreparing(db, interviewId)) {
          const question = missing.shift();
          if (!question) return;
          const audio = await limitSynthesis(() => synthesize(question.text));
          if (!audio) return;
          await storeAudio(deps, interviewId, question.id, audio);
        }
      } catch (error) {
        failed = true;
        logError(error, interviewId);
      }
    }
    await Promise.all(Array.from({ length: PARALLEL_SYNTHESES }, work));

    // Both updates require `preparing`, so a late job cannot overwrite a cancellation.
    if (failed) {
      db.run("UPDATE interviews SET status = 'preparation_failed' WHERE id = ? AND status IN ('preparing')", [
        interviewId,
      ]);
    } else {
      db.run(
        `UPDATE interviews SET status = 'ready' WHERE id = ?1 AND status IN ('preparing') AND NOT EXISTS
           (SELECT 1 FROM interview_questions WHERE interview_id = ?1 AND audio_path IS NULL)`,
        [interviewId],
      );
    }
  } catch (error) {
    logError(error, interviewId);
  }
}

export async function removeInterviewAudio(audioDir: string, interviewId: string): Promise<void> {
  await rm(join(audioDir, interviewId), { recursive: true, force: true });
}

function isPreparing(db: Database, interviewId: string): boolean {
  return db.query("SELECT 1 FROM interviews WHERE id = ? AND status = 'preparing'").get(interviewId) !== null;
}

async function storeAudio({ db, audioDir }: AudioDeps, interviewId: string, questionId: string, audio: Uint8Array) {
  // The patient may be deleted during any of the awaits, together with the questions.
  const deleted = () => db.query("SELECT 1 FROM interview_questions WHERE id = ?").get(questionId) === null;
  if (deleted()) return;

  const path = `${interviewId}/${questionId}.mp3`;
  try {
    await mkdir(join(audioDir, interviewId), { recursive: true, mode: 0o700 });
    await Bun.write(join(audioDir, path), audio);
  } finally {
    // Writing can bring back a folder that the deletion has just removed.
    if (deleted()) await removeInterviewAudio(audioDir, interviewId);
  }
  db.run("UPDATE interview_questions SET audio_path = ? WHERE id = ?", [path, questionId]);
}
