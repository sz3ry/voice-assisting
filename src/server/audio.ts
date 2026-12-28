import type { Database } from "bun:sqlite";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { logError } from "./log";
import type { SpeechSynthesizer } from "./providers/types";

const PARALLEL_SYNTHESES = 2;

type AudioDeps = { db: Database; synthesizer: SpeechSynthesizer; audioDir: string };

type Question = { id: string; text: string };

/**
 * Makes the missing question audio of a `preparing` interview and then marks it `ready` or `preparation_failed`.
 * Never rejects: nothing awaits it.
 */
export async function prepareAudio(deps: AudioDeps, interviewId: string): Promise<void> {
  const { db } = deps;
  try {
    const missing = db
      .query<Question, [string]>(
        "SELECT id, text FROM interview_questions WHERE interview_id = ? AND audio_path IS NULL ORDER BY position",
      )
      .all(interviewId);
    let failed = false;

    // A worker never rejects, so the status changes only after every running synthesis has ended.
    // Otherwise a retry could overlap this job and pay for the same audio twice.
    async function work() {
      try {
        // Stops after a cancellation, an expiry or a deletion.
        while (!failed && isPreparing(db, interviewId)) {
          const question = missing.shift();
          if (!question) return;
          await makeAudio(deps, interviewId, question);
        }
      } catch (error) {
        failed = true;
        logError(error);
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
    logError(error);
  }
}

export async function removeInterviewAudio(audioDir: string, interviewId: string): Promise<void> {
  await rm(join(audioDir, interviewId), { recursive: true, force: true });
}

function isPreparing(db: Database, interviewId: string): boolean {
  return db.query("SELECT 1 FROM interviews WHERE id = ? AND status = 'preparing'").get(interviewId) !== null;
}

async function makeAudio({ db, synthesizer, audioDir }: AudioDeps, interviewId: string, question: Question) {
  const audio = await synthesizer.synthesize(question.text);
  // The patient may be deleted during any of the awaits, together with the questions.
  const deleted = () => db.query("SELECT 1 FROM interview_questions WHERE id = ?").get(question.id) === null;
  if (deleted()) return;

  const path = `${interviewId}/${question.id}.mp3`;
  try {
    await mkdir(join(audioDir, interviewId), { recursive: true, mode: 0o700 });
    await Bun.write(join(audioDir, path), audio);
  } finally {
    // Writing can bring back a folder that the deletion has just removed.
    if (deleted()) await removeInterviewAudio(audioDir, interviewId);
  }
  db.run("UPDATE interview_questions SET audio_path = ? WHERE id = ?", [path, question.id]);
}
