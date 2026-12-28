import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLimiter, prepareAudio } from "./audio";
import { openDatabase } from "./db/database";
import { ProviderError } from "./providers/types";
import { cancelInterview, createInterview, restartPreparation } from "./stores/interviews";
import { createPatient, deletePatient } from "./stores/patients";
import { fakeSynthesizer, until } from "./test-synthesizer";

const NOW = new Date("2026-03-01T10:00:00.000Z");

let folder: string;
let audioDir: string;
let db: Database;
let fake: ReturnType<typeof fakeSynthesizer>;
let consoleError: ReturnType<typeof spyOn<Console, "error">>;
let patientId: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "audio-"));
  audioDir = join(folder, "audio");
  db = openDatabase(":memory:");
  fake = fakeSynthesizer();
  consoleError = spyOn(console, "error").mockImplementation(() => {});
  patientId = createPatient(db, { firstName: "Jan", lastName: "Kowalski", birthDate: null }, NOW).id;
});

afterEach(() => {
  consoleError.mockRestore();
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

function add(count: number) {
  const questions = Array.from({ length: count }, (_, index) => ({ text: `Q${index + 1}`, alwaysAsk: false }));
  return createInterview(db, patientId, { profileName: "Kardiolog", questions }, NOW);
}

function prepare(id: string, dir = audioDir) {
  return prepareAudio({ db, synthesizer: fake.synthesizer, audioDir: dir, limitSynthesis: createLimiter(2) }, id);
}

function status(id: string) {
  return db.query<{ status: string }, [string]>("SELECT status FROM interviews WHERE id = ?").get(id)?.status;
}

function questions(id: string) {
  return db
    .query<{ id: string; text: string; audioPath: string | null }, [string]>(
      "SELECT id, text, audio_path AS audioPath FROM interview_questions WHERE interview_id = ? ORDER BY position",
    )
    .all(id);
}

/** Lets a job run as far as it can without another synthesis result. */
const settle = () => Bun.sleep(20);

async function called(count: number) {
  await until(() => fake.calls.length >= count);
}

test("stores one file per question and becomes ready, two syntheses at a time", async () => {
  const id = add(5);
  const job = prepare(id);

  for (let index = 0; index < 5; index++) {
    await called(Math.min(index + 2, 5));
    await settle();
    expect(fake.calls).toHaveLength(Math.min(index + 2, 5));
    expect(status(id)).toBe("preparing");
    fake.calls[index]!.resolve();
  }
  await job;

  expect(fake.maxRunning()).toBe(2);
  expect(fake.calls.map((call) => call.text)).toEqual(["Q1", "Q2", "Q3", "Q4", "Q5"]);
  expect(status(id)).toBe("ready");
  for (const question of questions(id)) {
    expect(question.audioPath).toBe(`${id}/${question.id}.mp3`);
    expect(await Bun.file(join(audioDir, question.audioPath!)).text()).toBe(question.text);
  }
  expect(consoleError).not.toHaveBeenCalled();
});

test("creates the audio folders for the owner only", async () => {
  const id = add(1);
  const job = prepare(id);
  await called(1);
  fake.calls[0]!.resolve();
  await job;

  expect(statSync(audioDir).mode & 0o777).toBe(0o700);
  expect(statSync(join(audioDir, id)).mode & 0o777).toBe(0o700);
});

test("finishes the running syntheses after a failure, and a retry makes only the missing audio", async () => {
  const id = add(5);
  const job = prepare(id);
  await called(2);
  fake.calls[0]!.resolve();
  await called(3);
  fake.calls[2]!.reject(new ProviderError("elevenlabs", "rate_limited", 429));
  await settle();
  // The second synthesis is still running, so a retry must not be possible yet.
  expect(status(id)).toBe("preparing");
  fake.calls[1]!.resolve();
  await job;

  expect(status(id)).toBe("preparation_failed");
  expect(fake.calls).toHaveLength(3);
  expect(questions(id).map((question) => question.audioPath !== null)).toEqual([true, true, false, false, false]);
  for (const { audioPath } of questions(id).slice(0, 2)) {
    expect(existsSync(join(audioDir, audioPath!))).toBe(true);
  }
  expect(consoleError).toHaveBeenCalledTimes(1);
  expect(consoleError.mock.calls[0]!.slice(0, 4)).toEqual(["ProviderError", "elevenlabs", "rate_limited", 429]);
  expect(consoleError.mock.calls.flat().join(" ")).not.toContain("request failed");

  restartPreparation(db, id);
  const retry = prepare(id);
  for (let index = 3; index < 6; index++) {
    await called(index + 1);
    fake.calls[index]!.resolve();
  }
  await retry;

  expect(fake.calls.slice(3).map((call) => call.text)).toEqual(["Q3", "Q4", "Q5"]);
  expect(status(id)).toBe("ready");
});

test("fails the preparation when a file cannot be written", async () => {
  const id = add(3);
  const notAFolder = join(folder, "file");
  await Bun.write(notAFolder, "");
  const job = prepare(id, notAFolder);
  await called(2);
  fake.calls[0]!.resolve();
  fake.calls[1]!.resolve();
  await job;

  expect(status(id)).toBe("preparation_failed");
  expect(questions(id).map((question) => question.audioPath)).toEqual([null, null, null]);
  expect(consoleError).toHaveBeenCalled();
  expect(consoleError.mock.calls.flat().join(" ")).not.toContain(folder);
});

test.each([2, 5])("stays cancelled when cancelled during synthesis of %i questions", async (count) => {
  const id = add(count);
  const job = prepare(id);
  await called(2);
  cancelInterview(db, id);
  fake.calls[0]!.resolve();
  fake.calls[1]!.resolve();
  await job;

  expect(status(id)).toBe("cancelled");
  expect(fake.calls).toHaveLength(2);
});

test("does not report a failure over a cancellation", async () => {
  const id = add(1);
  const job = prepare(id);
  await called(1);
  cancelInterview(db, id);
  fake.calls[0]!.reject(new ProviderError("elevenlabs", "unavailable", 503));
  await job;

  expect(status(id)).toBe("cancelled");
});

test("leaves no folder when the patient is deleted during synthesis", async () => {
  const id = add(5);
  const job = prepare(id);
  await called(2);
  fake.calls[0]!.resolve();
  await called(3);
  expect(existsSync(join(audioDir, id))).toBe(true);
  await deletePatient(db, audioDir, patientId);
  fake.calls[1]!.resolve();
  fake.calls[2]!.resolve();
  await job;

  expect(existsSync(join(audioDir, id))).toBe(false);
  expect(fake.calls).toHaveLength(3);
});

test("leaves no folder when the patient is deleted while a file is being written", async () => {
  const id = add(1);
  const write = Bun.write;
  const spy = spyOn(Bun, "write").mockImplementationOnce(async (...args) => {
    await deletePatient(db, audioDir, patientId);
    // Bun.write creates missing folders, so the file reappears after the removal.
    return write(...(args as Parameters<typeof write>));
  });

  try {
    const job = prepare(id);
    await called(1);
    fake.calls[0]!.resolve();
    await job;
    expect(spy).toHaveBeenCalledTimes(1);
  } finally {
    spy.mockRestore();
  }

  expect(existsSync(join(audioDir, id))).toBe(false);
});

test("resolves even when the database is gone", async () => {
  const id = add(1);
  const closed = openDatabase(":memory:");
  closed.close();

  await prepareAudio(
    { db: closed, synthesizer: fake.synthesizer, audioDir, limitSynthesis: createLimiter(2) },
    id,
  );

  expect(consoleError).toHaveBeenCalled();
});
