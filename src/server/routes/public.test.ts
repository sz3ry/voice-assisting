import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONSENT_VERSION, type InterviewStatus, type PublicInterview } from "../../shared/contract";
import { createApp } from "../app";
import { openDatabase } from "../db/database";
import { createInterview } from "../stores/interviews";
import { createPatient } from "../stores/patients";
import { throwingSynthesizer } from "../test-synthesizer";

const CREATED = new Date("2026-12-28T10:00:00.000Z");
const EXPIRES = new Date("2027-01-04T10:00:00.000Z");
const LAST_MOMENT = new Date("2027-01-04T09:59:59.999Z");

type Interview = { id: string; token: string; questions: string[] };

let folder: string;
let db: Database;
let now: Date;
let app: ReturnType<typeof createApp>;
let interview: Interview;
let secrets: string[];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "public-"));
  db = openDatabase(":memory:");
  now = CREATED;
  secrets = ["Zbigniew", "Brzeczyszczykiewicz"];
  app = createApp({
    db,
    synthesizer: throwingSynthesizer,
    publicBaseUrl: "https://intake.example",
    audioDir: folder,
    now: () => now,
  });
  interview = addInterview(3);
});

afterEach(() => {
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

/** A `ready` interview whose audio of question N holds the text "audio N". */
function addInterview(count: number): Interview {
  const patient = createPatient(db, { firstName: "Zbigniew", lastName: "Brzeczyszczykiewicz", birthDate: null }, CREATED);
  const questions = Array.from({ length: count }, (_, index) => ({ text: `Q${index + 1}`, alwaysAsk: false }));
  const id = createInterview(db, patient.id, { profileName: "Kardiolog", questions }, CREATED);
  db.run("UPDATE interviews SET status = 'ready' WHERE id = ?", [id]);
  const ids = db
    .query<{ id: string }, [string]>("SELECT id FROM interview_questions WHERE interview_id = ? ORDER BY position")
    .all(id)
    .map((question) => question.id);
  mkdirSync(join(folder, id));
  for (const [index, questionId] of ids.entries()) {
    const path = `${id}/${questionId}.mp3`;
    writeFileSync(join(folder, path), `audio ${index + 1}`);
    db.run("UPDATE interview_questions SET audio_path = ? WHERE id = ?", [path, questionId]);
  }
  const { token } = db.query<{ token: string }, [string]>("SELECT token FROM interviews WHERE id = ?").get(id)!;
  secrets.push(id);
  return { id, token, questions: ids };
}

/** Every response body is checked for patient data and interview ids. */
async function request(path: string, init?: RequestInit) {
  const response = await app.request(`/api/public/interviews/${path}`, init);
  const body = await response.clone().text();
  for (const secret of secrets) expect(body).not.toContain(secret);
  return response;
}

const post = (path: string, body: unknown) => request(path, { method: "POST", body: JSON.stringify(body) });

const view = (token = interview.token) => request(token);
const start = (consentVersion = CONSENT_VERSION, token = interview.token) =>
  post(`${token}/start`, { consentVersion });
const audio = (number: number, token = interview.token) =>
  request(`${token}/questions/${interview.questions[number - 1]}/audio`);
const answer = (number: number, text = `answer ${number}`, token = interview.token) =>
  post(`${token}/questions/${interview.questions[number - 1]}/answer`, { method: "text", text });

async function expectState(response: Response, state: PublicInterview) {
  expect(response.status).toBe(200);
  expect(await response.json()).toStrictEqual(state);
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toStrictEqual({ error: { code } });
}

function asking(number: number): PublicInterview {
  const question = { id: interview.questions[number - 1]!, number, text: `Q${number}`, failedAttempts: 0 };
  return { status: "in_progress", questionCount: 3, question };
}

function stored() {
  return db
    .query<Record<string, string | null>, [string]>(
      "SELECT status, consent_at, consent_version, started_at, completed_at FROM interviews WHERE id = ?",
    )
    .get(interview.id)!;
}

function answers() {
  return db
    .query<{ question: string; text: string; method: string }, []>(
      `SELECT q.id AS question, a.text, a.method FROM answers a
       JOIN interview_questions q ON q.id = a.question_id ORDER BY q.position`,
    )
    .all();
}

function setStatus(status: InterviewStatus) {
  db.run("UPDATE interviews SET status = ? WHERE id = ?", [status, interview.id]);
}

test("shows only the number of questions before the start", async () => {
  const response = await view();

  expect(response.headers.get("Cache-Control")).toBe("no-store");
  await expectState(response, { status: "ready", questionCount: 3 });
});

test("starts once, storing the consent, and gives the first question", async () => {
  now = new Date("2026-12-28T11:00:00.000Z");
  await expectState(await start(), asking(1));
  const first = stored();
  expect(first).toEqual({
    status: "in_progress",
    consent_at: "2026-12-28T11:00:00.000Z",
    consent_version: "2026-12-draft-1",
    started_at: "2026-12-28T11:00:00.000Z",
    completed_at: null,
  });

  now = new Date("2026-12-28T12:00:00.000Z");
  await expectState(await start(), asking(1));
  await expectState(await start("other"), asking(1));
  expect(stored()).toEqual(first);
  await expectState(await view(), asking(1));
});

test("refuses an outdated consent and stays ready", async () => {
  await expectError(await start("2025-01-old"), 409, "consent_outdated");

  expect(stored()).toMatchObject({ status: "ready", consent_at: null, consent_version: null, started_at: null });
});

test("reports the failed attempts of the current question", async () => {
  await start();
  db.run("UPDATE interview_questions SET failed_attempts = 2 WHERE id = ?", [interview.questions[0]!]);

  expect(await (await view()).json()).toMatchObject({ question: { failedAttempts: 2 } });
});

test("saves the typed answers in turn and completes the interview", async () => {
  await start();
  db.run("UPDATE interview_questions SET pending_transcript = 'heard' WHERE id = ?", [interview.questions[0]!]);

  await expectState(await answer(1, "  one \n"), asking(2));
  await expectState(await answer(2, "two"), asking(3));
  expect(stored()).toMatchObject({ status: "in_progress", completed_at: null });
  now = new Date("2026-12-29T08:00:00.000Z");
  await expectState(await answer(3, "three"), { status: "completed" });

  expect(stored()).toMatchObject({ status: "completed", completed_at: "2026-12-29T08:00:00.000Z" });
  expect(answers()).toEqual([
    { question: interview.questions[0]!, text: "one", method: "text" },
    { question: interview.questions[1]!, text: "two", method: "text" },
    { question: interview.questions[2]!, text: "three", method: "text" },
  ]);
  expect(db.query("SELECT DISTINCT state, pending_transcript FROM interview_questions").all()).toEqual([
    { state: "answered", pending_transcript: null },
  ]);
  await expectState(await view(), { status: "completed" });
});

test("keeps the first of two answers to a question, also after completion", async () => {
  await start();
  await answer(1, "first");

  await expectState(await answer(1, "second"), asking(2));
  expect(answers()).toEqual([{ question: interview.questions[0]!, text: "first", method: "text" }]);

  await answer(2);
  await answer(3);
  await expectState(await answer(1, "third"), { status: "completed" });
  expect(answers()).toHaveLength(3);
  expect(answers()[0]!.text).toBe("first");
});

test.each(["cancelled", "expired"] as const)("returns the state for an answered question of a %s interview", async (status) => {
  await start();
  await answer(1, "first");
  setStatus(status);

  await expectState(await answer(1, "second"), { status });
  expect(answers()).toHaveLength(1);
});

test("refuses an answer to a question that is not current", async () => {
  await start();

  await expectError(await answer(3), 409, "question_not_current");

  expect(answers()).toEqual([]);
});

test("refuses an answer before the start", async () => {
  await expectError(await answer(1), 409, "interview_not_started");

  expect(answers()).toEqual([]);
});

test.each([
  ["5000 characters", "a".repeat(5000)],
  ["5000 characters between blanks", `  ${"a".repeat(5000)}  `],
])("accepts %s", async (_, text) => {
  await start();

  await expectState(await answer(1, text), asking(2));

  expect(answers()[0]!.text).toBe("a".repeat(5000));
});

test.each([
  ["text of 5001 characters", { method: "text", text: "a".repeat(5001) }],
  ["a blank text", { method: "text", text: " \n " }],
  ["a blank voice answer", { method: "voice", text: "  " }],
  ["no text", { method: "text" }],
  ["an unknown method", { method: "sms", text: "a" }],
])("rejects %s", async (_, body) => {
  await start();
  db.run("UPDATE interview_questions SET pending_transcript = '  '");

  await expectError(await post(`${interview.token}/questions/${interview.questions[0]}/answer`, body), 400, "invalid_request");

  expect(answers()).toEqual([]);
});

test("rejects a start without a consent version", async () => {
  await expectError(await post(`${interview.token}/start`, {}), 400, "invalid_request");

  expect(stored()).toMatchObject({ status: "ready" });
});

test.each(["expired", "cancelled"] as const)("closes an interview that is %s", async (status) => {
  await start();
  now = LAST_MOMENT;
  await expectState(await answer(1), asking(2));

  if (status === "expired") now = EXPIRES;
  else await app.request(`/api/interviews/${interview.id}/cancel`, { method: "POST" });

  await expectError(await answer(2), 409, "interview_closed");
  await expectError(await start(), 409, "interview_closed");
  await expectError(await audio(2), 409, "interview_closed");
  await expectState(await view(), { status });
  expect(answers()).toHaveLength(1);
});

test.each([
  ["reading", () => view()],
  ["starting", () => start()],
  ["fetching audio", () => audio(1)],
  ["answering", () => answer(1)],
])("expires before %s", async (_, call) => {
  now = EXPIRES;

  await call();

  expect(stored()).toMatchObject({ status: "expired" });
});

test("gives the audio of the current question only", async () => {
  await expectError(await audio(1), 409, "interview_not_started");
  await start();

  const response = await audio(1);
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe("audio/mpeg");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(new TextEncoder().encode("audio 1"));
  await expectError(await audio(2), 409, "question_not_current");

  await answer(1);
  expect(await (await audio(2)).text()).toBe("audio 2");
  await expectError(await audio(1), 409, "question_not_current");
});

test("answers 500 for a missing audio file without logging its path", async () => {
  await start();
  rmSync(join(folder, interview.id), { recursive: true });
  const consoleError = spyOn(console, "error").mockImplementation(() => {});

  try {
    await expectError(await audio(1), 500, "internal_error");
    const logged = Bun.inspect(consoleError.mock.calls);
    expect(consoleError).toHaveBeenCalledTimes(1);
    for (const secret of [folder, interview.id, interview.questions[0]!, interview.token]) {
      expect(logged).not.toContain(secret);
    }
  } finally {
    consoleError.mockRestore();
  }
});

test("answers 404 for an unknown token", async () => {
  await expectError(await view("missing"), 404, "not_found");
  await expectError(await start(CONSENT_VERSION, "missing"), 404, "not_found");
  await expectError(await audio(1, "missing"), 404, "not_found");
  await expectError(await answer(1, "a", "missing"), 404, "not_found");
});

test("answers 404 for a question of another interview", async () => {
  const other = addInterview(1);
  await start();
  await start(CONSENT_VERSION, other.token);
  const foreign = `${interview.token}/questions/${other.questions[0]}`;

  await expectError(await request(`${foreign}/audio`), 404, "not_found");
  await expectError(await post(`${foreign}/answer`, { method: "text", text: "a" }), 404, "not_found");
  expect(answers()).toEqual([]);
});

test.each(["preparing", "preparation_failed"] as const)("answers 404 for a %s interview", async (status) => {
  setStatus(status);

  await expectError(await view(), 404, "not_found");
  await expectError(await start(), 404, "not_found");
  await expectError(await audio(1), 404, "not_found");
  await expectError(await answer(1), 404, "not_found");
});

test("refuses a change from another website", async () => {
  const response = await request(`${interview.token}/start`, {
    method: "POST",
    headers: { "Sec-Fetch-Site": "cross-site" },
    body: JSON.stringify({ consentVersion: CONSENT_VERSION }),
  });

  await expectError(response, 403, "cross_site_request");
});
