import { type Database, SQLiteError } from "bun:sqlite";
import type {
  AnswerInput,
  InterviewAnswers,
  InterviewInput,
  InterviewStatus,
  InterviewSummary,
} from "../../shared/contract";
import { ApiError } from "../http";

export const INTERVIEW_LIFETIME_MS = 604_800_000;

// Interviews that are not over yet: they can expire or be cancelled.
const OPEN = "status IN ('preparing', 'ready', 'in_progress', 'preparation_failed')";

const LINKED_STATUSES: readonly InterviewStatus[] = ["ready", "in_progress"];

type SummaryRow = Omit<InterviewSummary, "link"> & { patientId: string; token: string };

/** Keyed by patient id, newest first. */
export function interviewsByPatient(db: Database, publicBaseUrl: string): Map<string, InterviewSummary[]> {
  const summaries = new Map<string, InterviewSummary[]>();
  for (const { patientId, summary } of selectSummaries(db, publicBaseUrl, null)) {
    const list = summaries.get(patientId) ?? [];
    list.push(summary);
    summaries.set(patientId, list);
  }
  return summaries;
}

export function getInterview(db: Database, publicBaseUrl: string, id: string): InterviewSummary {
  return findInterview(db, publicBaseUrl, id).summary;
}

/** Every question with its approved answer, whatever became of the interview. */
export function getAnswers(db: Database, publicBaseUrl: string, id: string): InterviewAnswers {
  const { patientId, summary } = findInterview(db, publicBaseUrl, id);
  const { firstName, lastName } = db
    .query<{ firstName: string; lastName: string }, [string]>(
      "SELECT first_name AS firstName, last_name AS lastName FROM patients WHERE id = ?",
    )
    .get(patientId)!;
  const questions = db
    .query<{ id: string; text: string; answer: string | null; method: AnswerInput["method"] | null }, [string]>(
      `SELECT q.id, q.text, a.text AS answer, a.method
       FROM interview_questions q LEFT JOIN answers a ON a.question_id = q.id
       WHERE q.interview_id = ?
       ORDER BY q.position`,
    )
    .all(id)
    .map(({ id, text, answer, method }) => ({
      id,
      text,
      answer: answer === null ? null : { text: answer, method: method! },
    }));
  return { patientName: `${firstName} ${lastName}`, interview: summary, questions };
}

/** Returns the id of the new interview, which holds its own copy of the questions. */
export function createInterview(db: Database, patientId: string, input: InterviewInput, now: Date): string {
  const id = crypto.randomUUID();
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const expiresAt = new Date(now.getTime() + INTERVIEW_LIFETIME_MS);

  reportActiveInterview(
    db.transaction(() => {
      if (!db.query("SELECT 1 FROM patients WHERE id = ?").get(patientId)) throw new ApiError(404, "not_found");
      db.run(
        `INSERT INTO interviews (id, patient_id, profile_name, token, status, created_at, expires_at)
         VALUES (?, ?, ?, ?, 'preparing', ?, ?)`,
        [id, patientId, input.profileName, token, now.toISOString(), expiresAt.toISOString()],
      );
      const insert = db.query(
        "INSERT INTO interview_questions (id, interview_id, position, text, always_ask) VALUES (?, ?, ?, ?, ?)",
      );
      for (const [position, { text, alwaysAsk }] of input.questions.entries()) {
        insert.run(crypto.randomUUID(), id, position, text, alwaysAsk);
      }
    }),
  );
  return id;
}

export function cancelInterview(db: Database, id: string): void {
  db.transaction(() => {
    const update = db.run(`UPDATE interviews SET status = 'cancelled' WHERE id = ? AND ${OPEN}`, [id]);
    if (update.changes === 0) refuse(db, id);
    db.run("UPDATE interview_questions SET pending_transcript = NULL WHERE interview_id = ?", [id]);
  })();
}

/** Puts a failed interview back into preparation; the caller then starts the audio job. */
export function restartPreparation(db: Database, id: string): void {
  reportActiveInterview(() => {
    const update = db.run("UPDATE interviews SET status = 'preparing' WHERE id = ? AND status = 'preparation_failed'", [
      id,
    ]);
    if (update.changes === 0) refuse(db, id);
  });
}

export function expireOverdue(db: Database, now: Date): void {
  const overdue = `expires_at <= ? AND ${OPEN}`;
  const timestamp = now.toISOString();
  db.transaction(() => {
    db.run(
      `UPDATE interview_questions SET pending_transcript = NULL
       WHERE interview_id IN (SELECT id FROM interviews WHERE ${overdue})`,
      [timestamp],
    );
    db.run(`UPDATE interviews SET status = 'expired' WHERE ${overdue}`, [timestamp]);
  })();
}

/** For server start: no job survives a restart, so these would stay in preparation forever. */
export function failInterruptedPreparations(db: Database): void {
  db.run("UPDATE interviews SET status = 'preparation_failed' WHERE status = 'preparing'");
}

function findInterview(db: Database, publicBaseUrl: string, id: string) {
  const [found] = selectSummaries(db, publicBaseUrl, id);
  if (!found) throw new ApiError(404, "not_found");
  return found;
}

function selectSummaries(db: Database, publicBaseUrl: string, id: string | null) {
  return db
    .query<SummaryRow, [string | null]>(
      `SELECT i.id, i.patient_id AS patientId, i.profile_name AS profileName, i.token, i.status,
         i.created_at AS createdAt, i.expires_at AS expiresAt,
         COUNT(q.id) AS questionCount, COUNT(q.audio_path) AS audioCount, COUNT(a.id) AS answerCount
       FROM interviews i LEFT JOIN interview_questions q ON q.interview_id = i.id
       LEFT JOIN answers a ON a.question_id = q.id
       WHERE ?1 IS NULL OR i.id = ?1
       GROUP BY i.id
       ORDER BY i.created_at DESC, i.rowid DESC`,
    )
    .all(id)
    .map(({ patientId, token, ...interview }) => {
      const link = LINKED_STATUSES.includes(interview.status) ? `${publicBaseUrl}/i/${token}` : null;
      return { patientId, summary: { ...interview, link } };
    });
}

function refuse(db: Database, id: string): never {
  const exists = db.query("SELECT 1 FROM interviews WHERE id = ?").get(id);
  throw exists ? new ApiError(409, "invalid_interview_status") : new ApiError(404, "not_found");
}

function reportActiveInterview<T>(write: () => T): T {
  try {
    return write();
  } catch (error) {
    // The index one_active_interview_per_patient; SQLite names only its column in the message.
    if (error instanceof SQLiteError && error.message === "UNIQUE constraint failed: interviews.patient_id") {
      throw new ApiError(409, "active_interview_exists");
    }
    throw error;
  }
}
