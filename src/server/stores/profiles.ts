import { type Database, SQLiteError } from "bun:sqlite";
import { z } from "zod";
import { LIMITS, type Profile, type ProfileInput, type QuestionInput } from "../../shared/contract";
import { ApiError } from "../http";

export const questionInputSchema: z.ZodType<QuestionInput> = z.object({
  text: z.string().trim().min(1).max(LIMITS.questionText),
  alwaysAsk: z.boolean(),
});

export const questionListSchema = z.array(questionInputSchema).min(1).max(LIMITS.questions);

type QuestionRow = { profileId: string; text: string; alwaysAsk: number };

const collator = new Intl.Collator("pl");

export function listProfiles(db: Database): Profile[] {
  const rows = db
    .query<QuestionRow, []>(
      `SELECT profile_id AS profileId, text, always_ask AS alwaysAsk
       FROM profile_questions ORDER BY profile_id, position`,
    )
    .all();

  const questions = new Map<string, QuestionInput[]>();
  for (const { profileId, text, alwaysAsk } of rows) {
    const list = questions.get(profileId) ?? [];
    list.push({ text, alwaysAsk: alwaysAsk === 1 });
    questions.set(profileId, list);
  }

  return db
    .query<{ id: string; name: string }, []>("SELECT id, name FROM profiles")
    .all()
    .sort((a, b) => collator.compare(a.name, b.name))
    .map((profile) => ({ ...profile, questions: questions.get(profile.id) ?? [] }));
}

export function createProfile(db: Database, { name, questions }: ProfileInput, now: Date): Profile {
  const id = crypto.randomUUID();
  const timestamp = now.toISOString();
  reportTakenName(
    db.transaction(() => {
      db.run("INSERT INTO profiles (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)", [
        id,
        name,
        timestamp,
        timestamp,
      ]);
      insertQuestions(db, id, questions);
    }),
  );
  return { id, name, questions };
}

/** Returns null when there is no such profile. */
export function updateProfile(db: Database, id: string, { name, questions }: ProfileInput, now: Date): Profile | null {
  const found = reportTakenName(
    db.transaction(() => {
      const update = db.run("UPDATE profiles SET name = ?, updated_at = ? WHERE id = ?", [name, now.toISOString(), id]);
      if (update.changes === 0) return false;
      // Replaced as a whole: moving questions one by one would collide on the unique position.
      db.run("DELETE FROM profile_questions WHERE profile_id = ?", [id]);
      insertQuestions(db, id, questions);
      return true;
    }),
  );
  return found ? { id, name, questions } : null;
}

/** Returns false when there is no such profile. */
export function deleteProfile(db: Database, id: string): boolean {
  // The count of changes includes the questions removed by cascade.
  return db.run("DELETE FROM profiles WHERE id = ?", [id]).changes > 0;
}

function insertQuestions(db: Database, profileId: string, questions: QuestionInput[]): void {
  const insert = db.query(
    "INSERT INTO profile_questions (id, profile_id, position, text, always_ask) VALUES (?, ?, ?, ?, ?)",
  );
  for (const [position, { text, alwaysAsk }] of questions.entries()) {
    insert.run(crypto.randomUUID(), profileId, position, text, alwaysAsk);
  }
}

function reportTakenName<T>(write: () => T): T {
  try {
    return write();
  } catch (error) {
    // SQLite names the columns of the broken constraint only in the message.
    if (error instanceof SQLiteError && error.message === "UNIQUE constraint failed: profiles.name") {
      throw new ApiError(409, "profile_name_taken");
    }
    throw error;
  }
}
