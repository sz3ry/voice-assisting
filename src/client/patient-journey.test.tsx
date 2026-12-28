// @vitest-environment happy-dom
/** The real client against the real server: only the network, the providers and the media are fake. */
import { cleanup, screen, waitFor } from "@testing-library/react";
import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InterviewAnswers, InterviewSummary, Patient, PublicInterview } from "../shared/contract";
import { createApp } from "../server/app";
import { openDatabase } from "../server/db/database";
import { until } from "../server/test-synthesizer";
import { fakeClock, fakeMediaRecorder, fakeMicrophone, renderApp } from "./test-app";
import { button, field, heading, UNSURE } from "./test-interview";

let folder: string;
let db: Database;
let app: ReturnType<typeof createApp>;
/** What the transcriber was given, and what it hears next. */
let recordings: string[];
let hear: () => Promise<string>;
/** Paths whose next reply gets lost after the server has done its work. */
let lost: string[];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "journey-"));
  db = openDatabase(":memory:");
  recordings = [];
  hear = async () => ` Usłyszano: nagranie ${recordings.length}.\nKoniec. `;
  lost = [];
  app = createApp({
    db,
    synthesizer: { synthesize: async (text) => new TextEncoder().encode(text) },
    transcriber: {
      async transcribe(recording) {
        recordings.push(await recording.text());
        return hear();
      },
    },
    publicBaseUrl: "http://localhost:3000",
    audioDir: folder,
  });
});

afterEach(() => {
  cleanup();
  mock.restore();
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await app.request(path, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) });
  expect(response.ok).toBe(true);
  return response.json() as Promise<T>;
}

/** Hands the requests of the page to the server. */
function connect() {
  spyOn(globalThis, "fetch").mockImplementation((async (path: string, init: RequestInit = {}) => {
    const { method, headers, body } = init;
    const sent = body instanceof Blob ? await body.arrayBuffer() : body;
    const response = await app.fetch(new Request(`http://localhost:3000${path}`, { method, headers, body: sent }));
    const index = lost.findIndex((end) => path.endsWith(end));
    if (index === -1) return response;
    lost.splice(index, 1);
    throw new TypeError("connection lost");
  }) as typeof fetch);
}

/** The operator prepares an interview, the patient opens its link and starts. */
async function startInterview(microphone: "granted" | "refused" = "granted") {
  const questions = ["Co dolega?", "Jakie leki?", "Czy są alergie?"].map((text) => ({ text, alwaysAsk: false }));
  const patient = await call<Patient>("/api/patients", { firstName: "Anna", lastName: "Nowak", birthDate: null });
  const { id } = await call<InterviewSummary>(`/api/patients/${patient.id}/interviews`, {
    profileName: "Internista",
    questions,
  });
  const link = () =>
    db.query<{ token: string }, [string]>("SELECT token FROM interviews WHERE id = ? AND status = 'ready'").get(id);
  await until(() => link() !== null);
  const { token } = link()!;

  fakeMicrophone(microphone);
  fakeMediaRecorder();
  const clock = fakeClock();
  spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => {});
  spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  connect();
  const user = renderApp(`/i/${token}`);

  const tap = async (name: string) => {
    const element = await screen.findByRole<HTMLButtonElement>("button", { name });
    await waitFor(() => expect(element.disabled).toBe(false));
    clock.advance(0.5);
    await user.click(element);
  };
  const record = async (name = "Nagraj odpowiedź") => {
    await tap(name);
    await screen.findByRole("button", { name: "Zakończ nagranie" });
    clock.advance(5);
    await tap("Zakończ nagranie");
  };
  /** Records an answer and gives the text that the patient is shown. */
  const speak = async (name?: string) => {
    await record(name);
    return (await screen.findByText("Tak zapisaliśmy odpowiedź:")).nextElementSibling!.textContent!;
  };
  await user.click(await screen.findByRole("checkbox"));
  await tap("Rozpocznij");
  await heading("Co dolega?");

  return {
    id,
    user,
    tap,
    record,
    speak,
    /** What the operator sees. */
    answers: async () =>
      (await call<InterviewAnswers>(`/api/interviews/${id}/answers`)).questions.map(({ answer }) => answer),
    state: () => call<PublicInterview>(`/api/public/interviews/${token}`),
  };
}

const shownAnswer = () => screen.getByText("Twoja odpowiedź").nextElementSibling!.textContent!;

test("gives the operator exactly the answers that the patient accepted", async () => {
  const { answers, record, speak, state, tap, user } = await startInterview();
  const first = await speak();
  expect(first).toBe(" Usłyszano: nagranie 1.\nKoniec. ");
  expect(await answers()).toEqual([null, null, null]);
  await tap("Dalej");

  await heading("Jakie leki?");
  await speak();
  await speak("Nagraj ponownie");
  expect(screen.queryByRole("button", { name: "Wpisz odpowiedź" })).toBeNull();
  const corrected = await speak("Nagraj ponownie");
  // The page and the server count the attempts alike.
  expect(await state()).toMatchObject({ question: { number: 2, failedAttempts: 2 } });
  expect(button("Wpisz odpowiedź")).toBeDefined();
  await tap("Dalej");

  await heading("Czy są alergie?");
  hear = async () => "";
  for (const name of ["Nagraj odpowiedź", "Nagraj ponownie"]) {
    await record(name);
    await screen.findByText("Nie usłyszeliśmy odpowiedzi.");
  }
  await tap("Wpisz odpowiedź");
  await user.type(field(), "Tak, na orzechy ");
  await tap("Dalej");

  await heading("Dziękujemy. Odpowiedzi zostały przekazane.");
  expect(recordings).toEqual(["sound 1", "sound 2", "sound 3", "sound 4", "sound 5", "sound 6"]);
  expect(corrected).toBe(" Usłyszano: nagranie 4.\nKoniec. ");
  expect(await answers()).toEqual([
    { text: first, method: "voice" },
    { text: corrected, method: "voice" },
    { text: "Tak, na orzechy", method: "text" },
  ]);
});

test("keeps a spoken answer as shown when the reply to it is lost", async () => {
  const { answers, speak, tap } = await startInterview();
  const text = await speak();
  lost.push("/answer", "/answer");
  await tap("Dalej");

  await screen.findByText(UNSURE);
  expect(await answers()).toEqual([{ text, method: "voice" }, null, null]);
  expect(shownAnswer()).toBe(text);
  for (const name of ["Nagraj ponownie", "Nagraj odpowiedź", "Wpisz odpowiedź", "Dalej"]) {
    expect(screen.queryByRole("button", { name })).toBeNull();
  }

  await tap("Wyślij ponownie");
  await waitFor(() => expect(lost).toEqual([]));
  await tap("Wyślij ponownie");
  await heading("Jakie leki?");
  expect(await answers()).toEqual([{ text, method: "voice" }, null, null]);
});

test("keeps a typed answer as shown when the reply to it is lost", async () => {
  const { answers, tap, user } = await startInterview("refused");
  await user.type(field(), "Nie biorę leków");
  lost.push("/answer");
  await tap("Dalej");

  await screen.findByText(UNSURE);
  expect(shownAnswer()).toBe("Nie biorę leków");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Spróbuj użyć mikrofonu" })).toBeNull();

  await tap("Wyślij ponownie");
  await heading("Jakie leki?");
  expect(await answers()).toEqual([{ text: "Nie biorę leków", method: "text" }, null, null]);
});

test("closes the interview that is cancelled while a transcription runs", async () => {
  const { answers, id, record } = await startInterview();
  const heard = Promise.withResolvers<string>();
  hear = () => heard.promise;
  await record();
  await until(() => recordings.length === 1);
  await call(`/api/interviews/${id}/cancel`, {});
  heard.resolve("za późno");

  await heading("Ten wywiad został anulowany. Skontaktuj się z placówką.");
  expect(screen.queryByText("za późno")).toBeNull();
  expect(await answers()).toEqual([null, null, null]);
});
