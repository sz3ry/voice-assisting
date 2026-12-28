import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import type { InterviewStatus } from "../../shared/contract";
import { openDatabase } from "../db/database";
import { createInterview, expireOverdue, failInterruptedPreparations, INTERVIEW_LIFETIME_MS } from "./interviews";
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
