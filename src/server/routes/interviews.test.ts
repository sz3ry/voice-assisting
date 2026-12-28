import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InterviewStatus, InterviewSummary, Patient } from "../../shared/contract";
import { createApp } from "../app";
import { openDatabase } from "../db/database";
import { fakeSynthesizer, until } from "../test-synthesizer";
import { throwingTranscriber } from "../test-transcriber";

let folder: string;
let db: Database;
let now: Date;
let fake: ReturnType<typeof fakeSynthesizer>;
let app: ReturnType<typeof createApp>;
let patientId: string;

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "interviews-"));
  db = openDatabase(":memory:");
  now = new Date("2026-12-28T10:00:00.000Z");
  fake = fakeSynthesizer();
  app = createApp({
    db,
    synthesizer: fake.synthesizer,
    transcriber: throwingTranscriber,
    publicBaseUrl: "https://intake.example",
    audioDir: folder,
    now: () => now,
  });
  patientId = await addPatient();
});

afterEach(() => {
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

function post(path: string, body?: unknown) {
  return app.request(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
}

async function addPatient() {
  const response = await post("/api/patients", { firstName: "Jan", lastName: "Kowalski", birthDate: null });
  return ((await response.json()) as Patient).id;
}

const valid = { profileName: "Kardiolog", questions: [{ text: "A", alwaysAsk: false }] };

const create = (body: unknown = valid, patient = patientId) => post(`/api/patients/${patient}/interviews`, body);

async function add() {
  const response = await create();
  expect(response.status).toBe(201);
  return (await response.json()) as InterviewSummary;
}

async function read(id: string) {
  const response = await app.request(`/api/interviews/${id}`);
  expect(response.status).toBe(200);
  return (await response.json()) as InterviewSummary;
}

async function listed() {
  const response = await app.request("/api/patients");
  return ((await response.json()) as { patients: Patient[] }).patients[0]!.interviews;
}

function setStatus(id: string, status: InterviewStatus) {
  db.run("UPDATE interviews SET status = ? WHERE id = ?", [status, id]);
}

function transcripts() {
  return db.query("SELECT pending_transcript AS text FROM interview_questions").all();
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error: { code } });
}

test("creates a preparing interview without waiting for the audio", async () => {
  const interview = await add();

  expect(interview).toStrictEqual({
    id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    profileName: "Kardiolog",
    status: "preparing",
    createdAt: "2026-12-28T10:00:00.000Z",
    expiresAt: "2027-01-04T10:00:00.000Z",
    link: null,
    questionCount: 1,
    audioCount: 0,
    answerCount: 0,
  });
  expect(fake.calls.map((call) => call.text)).toEqual(["A"]);
  expect(await read(interview.id)).toStrictEqual(interview);
  expect(await listed()).toStrictEqual([interview]);
});

test("shows the token only inside the link", async () => {
  const { id } = await add();
  const { token } = db.query<{ token: string }, []>("SELECT token FROM interviews").get()!;
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(JSON.stringify(await read(id))).not.toContain(token);

  fake.calls[0]!.resolve();
  await until(() => db.query("SELECT 1 FROM interviews WHERE status = 'ready'").get() !== null);

  const ready = await read(id);
  expect(ready).toMatchObject({ status: "ready", audioCount: 1, link: `https://intake.example/i/${token}` });
  expect(JSON.stringify({ ...ready, link: null })).not.toContain(token);
});

test("trims the profile name and keeps a copy of the questions", async () => {
  const profile = { name: "Laryngolog", questions: [{ text: "Stare", alwaysAsk: true }] };
  const created = (await (await post("/api/profiles", profile)).json()) as { id: string };
  const response = await create({ profileName: "  Laryngolog ", questions: profile.questions });
  expect(await response.json()).toMatchObject({ profileName: "Laryngolog" });

  await app.request(`/api/profiles/${created.id}`, {
    method: "PUT",
    body: JSON.stringify({ name: "Inny", questions: [{ text: "Nowe", alwaysAsk: false }] }),
  });
  await app.request(`/api/profiles/${created.id}`, { method: "DELETE" });

  expect(db.query("SELECT position, text, always_ask FROM interview_questions").all()).toEqual([
    { position: 0, text: "Stare", always_ask: 1 },
  ]);
  expect((await listed())[0]).toMatchObject({ profileName: "Laryngolog", questionCount: 1 });
});

test.each([
  ["no questions", { ...valid, questions: [] }],
  ["41 questions", { ...valid, questions: Array.from({ length: 41 }, () => valid.questions[0]) }],
  ["a blank question", { ...valid, questions: [{ text: " ", alwaysAsk: false }] }],
  ["a blank profile name", { ...valid, profileName: " " }],
  ["a profile name of 81 characters", { ...valid, profileName: "a".repeat(81) }],
  ["no profile name", { questions: valid.questions }],
])("rejects %s", async (_, body) => {
  await expectError(await create(body), 400, "invalid_request");
  expect(await listed()).toEqual([]);
});

test("answers 404 for unknown ids", async () => {
  await expectError(await create(valid, "missing"), 404, "not_found");
  await expectError(await app.request("/api/interviews/missing"), 404, "not_found");
  await expectError(await app.request("/api/interviews/missing/answers"), 404, "not_found");
  await expectError(await post("/api/interviews/missing/cancel"), 404, "not_found");
  await expectError(await post("/api/interviews/missing/retry-audio"), 404, "not_found");
  expect(db.query("SELECT COUNT(*) AS count FROM interviews").get()).toEqual({ count: 0 });
});

test.each(["preparing", "ready", "in_progress"] as const)("refuses a second interview next to a %s one", async (status) => {
  setStatus((await add()).id, status);

  await expectError(await create(), 409, "active_interview_exists");

  expect(await listed()).toHaveLength(1);
  expect(db.query("SELECT COUNT(*) AS count FROM interview_questions").get()).toEqual({ count: 1 });
});

test("creates one interview from two simultaneous requests", async () => {
  const responses = await Promise.all([create(), create()]);

  expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
  expect(await listed()).toHaveLength(1);
  expect(fake.calls).toHaveLength(1);
});

test("does not report another database error as an active interview", async () => {
  db.run("CREATE UNIQUE INDEX unique_question_text ON interview_questions (text)");
  const consoleError = spyOn(console, "error").mockImplementation(() => {});

  try {
    const body = { ...valid, questions: [valid.questions[0], valid.questions[0]] };
    await expectError(await create(body), 500, "internal_error");
  } finally {
    consoleError.mockRestore();
  }

  expect(await listed()).toEqual([]);
});

test("expires an interview for every route, exactly at the expiry time", async () => {
  const { id } = await add();
  setStatus(id, "ready");
  db.run("UPDATE interview_questions SET pending_transcript = 'heard'");

  now = new Date("2027-01-04T09:59:59.999Z");
  expect(await read(id)).toMatchObject({ status: "ready", link: expect.any(String) });
  expect((await listed())[0]).toMatchObject({ status: "ready" });

  now = new Date("2027-01-04T10:00:00.000Z");
  expect((await listed())[0]).toMatchObject({ status: "expired", link: null });
  expect(await read(id)).toMatchObject({ status: "expired", link: null });
  expect(transcripts()).toEqual([{ text: null }]);
  await expectError(await post(`/api/interviews/${id}/cancel`), 409, "invalid_interview_status");
  expect((await create()).status).toBe(201);
});

test("returns the answers of an interview", async () => {
  const interview = await add();

  const response = await app.request(`/api/interviews/${interview.id}/answers`);

  expect(response.status).toBe(200);
  expect(await response.json()).toStrictEqual({
    patientName: "Jan Kowalski",
    interview,
    questions: [{ id: expect.any(String), text: "A", answer: null }],
  });
});

test.each([
  ["reading", "GET", ""],
  ["reading the answers", "GET", "/answers"],
  ["cancelling", "POST", "/cancel"],
  ["retrying", "POST", "/retry-audio"],
])("expires before %s", async (_, method, suffix) => {
  const { id } = await add();
  setStatus(id, "preparation_failed");
  now = new Date("2027-01-04T10:00:00.000Z");

  await app.request(`/api/interviews/${id}${suffix}`, { method });

  expect(db.query("SELECT status FROM interviews").get()).toEqual({ status: "expired" });
});

test("expires before creating", async () => {
  await add();
  now = new Date("2027-01-04T10:00:00.000Z");

  expect((await create()).status).toBe(201);
});

test.each(["preparing", "ready", "in_progress", "preparation_failed"] as const)("cancels a %s interview", async (status) => {
  const { id } = await add();
  setStatus(id, status);
  db.run("UPDATE interview_questions SET pending_transcript = 'heard'");

  const response = await post(`/api/interviews/${id}/cancel`);

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ id, status: "cancelled", link: null });
  expect(transcripts()).toEqual([{ text: null }]);
});

test.each(["completed", "expired", "cancelled"] as const)("refuses to cancel a %s interview", async (status) => {
  const { id } = await add();
  setStatus(id, status);
  db.run("UPDATE interview_questions SET pending_transcript = 'heard'");

  await expectError(await post(`/api/interviews/${id}/cancel`), 409, "invalid_interview_status");

  expect(await read(id)).toMatchObject({ status });
  expect(transcripts()).toEqual([{ text: "heard" }]);
});

test.each(["preparing", "ready", "in_progress", "completed", "expired", "cancelled"] as const)(
  "refuses to retry a %s interview",
  async (status) => {
    const { id } = await add();
    setStatus(id, status);

    await expectError(await post(`/api/interviews/${id}/retry-audio`), 409, "invalid_interview_status");

    expect(await read(id)).toMatchObject({ status });
    expect(fake.calls).toHaveLength(1);
  },
);

test("retries a failed preparation without waiting for the audio", async () => {
  const { id } = await add();
  setStatus(id, "preparation_failed");

  const response = await post(`/api/interviews/${id}/retry-audio`);

  expect(response.status).toBe(202);
  expect(await response.json()).toMatchObject({ id, status: "preparing", link: null });
  expect(fake.calls).toHaveLength(2);
  fake.calls[1]!.resolve();
  await until(() => db.query("SELECT 1 FROM interviews WHERE status = 'ready'").get() !== null);
});

test("refuses a retry while another interview is active", async () => {
  const { id } = await add();
  setStatus(id, "preparation_failed");
  await add();

  await expectError(await post(`/api/interviews/${id}/retry-audio`), 409, "active_interview_exists");

  expect(await read(id)).toMatchObject({ status: "preparation_failed" });
  expect(fake.calls).toHaveLength(2);
});

/** Creates an interview with `count` questions for a new patient. */
async function addFor(count: number) {
  const questions = Array.from({ length: count }, (_, index) => ({ text: `Q${index + 1}`, alwaysAsk: false }));
  const response = await create({ ...valid, questions }, await addPatient());
  expect(response.status).toBe(201);
  return ((await response.json()) as InterviewSummary).id;
}

function status(id: string) {
  return db.query<{ status: string }, [string]>("SELECT status FROM interviews WHERE id = ?").get(id)?.status;
}

/** Lets every job run as far as it can without another synthesis result. */
const settle = () => Bun.sleep(20);

test("runs at most two syntheses at a time for the whole server", async () => {
  const ids = [await addFor(3), await addFor(3), await addFor(3)];

  for (let index = 0; index < 9; index++) {
    await until(() => fake.calls.length > index);
    fake.calls[index]!.resolve();
  }
  await until(() => ids.every((id) => status(id) === "ready"));

  expect(fake.maxRunning()).toBe(2);
  expect(fake.calls).toHaveLength(9);
});

test("makes no call for an interview cancelled while it waits for a slot", async () => {
  const first = await addFor(2);
  const waiting = await addFor(2);
  expect((await post(`/api/interviews/${waiting}/cancel`)).status).toBe(200);

  fake.calls[0]!.resolve();
  fake.calls[1]!.resolve();
  await until(() => status(first) === "ready");
  await settle();

  expect(fake.calls).toHaveLength(2);
  expect(status(waiting)).toBe("cancelled");
});

test("makes no further call when one synthesis fails while another waits for a slot", async () => {
  const consoleError = spyOn(console, "error").mockImplementation(() => {});
  try {
    await addFor(1);
    const failing = await addFor(2);
    await settle();
    expect(fake.calls).toHaveLength(2);

    fake.calls[1]!.reject(new Error("failed"));
    await until(() => status(failing) === "preparation_failed");
    await settle();

    expect(fake.calls).toHaveLength(2);
  } finally {
    consoleError.mockRestore();
  }
});

test("frees the slots after failed syntheses", async () => {
  const consoleError = spyOn(console, "error").mockImplementation(() => {});
  try {
    const failing = await addFor(2);
    fake.calls[0]!.reject(new Error("failed"));
    fake.calls[1]!.reject(new Error("failed"));
    await until(() => status(failing) === "preparation_failed");

    await addFor(3);
    await settle();

    expect(fake.calls).toHaveLength(4);
  } finally {
    consoleError.mockRestore();
  }
});

test("stays expired when the audio arrives after the expiry", async () => {
  const { id } = await add();
  now = new Date("2027-01-04T10:00:00.000Z");
  expect(await read(id)).toMatchObject({ status: "expired" });

  fake.calls[0]!.resolve();
  await until(() => db.query("SELECT 1 FROM interview_questions WHERE audio_path IS NOT NULL").get() !== null);
  await settle();

  expect(status(id)).toBe("expired");
});
