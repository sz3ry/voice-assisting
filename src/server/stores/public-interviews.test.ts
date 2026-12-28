import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { CONSENT_VERSION } from "../../shared/contract";
import { openDatabase } from "../db/database";
import { ApiError } from "../http";
import { createInterview } from "./interviews";
import { createPatient } from "./patients";
import { beginTranscription, currentQuestion, finishTranscription, saveAnswer, startInterview } from "./public-interviews";

const NOW = new Date("2026-12-28T10:00:00.000Z");

let db: Database;
let interviewId: string;
let token: string;
let questionId: string;

beforeEach(() => {
  db = openDatabase(":memory:");
  const patient = createPatient(db, { firstName: "Jan", lastName: "Kowalski", birthDate: null }, NOW);
  const questions = [
    { text: "A", alwaysAsk: false },
    { text: "B", alwaysAsk: false },
  ];
  interviewId = createInterview(db, patient.id, { profileName: "Kardiolog", questions }, NOW);
  db.run("UPDATE interviews SET status = 'ready'");
  db.run("UPDATE interview_questions SET audio_path = 'folder/' || position || '.mp3'");
  ({ token } = db.query<{ token: string }, []>("SELECT token FROM interviews").get()!);
  ({ id: questionId } = db.query<{ id: string }, []>("SELECT id FROM interview_questions WHERE position = 0").get()!);
  startInterview(db, token, CONSENT_VERSION, NOW);
});

afterEach(() => {
  db.close();
});

const answerCount = () => db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM answers").get()!.count;

test("describes the current question for its audio", () => {
  expect(currentQuestion(db, token, questionId)).toStrictEqual({
    interviewId,
    questionId,
    audioPath: "folder/0.mp3",
  });
});

test.each([
  ["no transcript is waiting", null],
  ["the transcript differs", "heard"],
  ["the transcript differs only in blanks", "heard it "],
])("refuses a voice answer when %s", (_, pending) => {
  db.run("UPDATE interview_questions SET pending_transcript = ? WHERE id = ?", [pending, questionId]);

  expect(() => saveAnswer(db, token, questionId, { method: "voice", text: "heard it" }, NOW)).toThrow(
    new ApiError(409, "transcript_changed"),
  );

  expect(answerCount()).toBe(0);
  expect(db.query("SELECT state, pending_transcript AS pending FROM interview_questions WHERE id = ?").get(questionId))
    .toEqual({ state: "pending", pending });
});

test("saves a voice answer that equals the waiting transcript", () => {
  db.run("UPDATE interview_questions SET pending_transcript = ' heard it ' WHERE id = ?", [questionId]);

  saveAnswer(db, token, questionId, { method: "voice", text: " heard it " }, NOW);

  expect(db.query("SELECT text, method, created_at AS createdAt FROM answers").all()).toEqual([
    { text: " heard it ", method: "voice", createdAt: "2026-12-28T10:00:00.000Z" },
  ]);
  expect(db.query("SELECT pending_transcript AS pending FROM interview_questions WHERE id = ?").get(questionId)).toEqual(
    { pending: null },
  );
});

const waiting = () =>
  db
    .query("SELECT pending_transcript AS transcript, failed_attempts AS failedAttempts FROM interview_questions WHERE id = ?")
    .get(questionId);

test("counts a new recording as a failed attempt only when a transcript is waiting", () => {
  beginTranscription(db, token, questionId);
  expect(waiting()).toEqual({ transcript: null, failedAttempts: 0 });

  finishTranscription(db, token, questionId, "heard");
  expect(waiting()).toEqual({ transcript: "heard", failedAttempts: 0 });

  beginTranscription(db, token, questionId);
  expect(waiting()).toEqual({ transcript: null, failedAttempts: 1 });
});

test.each([null, ""])("counts the outcome %j as a failed attempt", (text) => {
  finishTranscription(db, token, questionId, text);

  expect(waiting()).toEqual({ transcript: null, failedAttempts: 1 });
});

test("changes nothing once the question is no longer current", () => {
  saveAnswer(db, token, questionId, { method: "text", text: "typed" }, NOW);
  const refused = new ApiError(409, "question_not_current");

  expect(() => beginTranscription(db, token, questionId)).toThrow(refused);
  expect(() => finishTranscription(db, token, questionId, "heard")).toThrow(refused);
  expect(() => finishTranscription(db, token, questionId, null)).toThrow(refused);

  expect(waiting()).toEqual({ transcript: null, failedAttempts: 0 });
});
