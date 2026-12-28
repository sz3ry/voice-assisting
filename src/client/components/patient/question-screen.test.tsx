// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";
import type { PublicInterview } from "../../../shared/contract";
import { type ApiCall, apiError, holdTimeouts, json } from "../../test-app";
import {
  API,
  at,
  button,
  field,
  heading,
  MICROPHONE_BUSY,
  NO_MICROPHONE,
  openLink,
  openQuestion,
  plays,
  posts,
  reads,
  ready,
  TRANSCRIPT,
  UNSURE,
} from "../../test-interview";

afterEach(() => {
  cleanup();
  mock.restore();
});

const TOO_SHORT = "Nagranie jest za krótkie. Spróbuj jeszcze raz.";
const NOTHING_HEARD = "Nie usłyszeliśmy odpowiedzi.";
const SEND_FAILED = "Nie udało się wysłać nagrania. Nagranie jest zachowane.";
const PROVIDER_FAILED = "Nie udało się zamienić nagrania na tekst. Spróbuj ponownie.";
const IN_PROGRESS = "Poprzednie nagranie jest jeszcze przetwarzane. Poczekaj chwilę i spróbuj ponownie.";

type Page = Awaited<ReturnType<typeof openQuestion>>;

const find = (name: string) => screen.findByRole<HTMLButtonElement>("button", { name });
const absent = (name: string) => expect(screen.queryByRole("button", { name })).toBeNull();
const uploads = (calls: ApiCall[]) =>
  calls.filter(({ path }) => path.endsWith("/transcriptions")).map(({ body }) => body as Blob);
const answers = (calls: ApiCall[]) => calls.filter(({ path }) => path.endsWith("/answer")).map(({ body }) => body);
const offline = () => Promise.reject(new TypeError("offline"));
const nothing = () => json({ text: "" });

/** Taps `name`, speaks for some seconds and ends the recording. */
async function speak({ clock, user }: Page, name = "Nagraj odpowiedź", seconds = 5) {
  await user.click(await find(name));
  const stop = await find("Zakończ nagranie");
  clock.advance(seconds);
  await user.click(stop);
}

test("records an answer, shows its exact text and saves it unchanged", async () => {
  const page = await openQuestion();
  expect(screen.queryByLabelText("Twoja odpowiedź")).toBeNull();
  absent("Wpisz odpowiedź");
  const waiting = Promise.withResolvers<Response>();
  page.server.transcribe = () => waiting.promise;
  await speak(page);

  await screen.findByText("Zamieniam nagranie na tekst…");
  absent("Nagraj odpowiedź");
  waiting.resolve(json({ text: TRANSCRIPT }));
  const intro = await screen.findByText("Tak zapisaliśmy odpowiedź:");
  expect(document.activeElement).toBe(intro);
  expect(intro.nextElementSibling!.textContent).toBe(TRANSCRIPT);
  const [upload] = uploads(page.calls);
  expect(await upload!.text()).toBe("sound 1");
  expect(upload!.type).toBe("audio/webm;codecs=opus");

  await page.user.click(button("Dalej"));
  await heading("Treść pytania 2?");
  expect<unknown>(posts(page.calls).at(-1)).toEqual({
    method: "POST",
    path: `${API}/questions/q1/answer`,
    body: { method: "voice", text: TRANSCRIPT },
  });
  expect(screen.queryByText("Tak zapisaliśmy odpowiedź:")).toBeNull();
  expect(button("Nagraj odpowiedź")).toBeDefined();
});

test("stops the question before it opens the microphone and closes the microphone after each recording", async () => {
  const page = await openQuestion();
  await waitFor(() => expect(plays(page.events)).toHaveLength(1));
  page.events.length = 0;
  await page.user.click(button("Nagraj odpowiedź"));
  await find("Zakończ nagranie");
  expect(page.events).toEqual(["pause", "microphone"]);
  expect(button("Odsłuchaj pytanie").disabled).toBe(true);

  // The first track belongs to the start screen.
  expect(page.tracks).toHaveLength(2);
  expect(page.tracks[1]!.stop).not.toHaveBeenCalled();
  page.clock.advance(5);
  await page.user.click(button("Zakończ nagranie"));
  await find("Dalej");
  expect(page.tracks[1]!.stop).toHaveBeenCalled();
  expect(button("Odsłuchaj pytanie").disabled).toBe(false);
});

test("does not play a question that is downloaded during the recording", async () => {
  const audio = Promise.withResolvers<Response>();
  const page = openLink(at(1));
  page.server.audio = () => audio.promise;
  await page.user.click(await find("Kontynuuj"));
  await page.user.click(await find("Nagraj odpowiedź"));
  await find("Zakończ nagranie");

  audio.resolve(new Response("mp3"));
  await waitFor(() => expect(button("Odsłuchaj pytanie").getAttribute("aria-busy")).toBe("false"));
  expect(plays(page.events)).toEqual([]);

  page.clock.advance(5);
  await page.user.click(button("Zakończ nagranie"));
  await find("Dalej");
  await page.user.click(button("Odsłuchaj pytanie"));
  expect(plays(page.events)).toEqual(["play blob:1"]);
});

test("counts the time and ends by itself after three minutes", async () => {
  const page = await openQuestion();
  await page.user.click(button("Nagraj odpowiedź"));
  const timer = await screen.findByRole("timer");
  expect(timer.textContent).toBe("Nagrywanie: 0:00 z 3:00");
  // The seconds are not read out, only the start and the end.
  expect(screen.getByRole("status").textContent).toBe("Nagrywanie rozpoczęte.");
  expect(screen.getByRole("status").contains(timer)).toBe(false);

  page.clock.advance(65.9);
  await waitFor(() => expect(timer.textContent).toBe("Nagrywanie: 1:05 z 3:00"));
  page.recorder.hold = true;
  page.clock.advance(200);
  await waitFor(() => expect(timer.textContent).toBe("Nagrywanie: 3:00 z 3:00"));
  await waitFor(() => expect(page.recorder.recorders[0]!.state).toBe("inactive"));

  const waiting = Promise.withResolvers<Response>();
  page.server.transcribe = () => waiting.promise;
  page.recorder.recorders[0]!.finish();
  await screen.findByText("Zamieniam nagranie na tekst…");
  expect(screen.getByRole("status").textContent).toBe("Nagrywanie zakończone. Zamieniam nagranie na tekst…");
  waiting.resolve(json({ text: TRANSCRIPT }));
  await find("Dalej");
});

test("does not send a recording under one second and does not count it", async () => {
  const page = await openQuestion();
  // Each tap moves the clock by half a second as well.
  for (let i = 0; i < 3; i++) {
    await speak(page, "Nagraj odpowiedź", 0.499);
    await screen.findByText(TOO_SHORT);
  }
  absent("Wpisz odpowiedź");
  expect(uploads(page.calls)).toEqual([]);

  await speak(page, "Nagraj odpowiedź", 0.5);
  await find("Dalej");
  expect(screen.queryByText(TOO_SHORT)).toBeNull();
});

test("does not send a recording without any data", async () => {
  const page = await openQuestion();
  await page.user.click(button("Nagraj odpowiedź"));
  await find("Zakończ nagranie");
  page.recorder.recorders[0]!.sound = "";
  page.clock.advance(5);
  await page.user.click(button("Zakończ nagranie"));

  await screen.findByText(TOO_SHORT);
  expect(uploads(page.calls)).toEqual([]);
});

test("offers only a new recording when nothing was heard", async () => {
  const page = await openQuestion();
  page.server.transcribe = nothing;
  await speak(page);

  expect(document.activeElement).toBe(await screen.findByText(NOTHING_HEARD));
  expect(button("Nagraj ponownie")).toBeDefined();
  absent("Dalej");
  absent("Wpisz odpowiedź");
});

test.each<[string, () => Response | Promise<Response>, string]>([
  ["a lost connection", offline, SEND_FAILED],
  ["an answer that is not from the server", () => new Response("<html>", { status: 502 }), SEND_FAILED],
  ["a provider error", () => apiError("transcription_failed", 502), PROVIDER_FAILED],
  ["a transcription still running", () => apiError("transcription_in_progress", 409), IN_PROGRESS],
])("keeps the recording after %s and sends the same one again", async (_name, fail, message) => {
  const page = await openQuestion();
  const transcribe = page.server.transcribe;
  page.server.transcribe = fail;
  await speak(page);
  await screen.findByText(message);
  expect(button("Nagraj ponownie")).toBeDefined();

  page.server.transcribe = transcribe;
  const again = button("Wyślij ponownie");
  // Both taps come before the next render.
  act(() => {
    again.click();
    page.clock.advance(1);
    again.click();
  });
  await find("Dalej");
  const [first, second, ...more] = uploads(page.calls);
  expect(more).toEqual([]);
  expect(second).toBe(first!);
  expect(page.recorder.recorders).toHaveLength(1);
});

test("keeps the recording when its transcription takes longer than three minutes", async () => {
  const page = await openQuestion();
  const timers = holdTimeouts();
  const transcribe = page.server.transcribe;
  page.server.transcribe = () => new Promise(() => {});
  await speak(page);
  await screen.findByText("Zamieniam nagranie na tekst…");
  await waitFor(() => expect(timers.waiting()).toEqual([180_000]));
  timers.fire(180_000);
  await screen.findByText(SEND_FAILED);

  page.server.transcribe = transcribe;
  await page.user.click(button("Wyślij ponownie"));
  await find("Dalej");
  const [first, second] = uploads(page.calls);
  expect(second).toBe(first!);
});

test("offers typing after two rejected texts, not after one", async () => {
  const page = await openQuestion();
  await speak(page);
  await speak(page, "Nagraj ponownie");
  await find("Dalej");
  absent("Wpisz odpowiedź");
  await speak(page, "Nagraj ponownie");

  await find("Dalej");
  expect(button("Wpisz odpowiedź")).toBeDefined();
  expect(await Promise.all(uploads(page.calls).map((audio) => audio.text()))).toEqual([
    "sound 1",
    "sound 2",
    "sound 3",
  ]);
});

test("counts an empty text and a provider error once each", async () => {
  const page = await openQuestion();
  page.server.transcribe = nothing;
  await speak(page);
  await screen.findByText(NOTHING_HEARD);
  page.server.transcribe = () => apiError("transcription_failed", 502);
  await page.user.click(button("Nagraj ponownie"));
  const stop = await find("Zakończ nagranie");
  absent("Wpisz odpowiedź");
  page.clock.advance(5);
  await page.user.click(stop);

  await screen.findByText(PROVIDER_FAILED);
  expect(button("Wpisz odpowiedź")).toBeDefined();
});

test("does not count a new recording after a failure as another attempt", async () => {
  const page = await openQuestion();
  page.server.transcribe = nothing;
  await speak(page);
  await screen.findByText(NOTHING_HEARD);
  page.server.transcribe = offline;
  await speak(page, "Nagraj ponownie");
  await screen.findByText(SEND_FAILED);
  await speak(page, "Nagraj ponownie");
  await screen.findByText(SEND_FAILED);
  page.server.transcribe = () => apiError("transcription_in_progress", 409);
  await page.user.click(button("Wyślij ponownie"));
  await screen.findByText(IN_PROGRESS);

  absent("Wpisz odpowiedź");
});

test("starts from the attempts that the server has counted", async () => {
  const state = at(1) as Extract<PublicInterview, { status: "in_progress" }>;
  const page = openLink({ ...state, question: { ...state.question, failedAttempts: 2 } });
  await page.user.click(await find("Kontynuuj"));

  expect(await find("Nagraj odpowiedź")).toBeDefined();
  expect(screen.queryByLabelText("Twoja odpowiedź")).toBeNull();
  await page.user.click(button("Wpisz odpowiedź"));
  expect(document.activeElement).toBe(field());
  await page.user.type(field(), "Od wczoraj");

  // Recording stays possible, and what was typed is still there afterwards.
  await speak(page);
  await find("Dalej");
  expect(screen.queryByLabelText("Twoja odpowiedź")).toBeNull();
  await page.user.click(button("Wpisz odpowiedź"));
  expect(field().value).toBe("Od wczoraj");
  await page.user.click(button("Dalej"));
  await heading("Treść pytania 2?");
  expect(answers(page.calls)).toEqual([{ method: "text", text: "Od wczoraj" }]);
  // The next question begins with its own count.
  absent("Wpisz odpowiedź");
});

test("does not let a recording begin while a typed answer is being saved", async () => {
  const state = at(1) as Extract<PublicInterview, { status: "in_progress" }>;
  const page = openLink({ ...state, question: { ...state.question, failedAttempts: 2 } });
  page.server.save = () => new Promise(() => {});
  await page.user.click(await find("Kontynuuj"));
  await page.user.click(await find("Wpisz odpowiedź"));
  await page.user.type(field(), "Tak");
  await page.user.click(button("Dalej"));

  await waitFor(() => expect(button("Nagraj odpowiedź").disabled).toBe(true));
});

test.each([
  ["unsupported_audio", 415, "Nagranie z tej przeglądarki nie jest obsługiwane. Otwórz link w innej przeglądarce."],
  ["payload_too_large", 413, "Danych jest zbyt dużo. Skróć treści i spróbuj ponownie."],
])("offers recording again and typing at once after %s", async (code, status, message) => {
  const page = await openQuestion();
  page.server.transcribe = () => apiError(code, status);
  await speak(page);

  await screen.findByText(message);
  absent("Wyślij ponownie");
  expect(button("Nagraj odpowiedź")).toBeDefined();
  expect(button("Wpisz odpowiedź")).toBeDefined();
});

test("sends what was recorded when the microphone is taken away", async () => {
  const page = await openQuestion();
  await page.user.click(button("Nagraj odpowiedź"));
  await find("Zakończ nagranie");
  page.clock.advance(5);
  act(() => void page.tracks[1]!.dispatchEvent(new Event("ended")));

  await find("Dalej");
  expect(await uploads(page.calls)[0]!.text()).toBe("sound 1");
});

test("asks for a new recording when the server has another text", async () => {
  const page = await openQuestion();
  page.server.save = () => apiError("transcript_changed", 409);
  await speak(page);
  await page.user.click(await find("Dalej"));

  await screen.findByText("Odpowiedź nie została zapisana. Nagraj ją ponownie.");
  absent("Dalej");
  absent("Wpisz odpowiedź");
  expect(button("Nagraj odpowiedź")).toBeDefined();
});

/** The answer may be saved: the patient can only listen and send the same one again. */
async function expectUnsure(text: string) {
  await waitFor(() => expect(document.activeElement).toBe(screen.getByText(UNSURE)));
  await waitFor(() => expect(button("Wyślij ponownie").disabled).toBe(false));
  expect(within(screen.getByRole("main")).getAllByRole("button").map((element) => element.textContent)).toEqual([
    "Odsłuchaj pytanie",
    "Wyślij ponownie",
  ]);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByText("Twoja odpowiedź").nextElementSibling!.textContent).toBe(text);
}

const unsureReplies: [string, () => Response | Promise<Response>][] = [
  ["a lost reply", offline],
  ["a reply that is not from the server", () => new Response("<html>", { status: 502 })],
  ["an error inside the server", () => apiError("internal_error", 500)],
];

test.each(unsureReplies)("lets the patient only repeat a spoken answer after %s", async (_name, fail) => {
  const page = await openQuestion();
  const { save } = page.server;
  // Also once typing is offered.
  page.server.transcribe = nothing;
  await speak(page);
  await speak(page, "Nagraj ponownie");
  await find("Wpisz odpowiedź");
  page.server.transcribe = () => json({ text: TRANSCRIPT });
  await speak(page, "Nagraj ponownie");
  page.server.save = async () => {
    await save();
    return fail();
  };
  await page.user.click(await find("Dalej"));
  await expectUnsure(TRANSCRIPT);

  page.server.save = fail;
  await page.user.click(button("Wyślij ponownie"));
  await waitFor(() => expect(answers(page.calls)).toHaveLength(2));
  await expectUnsure(TRANSCRIPT);

  page.server.save = () => json(page.server.state);
  await page.user.click(button("Wyślij ponownie"));
  await heading("Treść pytania 2?");
  expect(answers(page.calls)).toEqual(Array(3).fill({ method: "voice", text: TRANSCRIPT }));
  expect(screen.queryByText(UNSURE)).toBeNull();
});

test.each(unsureReplies)("lets the patient only repeat a typed answer after %s", async (_name, fail) => {
  const page = await openQuestion(1, "refused");
  const { save } = page.server;
  page.server.save = async () => {
    await save();
    return fail();
  };
  await page.user.type(field(), "Nie biorę leków ");
  await page.user.click(button("Dalej"));
  await expectUnsure("Nie biorę leków");

  page.server.save = () => json(page.server.state);
  await page.user.click(button("Wyślij ponownie"));
  await heading("Treść pytania 2?");
  expect(answers(page.calls)).toEqual(Array(2).fill({ method: "text", text: "Nie biorę leków" }));
  expect(field().value).toBe("");
});

test("does not let the answer change after a save that never ended", async () => {
  const page = await openQuestion(1, "refused");
  await page.user.type(field(), "Tak");
  const timers = holdTimeouts();
  page.server.save = () => new Promise(() => {});
  await page.user.click(button("Dalej"));
  await waitFor(() => expect(timers.waiting()).toEqual([30_000]));
  timers.fire(30_000);

  await expectUnsure("Tak");
});

test("gives the controls back once the server has clearly refused the answer", async () => {
  const typed = await openQuestion(1, "refused");
  typed.server.save = offline;
  await typed.user.type(field(), "Tak");
  await typed.user.click(button("Dalej"));
  await expectUnsure("Tak");
  typed.server.save = () => apiError("payload_too_large", 413);
  await typed.user.click(button("Wyślij ponownie"));
  await find("Dalej");
  expect(screen.getByRole("alert").textContent).toBe("Danych jest zbyt dużo. Skróć treści i spróbuj ponownie.");
  expect(field().value).toBe("Tak");
  expect(field().readOnly).toBe(false);
  cleanup();
  mock.restore();

  const spoken = await openQuestion();
  spoken.server.save = offline;
  await speak(spoken);
  await spoken.user.click(await find("Dalej"));
  await expectUnsure(TRANSCRIPT);
  spoken.server.save = () => apiError("transcript_changed", 409);
  await spoken.user.click(button("Wyślij ponownie"));
  await screen.findByText("Odpowiedź nie została zapisana. Nagraj ją ponownie.");
  expect(button("Nagraj odpowiedź")).toBeDefined();
  absent("Wyślij ponownie");
});

test("keeps the text and its controls after a clear refusal", async () => {
  const page = await openQuestion();
  page.server.save = () => apiError("payload_too_large", 413);
  await speak(page);
  await page.user.click(await find("Dalej"));

  await screen.findByRole("alert");
  expect(screen.getByText("Tak zapisaliśmy odpowiedź:").nextElementSibling!.textContent).toBe(TRANSCRIPT);
  await waitFor(() => expect(button("Dalej").disabled).toBe(false));
  expect(button("Nagraj ponownie")).toBeDefined();
});

test.each<[string, PublicInterview, () => Promise<unknown>]>([
  ["question_not_current", at(3), () => heading("Treść pytania 3?")],
  ["interview_closed", { status: "cancelled" }, () => heading("Ten wywiad został anulowany. Skontaktuj się z placówką.")],
  ["interview_not_started", ready, () => screen.findByRole("checkbox")],
])("follows the server after %s for a recording and for its text", async (code, state, shown) => {
  const sending = await openQuestion();
  sending.server.state = state;
  sending.server.transcribe = () => apiError(code, 409);
  await speak(sending);
  await shown();
  absent("Wyślij ponownie");
  cleanup();
  mock.restore();

  const saving = await openQuestion();
  await speak(saving);
  const next = await find("Dalej");
  saving.server.state = state;
  saving.server.save = () => apiError(code, 409);
  await saving.user.click(next);
  await shown();
});

test("drops the recording when the server refuses the question but its state cannot be read", async () => {
  const page = await openQuestion();
  page.server.transcribe = () => apiError("question_not_current", 409);
  page.server.read = offline;
  await speak(page);

  await screen.findByText("To pytanie nie jest już aktualne. Odśwież stronę, żeby przejść dalej.");
  expect(reads(page.calls)).toHaveLength(2);
  absent("Wyślij ponownie");
});

test("shows the field when the microphone is refused at the recording, also for the next question", async () => {
  const page = await openQuestion();
  page.getUserMedia.mockImplementation(() => Promise.reject(new DOMException("no", "NotAllowedError")));
  await page.user.click(button("Nagraj odpowiedź"));

  expect(document.activeElement).toBe(await screen.findByText(NO_MICROPHONE));
  absent("Nagraj odpowiedź");
  await page.user.type(field(), "Tak");
  await page.user.click(button("Dalej"));
  await heading("Treść pytania 2?");
  expect(screen.getByText(NO_MICROPHONE)).toBeDefined();
  expect(field().value).toBe("");
});

test("starts one recorder when the button is tapped again during the prompt", async () => {
  const page = await openQuestion();
  const prompt = Promise.withResolvers<void>();
  page.server.prompt = () => prompt.promise;
  const record = button("Nagraj odpowiedź");
  act(() => {
    record.click();
    page.clock.advance(1);
    record.click();
  });
  await waitFor(() => expect(record.disabled).toBe(true));
  prompt.resolve();

  await find("Zakończ nagranie");
  expect(page.recorder.recorders).toHaveLength(1);
  // The other time was the start screen.
  expect(page.getUserMedia).toHaveBeenCalledTimes(2);
});

test("closes a microphone that is granted after the patient has left", async () => {
  const page = await openQuestion();
  const prompt = Promise.withResolvers<void>();
  page.server.prompt = () => prompt.promise;
  await page.user.click(button("Nagraj odpowiedź"));
  cleanup();
  prompt.resolve();

  await waitFor(() => expect(page.tracks).toHaveLength(2));
  await waitFor(() => expect(page.tracks[1]!.stop).toHaveBeenCalled());
  await Bun.sleep(5);
  expect(uploads(page.calls)).toEqual([]);
});

test("closes the microphone and drops the recording when the patient leaves", async () => {
  const page = await openQuestion();
  await page.user.click(button("Nagraj odpowiedź"));
  await find("Zakończ nagranie");
  page.clock.advance(5);
  cleanup();

  expect(page.tracks[1]!.stop).toHaveBeenCalled();
  await Bun.sleep(5);
  expect(uploads(page.calls)).toEqual([]);
});

test("takes a double tap for one, also when another button has come under the finger", async () => {
  const page = await openQuestion();
  await page.user.click(button("Nagraj odpowiedź"));
  const stop = await find("Zakończ nagranie");
  page.clock.advance(0.499);
  act(() => stop.click());
  expect(page.recorder.recorders[0]!.state).toBe("recording");

  page.clock.advance(5);
  await page.user.click(stop);
  await page.user.click(await find("Dalej"));
  await heading("Treść pytania 2?");
  act(() => button("Nagraj odpowiedź").click());
  await act(() => Bun.sleep(5));
  absent("Zakończ nagranie");

  page.clock.advance(0.5);
  act(() => button("Nagraj odpowiedź").click());
  await find("Zakończ nagranie");
});

test("takes steady fast tapping at least every half a second", async () => {
  const page = await openQuestion();
  await page.user.click(button("Nagraj odpowiedź"));
  const stop = await find("Zakończ nagranie");
  const recorder = page.recorder.recorders[0]!;
  for (const passed of [0.2, 0.4]) {
    page.clock.advance(0.2);
    act(() => stop.click());
    expect([passed, recorder.state]).toEqual([passed, "recording"]);
  }

  page.clock.advance(0.1);
  act(() => stop.click());
  expect(recorder.state).toBe("inactive");
});

test("lets another button be tapped right after the question is played", async () => {
  const page = await openQuestion();
  await waitFor(() => expect(plays(page.events)).toHaveLength(1));
  await page.user.click(button("Odsłuchaj pytanie"));
  act(() => button("Odsłuchaj pytanie").click());
  expect(plays(page.events)).toHaveLength(2);

  act(() => button("Nagraj odpowiedź").click());
  await find("Zakończ nagranie");
});

test("ignores the repeats of a key that is held down on a button, but not in the field", async () => {
  const state = at(1) as Extract<PublicInterview, { status: "in_progress" }>;
  const page = openLink({ ...state, question: { ...state.question, failedAttempts: 2 } });
  await page.user.click(await find("Kontynuuj"));
  const type = await find("Wpisz odpowiedź");
  // `false` means that the browser does not turn the key into a tap.
  expect(fireEvent.keyDown(type, { key: "Enter" })).toBe(true);
  expect(fireEvent.keyDown(type, { key: "Enter", repeat: true })).toBe(false);
  expect(fireEvent.keyDown(type, { key: "Tab", repeat: true })).toBe(true);

  await page.user.click(type);
  expect(fireEvent.keyDown(field(), { key: "Enter", repeat: true })).toBe(true);
});

const failMicrophone = (page: Page, name: string) =>
  page.getUserMedia.mockImplementationOnce(() => Promise.reject(new DOMException("no", name)));

/** Leaves the recording "sound 1" unsent, with typing offered. */
async function openUnsent() {
  const state = at(1) as Extract<PublicInterview, { status: "in_progress" }>;
  const page = openLink({ ...state, question: { ...state.question, failedAttempts: 2 } });
  await page.user.click(await find("Kontynuuj"));
  const { transcribe } = page.server;
  page.server.transcribe = offline;
  await speak(page);
  await screen.findByText(SEND_FAILED);
  page.server.transcribe = transcribe;
  return page;
}

async function expectSends(page: Page, sound: string) {
  await page.user.click(button("Wyślij ponownie"));
  await find("Dalej");
  expect(await uploads(page.calls).at(-1)!.text()).toBe(sound);
}

test("keeps an unsent recording while the patient types instead", async () => {
  const page = await openUnsent();
  await page.user.click(button("Wpisz odpowiedź"));
  expect(document.activeElement).toBe(field());
  await page.user.type(field(), "Od");
  absent("Nagraj odpowiedź");

  await page.user.click(button("Wróć do nagrania"));
  expect(document.activeElement).toBe(screen.getByText(SEND_FAILED));
  await page.user.click(button("Wpisz odpowiedź"));
  expect(field().value).toBe("Od");
  await page.user.click(button("Wróć do nagrania"));
  await expectSends(page, "sound 1");

  // With nothing kept there is nothing to go back to.
  await page.user.click(button("Wpisz odpowiedź"));
  absent("Wróć do nagrania");
  expect(button("Nagraj odpowiedź")).toBeDefined();
});

test("gives up an unsent recording only once the new one has begun", async () => {
  const page = await openUnsent();
  failMicrophone(page, "NotReadableError");
  await page.user.click(button("Nagraj ponownie"));
  expect(document.activeElement).toBe(await screen.findByText(MICROPHONE_BUSY));
  expect(screen.getByText(SEND_FAILED)).toBeDefined();

  failMicrophone(page, "NotAllowedError");
  await page.user.click(button("Nagraj ponownie"));
  expect(document.activeElement).toBe(await screen.findByText(NO_MICROPHONE));
  expect(screen.queryByText(MICROPHONE_BUSY)).toBeNull();
  expect(screen.getByText(SEND_FAILED)).toBeDefined();
  await page.user.click(button("Wpisz odpowiedź"));
  expect(button("Spróbuj użyć mikrofonu")).toBeDefined();
  await page.user.click(button("Wróć do nagrania"));

  page.server.transcribe = offline;
  await speak(page, "Nagraj ponownie");
  await screen.findByText(SEND_FAILED);
  expect(screen.queryByText(NO_MICROPHONE)).toBeNull();
  page.server.transcribe = () => json({ text: TRANSCRIPT });
  await expectSends(page, "sound 2");
});

test("sends the unsent recording also after the microphone was refused", async () => {
  const page = await openUnsent();
  failMicrophone(page, "NotAllowedError");
  await page.user.click(button("Nagraj ponownie"));
  await screen.findByText(NO_MICROPHONE);

  await expectSends(page, "sound 1");
  expect(screen.queryByText(NO_MICROPHONE)).toBeNull();
  await page.user.click(button("Dalej"));
  await heading("Treść pytania 2?");
  expect(screen.getByText(NO_MICROPHONE)).toBeDefined();
  expect(field()).toBeDefined();
});

test.each(["NotReadableError", "NotFoundError", "AbortError"])(
  "offers another try and typing for this question only after %s",
  async (name) => {
    const page = await openQuestion();
    failMicrophone(page, name);
    await page.user.click(button("Nagraj odpowiedź"));

    expect(document.activeElement).toBe(await screen.findByText(MICROPHONE_BUSY));
    expect(button("Nagraj odpowiedź").disabled).toBe(false);
    expect(screen.queryByLabelText("Twoja odpowiedź")).toBeNull();
    await page.user.click(button("Wpisz odpowiedź"));
    expect(screen.queryByText(MICROPHONE_BUSY)).toBeNull();
    await page.user.type(field(), "Tak");
    await page.user.click(button("Dalej"));

    await heading("Treść pytania 2?");
    absent("Wpisz odpowiedź");
    expect(screen.queryByText(MICROPHONE_BUSY)).toBeNull();
    await speak(page);
    await find("Dalej");
  },
);

test.each(["NotAllowedError", "SecurityError"])("brings recording back after %s once it is allowed", async (name) => {
  const page = await openQuestion();
  failMicrophone(page, name);
  await page.user.click(button("Nagraj odpowiedź"));
  await screen.findByText(NO_MICROPHONE);
  await page.user.type(field(), "Od");

  failMicrophone(page, name);
  await page.user.click(button("Spróbuj użyć mikrofonu"));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByText(NO_MICROPHONE)));
  expect(field().value).toBe("Od");

  await page.user.click(button("Spróbuj użyć mikrofonu"));
  await find("Nagraj odpowiedź");
  expect(screen.queryByText(NO_MICROPHONE)).toBeNull();
  // The microphone is only asked for, not left open.
  expect(page.tracks.at(-1)!.stop).toHaveBeenCalled();
  await page.user.click(button("Wpisz odpowiedź"));
  expect(field().value).toBe("Od");
  await page.user.click(button("Dalej"));
  await heading("Treść pytania 2?");
  expect(button("Nagraj odpowiedź")).toBeDefined();
});

test("says that the microphone is busy when it is allowed again but does not work", async () => {
  const page = await openQuestion(1, "refused");
  failMicrophone(page, "NotReadableError");
  await page.user.click(button("Spróbuj użyć mikrofonu"));

  await screen.findByText(MICROPHONE_BUSY);
  expect(button("Nagraj odpowiedź")).toBeDefined();
  expect(button("Wpisz odpowiedź")).toBeDefined();
});

test("does not save a typed answer while the browser asks for the microphone", async () => {
  const page = await openQuestion(1, "refused");
  await page.user.type(field(), "Tak");
  page.server.prompt = () => new Promise(() => {});
  await page.user.click(button("Spróbuj użyć mikrofonu"));

  await waitFor(() => expect(button("Dalej").disabled).toBe(true));
  fireEvent.submit(field().form!);
  expect(answers(page.calls)).toEqual([]);
});

test("offers typing where the browser cannot record at all", async () => {
  const page = await openQuestion();
  Reflect.deleteProperty(globalThis, "MediaRecorder");
  await page.user.click(button("Nagraj odpowiedź"));

  await screen.findByText(NO_MICROPHONE);
  expect(field()).toBeDefined();
});

test("counts a rejected text when the server does: with the new recording, once", async () => {
  const page = await openQuestion();
  await speak(page);
  // Neither a short recording nor one that did not arrive reaches the count of the server.
  await speak(page, "Nagraj ponownie", 0.1);
  await screen.findByText(TOO_SHORT);
  const { transcribe } = page.server;
  page.server.transcribe = offline;
  await speak(page);
  await screen.findByText(SEND_FAILED);
  page.server.transcribe = transcribe;
  await page.user.click(button("Wyślij ponownie"));
  await find("Dalej");
  absent("Wpisz odpowiedź");

  await speak(page, "Nagraj ponownie");
  await find("Wpisz odpowiedź");
});

test.each<[string, (page: Page) => Promise<unknown>]>([
  [
    "is too short",
    async (page) => {
      await speak(page, "Nagraj ponownie", 0.1);
      await screen.findByText(TOO_SHORT);
    },
  ],
  [
    "is not sent",
    async (page) => {
      page.server.transcribe = offline;
      await speak(page, "Nagraj ponownie");
      await screen.findByText(SEND_FAILED);
    },
  ],
])("offers typing after two rejected texts, but not after one, when the next recording %s", async (_name, fail) => {
  const once = await openQuestion();
  await speak(once);
  await find("Nagraj ponownie");
  await fail(once);
  absent("Wpisz odpowiedź");
  cleanup();
  mock.restore();

  const twice = await openQuestion();
  await speak(twice);
  await speak(twice, "Nagraj ponownie");
  await find("Nagraj ponownie");
  await fail(twice);
  expect(button("Wpisz odpowiedź")).toBeDefined();
});

test("counts a rejected text once, however many recordings fail before the next text", async () => {
  const page = await openQuestion();
  const { transcribe } = page.server;
  await speak(page);
  await speak(page, "Nagraj ponownie", 0.1);
  await screen.findByText(TOO_SHORT);
  await speak(page, "Nagraj odpowiedź", 0.1);
  await screen.findByText(TOO_SHORT);
  page.server.transcribe = offline;
  await speak(page);
  await screen.findByText(SEND_FAILED);
  await page.user.click(button("Wyślij ponownie"));
  await waitFor(() => expect(uploads(page.calls)).toHaveLength(3));
  await screen.findByText(SEND_FAILED);
  absent("Wpisz odpowiedź");

  page.server.transcribe = transcribe;
  await page.user.click(button("Wyślij ponownie"));
  await find("Dalej");
  absent("Wpisz odpowiedź");
});
