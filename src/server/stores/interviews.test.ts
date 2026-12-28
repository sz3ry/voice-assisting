import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import type { InterviewStatus } from "../../shared/contract";
import { openDatabase } from "../db/database";
import { ApiError } from "../http";
import {
  createInterview,
  expireOverdue,
  failInterruptedPreparations,
  getAnswers,
  getInterview,
  INTERVIEW_LIFETIME_MS,
} from "./interviews";
import { createPatient } from "./patients";

const NOW = new Date("2026-12-28T10:00:00.000Z");
const STATUSES: InterviewStatus[] = [
  "preparing",
  "ready",
  "in_progress",
  "completed",
  "preparation_failed",
  "expired",
  "cancelled",
];

let db: Database;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.close();
});

/** One interview per status, each for its own patient and with a transcript waiting. */
function addOneOfEach() {
  for (const status of STATUSES) {
    const patient = createPatient(db, { firstName: "Jan", lastName: status, birthDate: null }, NOW);
    const input = { profileName: "Kardiolog", questions: [{ text: "A", alwaysAsk: false }] };
    const id = createInterview(db, patient.id, input, NOW);
    db.run("UPDATE interviews SET status = ? WHERE id = ?", [status, id]);
    db.run("UPDATE interview_questions SET pending_transcript = 'heard' WHERE interview_id = ?", [id]);
  }
}

function rows() {
  return db
    .query<{ before: string; status: string; transcript: string | null }, []>(
      `SELECT p.last_name AS before, i.status, q.pending_transcript AS transcript
       FROM interviews i JOIN patients p ON p.id = i.patient_id
       JOIN interview_questions q ON q.interview_id = i.id`,
    )
    .all();
}

test("lives seven days", () => {
  expect(INTERVIEW_LIFETIME_MS).toBe(604_800_000);
});

test("expires only open interviews, exactly at the expiry time", () => {
  addOneOfEach();

  expireOverdue(db, new Date("2027-01-04T09:59:59.999Z"));
  for (const row of rows()) expect(row).toEqual({ before: row.before, status: row.before, transcript: "heard" });

  expireOverdue(db, new Date("2027-01-04T10:00:00.000Z"));

  const open = ["preparing", "ready", "in_progress", "preparation_failed"];
  expect(rows()).toHaveLength(7);
  for (const row of rows()) {
    const expires = open.includes(row.before);
    expect(row).toEqual({
      before: row.before,
      status: expires ? "expired" : row.before,
      transcript: expires ? null : "heard",
    });
  }
});

test("fails only the preparations that were interrupted", () => {
  addOneOfEach();

  failInterruptedPreparations(db);

  for (const row of rows()) {
    expect(row.status).toBe(row.before === "preparing" ? "preparation_failed" : row.before);
  }
});

const BASE = "https://intake.example";

/** A new interview with the questions A, B and C. */
function addInterview() {
  const patient = createPatient(db, { firstName: "Anna", lastName: "Nowak", birthDate: null }, NOW);
  const questions = ["A", "B", "C"].map((text) => ({ text, alwaysAsk: false }));
  const id = createInterview(db, patient.id, { profileName: "Kardiolog", questions }, NOW);
  return id;
}

function answer(interviewId: string, question: string, text: string, method: "voice" | "text") {
  db.run(
    `INSERT INTO answers (id, question_id, text, method, created_at)
     SELECT ?, id, ?, ?, ? FROM interview_questions WHERE interview_id = ? AND text = ?`,
    [crypto.randomUUID(), text, method, NOW.toISOString(), interviewId, question],
  );
}

test("counts the answers next to the questions and the audio", () => {
  const id = addInterview();
  addInterview();
  db.run("UPDATE interview_questions SET audio_path = text WHERE text <> 'C'");
  const counts = () => {
    const { questionCount, audioCount, answerCount } = getInterview(db, BASE, id);
    return { questionCount, audioCount, answerCount };
  };

  expect(counts()).toEqual({ questionCount: 3, audioCount: 2, answerCount: 0 });

  answer(id, "A", "Tak", "voice");
  answer(id, "B", "Nie", "text");

  expect(counts()).toEqual({ questionCount: 3, audioCount: 2, answerCount: 2 });
});

test.each(["in_progress", "expired", "cancelled"] as const)(
  "lists every question of a %s interview in order, with the approved answers",
  (status) => {
    const id = addInterview();
    // Asked in another order than inserted.
    db.run("UPDATE interview_questions SET position = 9 WHERE text = 'A'");
    answer(id, "A", "Tak,\nod wczoraj", "voice");
    answer(id, "B", "Nie", "text");
    db.run("UPDATE interview_questions SET pending_transcript = 'not approved' WHERE text = 'C'");
    db.run("UPDATE interviews SET status = ?", [status]);

    expect(getAnswers(db, BASE, id)).toStrictEqual({
      patientName: "Anna Nowak",
      interview: getInterview(db, BASE, id),
      questions: [
        { id: expect.any(String), text: "B", answer: { text: "Nie", method: "text" } },
        { id: expect.any(String), text: "C", answer: null },
        { id: expect.any(String), text: "A", answer: { text: "Tak,\nod wczoraj", method: "voice" } },
      ],
    });
  },
);

test("has no answers of an unknown interview", () => {
  expect(() => getAnswers(db, BASE, "missing")).toThrow(new ApiError(404, "not_found"));
});
