import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import type { Patient } from "../../shared/contract";
import { createApp } from "../app";
import { openDatabase } from "../db/database";
import { throwingSynthesizer as synthesizer } from "../test-synthesizer";
import { throwingTranscriber as transcriber } from "../test-transcriber";

let db: Database;
let now: Date;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = openDatabase(":memory:");
  now = new Date("2026-03-15T12:00:00.000Z");
  app = createApp({ db, synthesizer, transcriber, publicBaseUrl: "http://localhost:3000", audioDir: "unused-audio", now: () => now });
});

afterEach(() => {
  db.close();
});

const valid = { firstName: "Jan", lastName: "Kowalski", birthDate: null };

function create(body: unknown) {
  return app.request("/api/patients", { method: "POST", body: JSON.stringify(body) });
}

async function list() {
  const response = await app.request("/api/patients");
  expect(response.status).toBe(200);
  return ((await response.json()) as { patients: Patient[] }).patients;
}

test("creates, lists and deletes a patient", async () => {
  expect(await list()).toEqual([]);

  const response = await create({ ...valid, birthDate: "1980-05-17", external_id: "x", externalId: "x" });
  expect(response.status).toBe(201);
  const patient = (await response.json()) as Patient;
  expect(patient).toStrictEqual({
    id: expect.any(String),
    firstName: "Jan",
    lastName: "Kowalski",
    birthDate: "1980-05-17",
    interviews: [],
  });
  expect(await list()).toStrictEqual([patient]);
  expect(db.query("SELECT external_id FROM patients").get()).toEqual({ external_id: null });

  const deleted = await app.request(`/api/patients/${patient.id}`, { method: "DELETE" });
  expect(deleted.status).toBe(204);
  expect(await deleted.text()).toBe("");
  expect(await list()).toEqual([]);

  const again = await app.request(`/api/patients/${patient.id}`, { method: "DELETE" });
  expect(again.status).toBe(404);
  expect(await again.json()).toEqual({ error: { code: "not_found" } });
});

test("trims the names and the date before storing them", async () => {
  const response = await create({ firstName: "  Jan ", lastName: "\tKowalski\n", birthDate: " 1980-05-17 " });
  expect(await response.json()).toMatchObject({ firstName: "Jan", lastName: "Kowalski", birthDate: "1980-05-17" });
});

test.each(["firstName", "lastName"])("accepts a %s of 80 characters after trimming", async (field) => {
  const response = await create({ ...valid, [field]: `  ${"a".repeat(80)}  ` });
  expect(response.status).toBe(201);
});

test.each(["firstName", "lastName"].flatMap((field) => [
  [field, "a".repeat(81)],
  [field, "   "],
  [field, ""],
  [field, undefined],
]))("rejects the %s %j", async (field, value) => {
  const response = await create({ ...valid, [field!]: value });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: { code: "invalid_request" } });
  expect(await list()).toEqual([]);
});

test.each(["2024-02-29", "1900-01-01", "2026-03-15", null])("accepts the birth date %j", async (birthDate) => {
  expect((await create({ ...valid, birthDate })).status).toBe(201);
});

test.each(["2023-02-29", "1899-12-31", "2026-03-16", "2026-3-1", "01.01.1980", "1980-05-17T00:00:00Z", "", undefined])(
  "rejects the birth date %j",
  async (birthDate) => {
    const response = await create({ ...valid, birthDate });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: "invalid_request" } });
  },
);

test.each([
  ["2026-07-01", 201],
  ["2026-07-02", 400],
])("counts today in Warsaw: %s gives %i", async (birthDate, status) => {
  now = new Date("2026-06-30T22:30:00Z");
  expect((await create({ ...valid, birthDate })).status).toBe(status);
});
