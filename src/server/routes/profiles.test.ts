import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import type { Database } from "bun:sqlite";
import type { Profile, QuestionInput } from "../../shared/contract";
import { createApp } from "../app";
import { openDatabase } from "../db/database";
import { throwingSynthesizer as synthesizer } from "../test-synthesizer";
import { throwingTranscriber as transcriber } from "../test-transcriber";

let db: Database;
let now: Date;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = openDatabase(":memory:");
  // The sample profiles would get in the way of the lists below.
  db.run("DELETE FROM profiles");
  now = new Date("2026-03-15T12:00:00.000Z");
  app = createApp({ db, synthesizer, transcriber, publicBaseUrl: "http://localhost:3000", audioDir: "unused-audio", now: () => now });
});

afterEach(() => {
  db.close();
});

const question = (text: string, alwaysAsk = false): QuestionInput => ({ text, alwaysAsk });
const valid = { name: "Kardiolog", questions: [question("A"), question("B", true), question("C")] };

function create(body: unknown) {
  return app.request("/api/profiles", { method: "POST", body: JSON.stringify(body) });
}

function update(id: string, body: unknown) {
  return app.request(`/api/profiles/${id}`, { method: "PUT", body: JSON.stringify(body) });
}

async function add(body: unknown = valid) {
  const response = await create(body);
  expect(response.status).toBe(201);
  return (await response.json()) as Profile;
}

async function list() {
  const response = await app.request("/api/profiles");
  expect(response.status).toBe(200);
  return ((await response.json()) as { profiles: Profile[] }).profiles;
}

function timestamps() {
  return db.query("SELECT created_at, updated_at FROM profiles").get();
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error: { code } });
}

test("creates, lists and deletes a profile", async () => {
  expect(await list()).toEqual([]);

  const profile = await add();

  expect(profile).toStrictEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), ...valid });
  expect(await list()).toStrictEqual([profile]);
  expect(timestamps()).toEqual({ created_at: "2026-03-15T12:00:00.000Z", updated_at: "2026-03-15T12:00:00.000Z" });

  const deleted = await app.request(`/api/profiles/${profile.id}`, { method: "DELETE" });
  expect(deleted.status).toBe(204);
  expect(await deleted.text()).toBe("");
  expect(await list()).toEqual([]);
  expect(db.query("SELECT COUNT(*) AS count FROM profile_questions").get()).toEqual({ count: 0 });
  await expectError(await app.request(`/api/profiles/${profile.id}`, { method: "DELETE" }), 404, "not_found");
});

test("sorts profiles by name in Polish order", async () => {
  for (const name of ["Zakaźnik", "Łagodny", "Lekarz", "Ćwiczenia", "Dentysta"]) await add({ ...valid, name });

  expect((await list()).map((profile) => profile.name)).toEqual([
    "Ćwiczenia",
    "Dentysta",
    "Lekarz",
    "Łagodny",
    "Zakaźnik",
  ]);
});

test("swaps, removes and adds questions in one update", async () => {
  const profile = await add();
  const other = await add({ ...valid, name: "Laryngolog" });
  db.run("UPDATE profiles SET updated_at = created_at");
  now = new Date("2026-03-16T08:00:00.000Z");
  const changed = { name: "Kardiolog", questions: [question("B"), question("A", true), question("D")] };

  const response = await update(profile.id, changed);

  expect(response.status).toBe(200);
  expect(await response.json()).toStrictEqual({ id: profile.id, ...changed });
  expect(await list()).toStrictEqual([{ id: profile.id, ...changed }, other]);
  expect(db.query("SELECT created_at, updated_at FROM profiles WHERE id = ?").get(profile.id)).toEqual({
    created_at: "2026-03-15T12:00:00.000Z",
    updated_at: "2026-03-16T08:00:00.000Z",
  });
});

test("answers 404 to an update of an unknown profile", async () => {
  await expectError(await update("missing", valid), 404, "not_found");
  expect(await list()).toEqual([]);
});

test("trims the name and the question texts", async () => {
  const profile = await add({ name: "  Kardiolog ", questions: [question("\tA\n")] });

  expect(profile).toMatchObject({ name: "Kardiolog", questions: [question("A")] });
});

const questions = (length: number) => Array.from({ length }, (_, index) => question(`Q${index}`));

test.each([
  ["1 question", { ...valid, questions: questions(1) }],
  ["40 questions", { ...valid, questions: questions(40) }],
  ["a question of 500 characters", { ...valid, questions: [question(` ${"a".repeat(500)} `)] }],
  ["a name of 80 characters", { ...valid, name: ` ${"a".repeat(80)} ` }],
])("accepts %s", async (_, body) => {
  const profile = await add(body);
  expect((await update(profile.id, body)).status).toBe(200);
});

test.each([
  ["no questions", { ...valid, questions: [] }],
  ["41 questions", { ...valid, questions: questions(41) }],
  ["a question of 501 characters", { ...valid, questions: [question("a".repeat(501))] }],
  ["a blank question", { ...valid, questions: [question("  ")] }],
  ["a question without alwaysAsk", { ...valid, questions: [{ text: "A" }] }],
  ["a numeric alwaysAsk", { ...valid, questions: [{ text: "A", alwaysAsk: 1 }] }],
  ["a name of 81 characters", { ...valid, name: "a".repeat(81) }],
  ["a blank name", { ...valid, name: " " }],
  ["a missing name", { questions: valid.questions }],
])("rejects %s", async (_, body) => {
  const profile = await add({ ...valid, name: "Saved" });

  await expectError(await create(body), 400, "invalid_request");
  await expectError(await update(profile.id, body), 400, "invalid_request");

  expect(await list()).toStrictEqual([profile]);
});

test("refuses a name in use on create and on rename", async () => {
  const first = await add();
  const second = await add({ ...valid, name: "Laryngolog" });

  await expectError(await create({ ...valid, name: " Kardiolog " }), 409, "profile_name_taken");
  await expectError(await update(second.id, { ...valid, questions: questions(1) }), 409, "profile_name_taken");

  expect(await list()).toStrictEqual([first, second]);
  expect(db.query("SELECT COUNT(*) AS count FROM profile_questions").get()).toEqual({ count: 6 });
});

test("saves a profile under its own name", async () => {
  const profile = await add();

  expect((await update(profile.id, valid)).status).toBe(200);
});

test("keeps the old profile when an update fails halfway", async () => {
  const profile = await add();
  const before = timestamps();
  now = new Date("2026-03-16T08:00:00.000Z");
  db.run(`CREATE TRIGGER fail_insert BEFORE INSERT ON profile_questions WHEN NEW.text = 'fail'
    BEGIN SELECT RAISE(ABORT, 'forced'); END`);
  const consoleError = spyOn(console, "error").mockImplementation(() => {});

  try {
    const body = { name: "Changed", questions: [question("new"), question("fail")] };
    await expectError(await update(profile.id, body), 500, "internal_error");
  } finally {
    consoleError.mockRestore();
  }

  expect(await list()).toStrictEqual([profile]);
  expect(timestamps()).toEqual(before);
});

// Only the name constraint is the caller's fault.
test("does not report another unique constraint as a taken name", async () => {
  db.run("CREATE UNIQUE INDEX unique_question_text ON profile_questions (text)");
  const consoleError = spyOn(console, "error").mockImplementation(() => {});

  try {
    const body = { ...valid, questions: [question("A"), question("A")] };
    await expectError(await create(body), 500, "internal_error");
  } finally {
    consoleError.mockRestore();
  }

  expect(await list()).toEqual([]);
});
