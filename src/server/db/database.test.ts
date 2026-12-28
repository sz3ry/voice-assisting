import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate, openDatabase } from "./database";
import { MIGRATIONS } from "./migrations";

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

function foreignKeys(): number {
  return db.query<{ foreign_keys: number }, []>("PRAGMA foreign_keys").get()!.foreign_keys;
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
    expect(db.query("PRAGMA secure_delete").get()).toEqual({ secure_delete: 1 });
  });

  test("removes deleted data from the file", () => {
    const name = "Zdzisława-Niepowtarzalna";
    db.run("INSERT INTO patients (id, first_name, last_name, created_at) VALUES ('patient-1', ?, 'Testowy', ?)", [
      name,
      NOW,
    ]);
    db.run("PRAGMA wal_checkpoint(TRUNCATE)");
    expect(readFileSync(path).includes(name)).toBe(true);

    db.run("DELETE FROM patients");
    db.run("PRAGMA wal_checkpoint(TRUNCATE)");

    expect(readFileSync(path).includes(name)).toBe(false);
  });

  test("creates a private data folder", () => {
    expect(statSync(join(folder, "nested")).mode & 0o777).toBe(0o700);
  });

  test("leaves the mode of an existing folder alone", () => {
    db.close();
    chmodSync(join(folder, "nested"), 0o755);

    db = openDatabase(path);

    expect(statSync(join(folder, "nested")).mode & 0o777).toBe(0o755);
  });

  test("keeps data across reopen", () => {
    insertPatient();
    db.close();

    db = openDatabase(path);

    expect(count("patients")).toBe(1);
    expect(userVersion()).toBe(2);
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
    expect(foreignKeys()).toBe(1);
  });

  // https://www.sqlite.org/lang_altertable.html, "other kinds of table schema changes"
  test("rebuilds a parent table without deleting its children", () => {
    migrate(db);
    db.run("PRAGMA foreign_keys = ON");
    insertPatient();
    insertInterview("interview-1", "in_progress");
    insertQuestion("question-1", 0);
    db.run(
      "INSERT INTO answers (id, question_id, text, method, created_at) VALUES ('answer-1', 'question-1', 'Answer', 'voice', ?)",
      [NOW],
    );
    db.run("INSERT INTO reports (interview_id, status, created_at, updated_at) VALUES ('interview-1', 'pending', ?, ?)", [
      NOW,
      NOW,
    ]);
    const objects = db
      .query<{ type: string; sql: string }, []>(
        "SELECT type, sql FROM sqlite_schema WHERE tbl_name = 'interviews' AND sql IS NOT NULL",
      )
      .all();
    const createTable = objects.find((object) => object.type === "table")!.sql;
    const indexes = objects.filter((object) => object.type === "index").map((object) => object.sql);
    expect(indexes).toHaveLength(2);

    const rebuild = [
      createTable.replace("CREATE TABLE interviews", "CREATE TABLE new_interviews"),
      "INSERT INTO new_interviews SELECT * FROM interviews",
      "DROP TABLE interviews",
      "ALTER TABLE new_interviews RENAME TO interviews",
      ...indexes,
    ].join(";\n");
    migrate(db, [...MIGRATIONS, rebuild]);

    expect(userVersion()).toBe(MIGRATIONS.length + 1);
    for (const table of ["interviews", "interview_questions", "answers", "reports"]) {
      expect(count(table)).toBe(1);
    }
    for (const table of ["interview_questions", "reports"]) {
      const references = db.query<{ table: string }, []>(`PRAGMA foreign_key_list(${table})`).all();
      expect(references.map((reference) => reference.table)).toContain("interviews");
    }
    expect(foreignKeys()).toBe(1);
  });

  test("rolls back a migration that leaves an orphan", () => {
    const schema = "CREATE TABLE parent(id INTEGER PRIMARY KEY); CREATE TABLE child(parent_id REFERENCES parent(id))";
    migrate(db, [schema]);

    expect(() => migrate(db, [schema, "INSERT INTO child VALUES (1)"])).toThrow("foreign key");

    expect(userVersion()).toBe(1);
    expect(count("child")).toBe(0);
    expect(foreignKeys()).toBe(1);
  });
});

describe("schema", () => {
  beforeEach(() => {
    db = openDatabase(":memory:");
    insertPatient();
  });

  test.each(["preparing", "ready", "in_progress"])("allows one active interview per patient: %s", (status) => {
    insertInterview("interview-1", status);
    expect(() => insertInterview("interview-2", status)).toThrow("UNIQUE");

    db.run("UPDATE interviews SET status = 'cancelled' WHERE id = 'interview-1'");
    insertInterview("interview-2", status);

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
