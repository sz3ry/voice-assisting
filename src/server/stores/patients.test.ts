import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InterviewStatus } from "../../shared/contract";
import { openDatabase } from "../db/database";
import { createPatient, deletePatient, listPatients } from "./patients";

const BASE_URL = "https://intake.example";
const NOW = new Date("2026-03-01T10:00:00.000Z");

let folder: string;
let audioDir: string;
let db: Database;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "patients-"));
  audioDir = join(folder, "audio");
  mkdirSync(audioDir);
  db = openDatabase(join(folder, "app.sqlite"));
});

afterEach(() => {
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

function add(firstName: string, lastName: string) {
  return createPatient(db, { firstName, lastName, birthDate: null }, NOW);
}

function addInterview(
  patientId: string,
  id: string,
  status: InterviewStatus,
  createdAt: string,
  audioPaths: (string | null)[] = [],
) {
  db.run(
    `INSERT INTO interviews (id, patient_id, profile_name, token, status, created_at, expires_at)
     VALUES (?, ?, 'Kardiologia', ?, ?, ?, '2026-04-01T00:00:00.000Z')`,
    [id, patientId, `token-${id}`, status, createdAt],
  );
  for (const [position, audioPath] of audioPaths.entries()) {
    db.run(
      `INSERT INTO interview_questions (id, interview_id, position, text, always_ask, audio_path)
       VALUES (?, ?, ?, 'Question', 0, ?)`,
      [`${id}-${position}`, id, position, audioPath],
    );
  }
}

test("creates a patient with no interviews and no external id", () => {
  const patient = createPatient(db, { firstName: "Jan", lastName: "Kowalski", birthDate: "1980-05-17" }, NOW);

  expect(patient).toEqual({
    id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    firstName: "Jan",
    lastName: "Kowalski",
    birthDate: "1980-05-17",
    interviews: [],
  });
  expect(listPatients(db, BASE_URL)).toStrictEqual([patient]);
  expect(db.query("SELECT external_id, created_at FROM patients").get()).toEqual({
    external_id: null,
    created_at: "2026-03-01T10:00:00.000Z",
  });
});

test("sorts by last name, then first name, in Polish order", () => {
  for (const lastName of ["Zych", "Łoś", "Dudek", "Ćwik", "Adamska"]) add("Ewa", lastName);
  add("Żaneta", "Dudek");
  add("Łucja", "Dudek");

  const names = listPatients(db, BASE_URL).map((p) => `${p.lastName} ${p.firstName}`);

  expect(names).toEqual([
    "Adamska Ewa",
    "Ćwik Ewa",
    "Dudek Ewa",
    "Dudek Łucja",
    "Dudek Żaneta",
    "Łoś Ewa",
    "Zych Ewa",
  ]);
});

test("summarizes interviews newest first, with question and audio counts", () => {
  const patient = add("Jan", "Kowalski");
  addInterview(patient.id, "old", "completed", "2026-01-01T00:00:00.000Z");
  addInterview(patient.id, "new", "preparing", "2026-02-01T00:00:00.000Z", ["new/0.mp3", null, "new/2.mp3"]);

  expect(listPatients(db, BASE_URL)[0]!.interviews).toEqual([
    {
      id: "new",
      profileName: "Kardiologia",
      status: "preparing",
      createdAt: "2026-02-01T00:00:00.000Z",
      expiresAt: "2026-04-01T00:00:00.000Z",
      link: null,
      questionCount: 3,
      audioCount: 2,
      answerCount: 0,
    },
    {
      id: "old",
      profileName: "Kardiologia",
      status: "completed",
      createdAt: "2026-01-01T00:00:00.000Z",
      expiresAt: "2026-04-01T00:00:00.000Z",
      link: null,
      questionCount: 0,
      audioCount: 0,
      answerCount: 0,
    },
  ]);
});

test.each([
  ["preparing", false],
  ["ready", true],
  ["in_progress", true],
  ["completed", false],
  ["preparation_failed", false],
  ["expired", false],
  ["cancelled", false],
] as const)("gives a %s interview a link: %s", (status, linked) => {
  const patient = add("Jan", "Kowalski");
  addInterview(patient.id, "one", status, "2026-01-01T00:00:00.000Z");

  const patients = listPatients(db, BASE_URL);

  expect(patients[0]!.interviews[0]!.link).toBe(linked ? "https://intake.example/i/token-one" : null);
  if (!linked) expect(JSON.stringify(patients)).not.toContain("token-one");
});

test("deletes the patient, the interviews and their audio folders only", async () => {
  const patient = add("Jan", "Kowalski");
  const other = add("Anna", "Nowak");
  addInterview(patient.id, "first", "completed", "2026-01-01T00:00:00.000Z", ["first/0.mp3"]);
  addInterview(patient.id, "second", "ready", "2026-02-01T00:00:00.000Z");
  addInterview(patient.id, "no-folder", "cancelled", "2026-02-02T00:00:00.000Z");
  addInterview(other.id, "kept", "ready", "2026-02-01T00:00:00.000Z");
  for (const id of ["first", "second", "kept"]) {
    mkdirSync(join(audioDir, id));
    await Bun.write(join(audioDir, id, "0.mp3"), "audio");
  }

  expect(await deletePatient(db, audioDir, patient.id)).toBe(true);

  expect(existsSync(join(audioDir, "first"))).toBe(false);
  expect(existsSync(join(audioDir, "second"))).toBe(false);
  expect(existsSync(join(audioDir, "kept", "0.mp3"))).toBe(true);
  expect(listPatients(db, BASE_URL).map((p) => p.id)).toEqual([other.id]);
  expect(db.query("SELECT COUNT(*) AS count FROM interviews").get()).toEqual({ count: 1 });
  expect(await deletePatient(db, audioDir, patient.id)).toBe(false);
});

test("does not touch any folder for an unknown id", async () => {
  mkdirSync(join(audioDir, "stray"));

  expect(await deletePatient(db, audioDir, "stray")).toBe(false);
  expect(await deletePatient(db, audioDir, "..")).toBe(false);

  expect(existsSync(join(audioDir, "stray"))).toBe(true);
});

// Root ignores folder permissions, so the removal cannot be made to fail.
test.skipIf(process.getuid?.() === 0)("logs a folder that cannot be removed and still deletes", async () => {
  const consoleError = spyOn(console, "error").mockImplementation(() => {});
  const patient = add("Jan", "Kowalski");
  addInterview(patient.id, "stuck", "ready", "2026-01-01T00:00:00.000Z");
  mkdirSync(join(audioDir, "stuck"));
  chmodSync(audioDir, 0o500);

  try {
    expect(await deletePatient(db, audioDir, patient.id)).toBe(true);
    expect(listPatients(db, BASE_URL)).toEqual([]);
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError.mock.calls[0]).toContain("stuck");
    expect(consoleError.mock.calls.flat().join(" ")).not.toContain(folder);
  } finally {
    chmodSync(audioDir, 0o700);
    consoleError.mockRestore();
  }
});

test("erases the deleted name from the database and WAL files", async () => {
  const patient = add("Jan", "Wyjątkowski");
  const onDisk = async () => {
    const files = ["app.sqlite", "app.sqlite-wal"].map((name) => Bun.file(join(folder, name)));
    const contents = await Promise.all(files.map(async (file) => Buffer.from(await file.arrayBuffer())));
    return Buffer.concat(contents).includes("Wyjątkowski");
  };
  expect(await onDisk()).toBe(true);

  await deletePatient(db, audioDir, patient.id);

  expect(await onDisk()).toBe(false);
});

test("logs that a reader kept the WAL file from being emptied", async () => {
  const consoleError = spyOn(console, "error").mockImplementation(() => {});
  const patient = add("Jan", "Kowalski");
  const reader = openDatabase(join(folder, "app.sqlite"));
  // The checkpoint would otherwise wait 5 s for the reader.
  db.run("PRAGMA busy_timeout = 0");

  try {
    reader.run("BEGIN");
    reader.query("SELECT id FROM patients").all();
    expect(await deletePatient(db, audioDir, patient.id)).toBe(true);
    expect(consoleError.mock.calls).toEqual([["WalCheckpointBusy"]]);

    reader.run("COMMIT");
    await deletePatient(db, audioDir, add("Anna", "Nowak").id);
    expect(consoleError).toHaveBeenCalledTimes(1);
  } finally {
    reader.close();
    consoleError.mockRestore();
  }
});
