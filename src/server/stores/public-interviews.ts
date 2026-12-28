import type { Database } from "bun:sqlite";
import { type AnswerInput, CONSENT_VERSION, type InterviewStatus, type PublicInterview } from "../../shared/contract";
import { ApiError } from "../http";

type ClosedStatus = "completed" | "expired" | "cancelled";
type Interview = { id: string; status: "ready" | "in_progress" | ClosedStatus };
type Question = {
  id: string;
  position: number;
  text: string;
  state: "pending" | "answered" | "skipped";
  audioPath: string | null;
  failedAttempts: number;
  pendingTranscript: string | null;
};

const QUESTION_COLUMNS = `id, position, text, state, audio_path AS audioPath, failed_attempts AS failedAttempts,
  pending_transcript AS pendingTranscript`;

export function getPublicInterview(db: Database, token: string): PublicInterview {
  return publicView(db, findInterview(db, token));
}

/** Records the consent. An interview that has already started keeps the first one. */
export function startInterview(db: Database, token: string, consentVersion: string, now: Date): PublicInterview {
  return db.transaction(() => {
    const interview = findInterview(db, token);
    refuseClosed(interview);
    if (interview.status === "ready") {
      if (consentVersion !== CONSENT_VERSION) throw new ApiError(409, "consent_outdated");
      const timestamp = now.toISOString();
      db.run(
        `UPDATE interviews SET status = 'in_progress', consent_at = ?, consent_version = ?, started_at = ?
         WHERE id = ?`,
        [timestamp, consentVersion, timestamp, interview.id],
      );
    }
    return getPublicInterview(db, token);
  })();
}

/** The question the patient has to answer now; throws when `questionId` is not that one. */
export function currentQuestion(db: Database, token: string, questionId: string) {
  const interview = findInterview(db, token);
  const question = findQuestion(db, interview.id, questionId);
  refuseUnlessCurrent(db, interview, question);
  if (question.audioPath === null) throw new Error("Question without audio");
  return { interviewId: interview.id, questionId: question.id, audioPath: question.audioPath };
}

/** Clears the way for a new recording. One made while a transcript is waiting rejects that transcript. */
export function beginTranscription(db: Database, token: string, questionId: string): void {
  db.transaction(() => {
    const question = findCurrentQuestion(db, token, questionId);
    if (question.pendingTranscript !== null) countFailedAttempt(db, question.id);
  })();
}

/** Stores what was heard; `null` means that the provider failed. Throws when the question is no longer current. */
export function finishTranscription(db: Database, token: string, questionId: string, text: string | null): void {
  db.transaction(() => {
    const question = findCurrentQuestion(db, token, questionId);
    if (text === null || text === "") countFailedAttempt(db, question.id);
    else db.run("UPDATE interview_questions SET pending_transcript = ? WHERE id = ?", [text, question.id]);
  })();
}

/** A repeated answer changes nothing and returns the current state, so a client may safely send it again. */
export function saveAnswer(
  db: Database,
  token: string,
  questionId: string,
  { method, text }: AnswerInput,
  now: Date,
): PublicInterview {
  return db.transaction(() => {
    const interview = findInterview(db, token);
    const question = findQuestion(db, interview.id, questionId);
    if (question.state === "answered") return publicView(db, interview);
    refuseUnlessCurrent(db, interview, question);
    // Only the text the server has heard itself may be saved as spoken.
    if (method === "voice" && text !== question.pendingTranscript) throw new ApiError(409, "transcript_changed");

    const timestamp = now.toISOString();
    db.run("INSERT INTO answers (id, question_id, text, method, created_at) VALUES (?, ?, ?, ?, ?)", [
      crypto.randomUUID(),
      question.id,
      text,
      method,
      timestamp,
    ]);
    db.run("UPDATE interview_questions SET state = 'answered', pending_transcript = NULL WHERE id = ?", [question.id]);
    if (!firstPending(db, interview.id)) {
      db.run("UPDATE interviews SET status = 'completed', completed_at = ? WHERE id = ?", [timestamp, interview.id]);
    }
    return getPublicInterview(db, token);
  })();
}

// An interview that was never ready has no link yet, so its token is as good as unknown.
function findInterview(db: Database, token: string): Interview {
  const interview = db
    .query<{ id: string; status: InterviewStatus }, [string]>("SELECT id, status FROM interviews WHERE token = ?")
    .get(token);
  if (!interview || interview.status === "preparing" || interview.status === "preparation_failed") {
    throw new ApiError(404, "not_found");
  }
  return { id: interview.id, status: interview.status };
}

function findQuestion(db: Database, interviewId: string, questionId: string): Question {
  const question = db
    .query<Question, [string, string]>(
      `SELECT ${QUESTION_COLUMNS} FROM interview_questions WHERE interview_id = ? AND id = ?`,
    )
    .get(interviewId, questionId);
  if (!question) throw new ApiError(404, "not_found");
  return question;
}

function firstPending(db: Database, interviewId: string): Question | null {
  return db
    .query<Question, [string]>(
      `SELECT ${QUESTION_COLUMNS} FROM interview_questions
       WHERE interview_id = ? AND state = 'pending' ORDER BY position LIMIT 1`,
    )
    .get(interviewId);
}

function findCurrentQuestion(db: Database, token: string, questionId: string): Question {
  const interview = findInterview(db, token);
  const question = findQuestion(db, interview.id, questionId);
  refuseUnlessCurrent(db, interview, question);
  return question;
}

function countFailedAttempt(db: Database, questionId: string): void {
  db.run(
    "UPDATE interview_questions SET failed_attempts = failed_attempts + 1, pending_transcript = NULL WHERE id = ?",
    [questionId],
  );
}

function refuseClosed({ status }: Interview): void {
  if (status !== "ready" && status !== "in_progress") throw new ApiError(409, "interview_closed");
}

function refuseUnlessCurrent(db: Database, interview: Interview, question: Question): void {
  refuseClosed(interview);
  if (interview.status === "ready") throw new ApiError(409, "interview_not_started");
  if (firstPending(db, interview.id)?.id !== question.id) throw new ApiError(409, "question_not_current");
}

function publicView(db: Database, { id, status }: Interview): PublicInterview {
  if (status !== "ready" && status !== "in_progress") return { status };

  const { questionCount } = db
    .query<{ questionCount: number }, [string]>(
      "SELECT COUNT(*) AS questionCount FROM interview_questions WHERE interview_id = ?",
    )
    .get(id)!;
  if (status === "ready") return { status, questionCount };

  const current = firstPending(db, id);
  if (!current) throw new Error("Interview in progress without a question");
  const { id: questionId, position, text, failedAttempts } = current;
  return { status, questionCount, question: { id: questionId, number: position + 1, text, failedAttempts } };
}
