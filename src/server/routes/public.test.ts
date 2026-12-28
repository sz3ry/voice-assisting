import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONSENT_VERSION, type InterviewStatus, type PublicInterview } from "../../shared/contract";
import { createApp } from "../app";
import { openDatabase } from "../db/database";
import { ProviderError } from "../providers/types";
import { createInterview } from "../stores/interviews";
import { createPatient } from "../stores/patients";
import { throwingSynthesizer, until } from "../test-synthesizer";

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
/** Every recording the transcriber was given, and what it does with the next one. */
let recordings: Blob[];
let hear: () => Promise<string>;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "public-"));
  db = openDatabase(":memory:");
  now = CREATED;
  secrets = ["Zbigniew", "Brzeczyszczykiewicz", "Kardiolog"];
  recordings = [];
  hear = async () => "heard";
  app = createApp({
    db,
    synthesizer: throwingSynthesizer,
    transcriber: {
      transcribe(recording) {
        recordings.push(recording);
        return hear();
      },
    },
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
const record = (number = 1, init: RequestInit = {}, token = interview.token) =>
  request(`${token}/questions/${interview.questions[number - 1]}/transcriptions`, {
    method: "POST",
    headers: { "Content-Type": "audio/webm;codecs=opus" },
    body: "recording",
    ...init,
  });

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
  ["transcribing", () => record()],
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
  await expectError(await record(1, {}, "missing"), 404, "not_found");
});

test("answers 404 for a question of another interview", async () => {
  const other = addInterview(1);
  await start();
  await start(CONSENT_VERSION, other.token);
  const foreign = `${interview.token}/questions/${other.questions[0]}`;

  await expectError(await request(`${foreign}/audio`), 404, "not_found");
  await expectError(await post(`${foreign}/answer`, { method: "text", text: "a" }), 404, "not_found");
  const headers = { "Content-Type": "audio/mp4" };
  await expectError(await request(`${foreign}/transcriptions`, { method: "POST", headers, body: "a" }), 404, "not_found");
  expect(recordings).toEqual([]);
  expect(answers()).toEqual([]);
});

test.each(["preparing", "preparation_failed"] as const)("answers 404 for a %s interview", async (status) => {
  setStatus(status);

  await expectError(await view(), 404, "not_found");
  await expectError(await start(), 404, "not_found");
  await expectError(await audio(1), 404, "not_found");
  await expectError(await answer(1), 404, "not_found");
  await expectError(await record(), 404, "not_found");
  expect(recordings).toEqual([]);
});

test("refuses a change from another website", async () => {
  const response = await request(`${interview.token}/start`, {
    method: "POST",
    headers: { "Sec-Fetch-Site": "cross-site" },
    body: JSON.stringify({ consentVersion: CONSENT_VERSION }),
  });

  await expectError(response, 403, "cross_site_request");
});

const MAX_RECORDING = 10_485_760;

const speak = (number: number, text: string) =>
  post(`${interview.token}/questions/${interview.questions[number - 1]}/answer`, { method: "voice", text });

function transcription(number = 1) {
  return db
    .query<{ transcript: string | null; failedAttempts: number }, [string]>(
      `SELECT pending_transcript AS transcript, failed_attempts AS failedAttempts
       FROM interview_questions WHERE id = ?`,
    )
    .get(interview.questions[number - 1]!);
}

async function expectHeard(response: Response, text: string) {
  expect(response.status).toBe(200);
  expect(await response.json()).toStrictEqual({ text });
}

/** The transcriber waits until the test settles the returned promise. */
function holdTranscription() {
  const held = Promise.withResolvers<string>();
  hear = () => held.promise;
  return held;
}

/** A body of unknown length. `beforeRead` runs once the server asks for it. */
function streamed(bytes: Uint8Array<ArrayBuffer>, beforeRead: () => unknown = () => {}) {
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        await beforeRead();
        controller.enqueue(bytes);
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
}

const cancel = () => app.request(`/api/interviews/${interview.id}/cancel`, { method: "POST" });

async function silenced(run: (logged: () => string) => Promise<void>) {
  const consoleError = spyOn(console, "error").mockImplementation(() => {});
  try {
    await run(() => Bun.inspect(consoleError.mock.calls));
  } finally {
    consoleError.mockRestore();
  }
}

test("transcribes a recording and accepts exactly that text as the spoken answer", async () => {
  await start();

  const response = await record();
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  await expectHeard(response, "heard");

  expect(recordings).toHaveLength(1);
  expect(await recordings[0]!.text()).toBe("recording");
  expect(transcription()).toEqual({ transcript: "heard", failedAttempts: 0 });
  expect(answers()).toEqual([]);
  await expectState(await view(), asking(1));

  await expectError(await speak(1, "something else"), 409, "transcript_changed");
  expect(answers()).toEqual([]);
  await expectState(await speak(1, "heard"), asking(2));
  expect(answers()).toEqual([{ question: interview.questions[0]!, text: "heard", method: "voice" }]);
  expect(transcription()).toEqual({ transcript: null, failedAttempts: 0 });
});

test("refuses a spoken answer without a transcript", async () => {
  await start();

  await expectError(await speak(1, "heard"), 409, "transcript_changed");

  expect(answers()).toEqual([]);
});

test("counts a rejected transcript and a silent recording as failed attempts", async () => {
  await start();
  const seen: ReturnType<typeof transcription>[] = [];
  const next = (text: string) => {
    hear = async () => {
      seen.push(transcription());
      return text;
    };
    return record();
  };

  await expectHeard(await next("first"), "first");
  expect(transcription()).toEqual({ transcript: "first", failedAttempts: 0 });
  await expectHeard(await next("second"), "second");
  expect(transcription()).toEqual({ transcript: "second", failedAttempts: 1 });
  await expectHeard(await next(""), "");
  expect(transcription()).toEqual({ transcript: null, failedAttempts: 3 });

  // The rejected transcript is gone before the provider is called.
  expect(seen).toEqual([
    { transcript: null, failedAttempts: 0 },
    { transcript: null, failedAttempts: 1 },
    { transcript: null, failedAttempts: 2 },
  ]);
});

test.each([
  ["a provider error", () => new ProviderError("elevenlabs", "unavailable", 503)],
  ["any other error", () => new Error(`SPOKEN WORDS ${interview.token}`)],
])("answers 502 after %s and logs no token or text", async (_, failure) => {
  await start();
  hear = () => Promise.reject(failure());

  await silenced(async (logged) => {
    await expectError(await record(), 502, "transcription_failed");

    expect(logged()).toContain(interview.id);
    expect(logged()).toContain(failure().name);
    expect(logged()).not.toContain(interview.token);
    expect(logged()).not.toContain("SPOKEN WORDS");
  });
  expect(transcription()).toEqual({ transcript: null, failedAttempts: 1 });

  hear = async () => "heard";
  await expectHeard(await record(), "heard");
  expect(transcription()).toEqual({ transcript: "heard", failedAttempts: 1 });
});

test("runs one transcription per interview at a time", async () => {
  await start();
  const first = interview;
  const held = holdTranscription();
  const running = record();
  await until(() => recordings.length === 1);

  await expectError(await record(), 409, "transcription_in_progress");
  expect(recordings).toHaveLength(1);
  expect(transcription()).toEqual({ transcript: null, failedAttempts: 0 });

  interview = addInterview(1);
  await start();
  hear = async () => "other";
  await expectHeard(await record(), "other");

  interview = first;
  held.resolve("heard");
  await expectHeard(await running, "heard");
  await expectHeard(await record(), "other");
});

const changes: [string, () => unknown, number, string][] = [
  ["is cancelled", cancel, 409, "interview_closed"],
  ["expires", () => (now = EXPIRES), 409, "interview_closed"],
  ["is deleted", deletePatient, 404, "not_found"],
  ["gets a typed answer", () => answer(1, "typed"), 409, "question_not_current"],
];

async function deletePatient() {
  const { id } = db
    .query<{ id: string }, [string]>("SELECT patient_id AS id FROM interviews WHERE id = ?")
    .get(interview.id)!;
  expect((await app.request(`/api/patients/${id}`, { method: "DELETE" })).ok).toBe(true);
}

test.each(
  changes.flatMap(([name, change, status, code]) =>
    (["succeeds", "fails"] as const).map((end) => [name, end, change, status, code] as const),
  ),
)("stores nothing when the interview %s before the transcription %s", async (_, end, change, status, code) => {
  await start();
  const held = holdTranscription();
  const running = record();
  await until(() => recordings.length === 1);
  await change();

  await silenced(async () => {
    if (end === "succeeds") held.resolve("too late");
    else held.reject(new ProviderError("elevenlabs", "timeout"));
    await expectError(await running, status, code);
  });

  expect(transcription()).toEqual(code === "not_found" ? null : { transcript: null, failedAttempts: 0 });
  expect(answers()).toEqual(
    code === "question_not_current" ? [{ question: interview.questions[0]!, text: "typed", method: "text" }] : [],
  );
});

test.each(changes)("sends nothing when the interview %s during the upload", async (_, change, status, code) => {
  await start();

  await expectError(await record(1, { body: streamed(new Uint8Array(1), change) }), status, code);

  expect(recordings).toEqual([]);
  expect(transcription()).toEqual(code === "not_found" ? null : { transcript: null, failedAttempts: 0 });
});

test("refuses the slower of two uploads and lets the faster one finish", async () => {
  await start();
  const held = holdTranscription();
  let running: Promise<Response> | undefined;
  const beforeRead = async () => {
    running = record();
    await until(() => recordings.length === 1);
  };

  await expectError(await record(1, { body: streamed(new Uint8Array(1), beforeRead) }), 409, "transcription_in_progress");
  await expectError(await record(), 409, "transcription_in_progress");
  expect(recordings).toHaveLength(1);

  held.resolve("heard");
  await expectHeard(await running!, "heard");
});

test("transcribes only the current question of a started interview", async () => {
  await expectError(await record(), 409, "interview_not_started");
  await start();
  await expectError(await record(2), 409, "question_not_current");
  await cancel();
  let read = false;
  const body = streamed(new Uint8Array(1), () => (read = true));
  await expectError(await record(1, { body }), 409, "interview_closed");

  expect(read).toBe(false);
  expect(recordings).toEqual([]);
});

test.each(["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "Audio/MP4; codecs=mp4a.40.2"])(
  "passes a recording of type %s on",
  async (type) => {
    await start();

    await expectHeard(await record(1, { headers: { "Content-Type": type } }), "heard");

    expect(recordings[0]!.type).toBe(type.toLowerCase());
  },
);

test.each<[string, RequestInit, number, string]>([
  ["text", { headers: { "Content-Type": "text/plain" } }, 415, "unsupported_audio"],
  ["a type that only starts like audio", { headers: { "Content-Type": "audio/webmx" } }, 415, "unsupported_audio"],
  ["no type", { headers: {}, body: new Uint8Array(1) }, 415, "unsupported_audio"],
  ["an empty body", { body: "" }, 400, "invalid_request"],
  ["no body", { body: undefined }, 400, "invalid_request"],
  ["one byte too much", { body: new Uint8Array(MAX_RECORDING + 1) }, 413, "payload_too_large"],
])("refuses %s without costing an attempt or the waiting transcript", async (_, init, status, code) => {
  await start();
  await record();

  await expectError(await record(1, init), status, code);

  expect(recordings).toHaveLength(1);
  expect(transcription()).toEqual({ transcript: "heard", failedAttempts: 0 });
});

test.each([
  ["a known length", (bytes: number) => ({ "Content-Length": String(bytes) }), (body: Uint8Array<ArrayBuffer>) => body],
  ["chunked encoding", () => ({ "Transfer-Encoding": "chunked" }), (body: Uint8Array<ArrayBuffer>) => streamed(body)],
])("limits a recording to 10 MiB with %s", async (_, headers, body) => {
  await start();
  const send = (bytes: number) =>
    record(1, { headers: { "Content-Type": "audio/mp4", ...headers(bytes) }, body: body(new Uint8Array(bytes)) });

  await expectError(await send(MAX_RECORDING + 1), 413, "payload_too_large");
  expect(recordings).toEqual([]);
  await expectHeard(await send(MAX_RECORDING), "heard");
  expect(recordings[0]!.size).toBe(MAX_RECORDING);
});

test.each(["answer", "transcriptions/more", "transcriptions/"])("keeps the small limit for %s", async (path) => {
  await start();
  const url = `${interview.token}/questions/${interview.questions[0]}/${path}`;

  const response = await request(url, { method: "POST", body: new Uint8Array(262_145) });

  await expectError(response, 413, "payload_too_large");
});
