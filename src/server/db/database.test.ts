import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate, openDatabase } from "./database";

const NOW = "2026-01-01T00:00:00.000Z";

let db: Database;

afterEach(() => db.close());

function userVersion(): number {
  return db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version;
}

function count(table: string): number {
  return db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()!.n;
}

function insertPatient(id = "patient-1") {
  db.run("INSERT INTO patients (id, first_name, last_name, created_at) VALUES (?, 'Jan', 'Testowy', ?)", [id, NOW]);
}

function insertInterview(id: string, status: string) {
  db.run(
    `INSERT INTO interviews (id, patient_id, profile_name, token, status, created_at, expires_at)
     VALUES (?, 'patient-1', 'Profile', ?, ?, ?, ?)`,
    [id, `token-${id}`, status, NOW, NOW],
  );
}

function insertQuestion(id: string, position: number) {
  db.run(
    `INSERT INTO interview_questions (id, interview_id, position, text, always_ask)
     VALUES (?, 'interview-1', ?, 'Question?', 0)`,
    [id, position],
  );
}

describe("database file", () => {
  let folder: string;
  let path: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "intake-db-"));
    path = join(folder, "nested", "app.sqlite");
    db = openDatabase(path);
  });

  afterEach(() => {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  });

  test("configures the connection", () => {
    expect(db.query("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    expect(db.query("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    expect(db.query("PRAGMA busy_timeout").get()).toEqual({ timeout: 5000 });
  });

  test("keeps data across reopen", () => {
    insertPatient();
    db.close();

    db = openDatabase(path);

    expect(count("patients")).toBe(1);
    expect(userVersion()).toBe(1);
  });

  test("refuses a newer database", () => {
    db.run("PRAGMA user_version = 99");
    db.close();

    expect(() => openDatabase(path)).toThrow("99");
  });
});

describe("migrate", () => {
  beforeEach(() => {
    db = new Database(":memory:");
  });

  function tableNames(): string[] {
    return db
      .query<{ name: string }, []>("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => row.name);
  }

  test("rolls back a failed migration", () => {
    expect(() => migrate(db, ["CREATE TABLE a(x) STRICT_TYPO"])).toThrow();
    expect(userVersion()).toBe(0);

    expect(() => migrate(db, ["CREATE TABLE a(x)", "CREATE TABLE b(x); INVALID"])).toThrow();
    expect(userVersion()).toBe(1);
    expect(tableNames()).toEqual(["a"]);
  });
});

describe("schema", () => {
  beforeEach(() => {
    db = openDatabase(":memory:");
    insertPatient();
  });

  test("allows one active interview per patient", () => {
    insertInterview("interview-1", "ready");
    expect(() => insertInterview("interview-2", "ready")).toThrow("UNIQUE");

    db.run("UPDATE interviews SET status = 'cancelled' WHERE id = 'interview-1'");
    insertInterview("interview-2", "ready");

    expect(count("interviews")).toBe(2);
  });

  test("rejects unknown statuses", () => {
    expect(() => insertInterview("interview-1", "done")).toThrow("CHECK");
  });

  test("requires a quote for skipped questions", () => {
    insertInterview("interview-1", "ready");
    insertQuestion("question-1", 0);

    expect(() => db.run("UPDATE interview_questions SET state = 'skipped'")).toThrow("CHECK");
    expect(() => db.run("UPDATE interview_questions SET skip_quote = 'quote'")).toThrow("CHECK");
  });

  test("deletes everything with a patient", () => {
    insertInterview("interview-1", "in_progress");
    insertQuestion("question-1", 0);
    insertQuestion("question-2", 1);
    db.run(
      "INSERT INTO answers (id, question_id, text, method, created_at) VALUES ('answer-1', 'question-1', 'Answer', 'voice', ?)",
      [NOW],
    );
    db.run(
      `UPDATE interview_questions SET state = 'skipped', skip_quote = 'Answer', skip_source_answer_id = 'answer-1'
       WHERE id = 'question-2'`,
    );
    db.run("INSERT INTO reports (interview_id, status, created_at, updated_at) VALUES ('interview-1', 'pending', ?, ?)", [
      NOW,
      NOW,
    ]);

    db.run("DELETE FROM patients");

    for (const table of ["patients", "interviews", "interview_questions", "answers", "reports"]) {
      expect(count(table)).toBe(0);
    }
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});
