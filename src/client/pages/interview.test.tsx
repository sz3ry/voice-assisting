// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { PublicInterview } from "../../shared/contract";
import { type ApiCall, apiError, fakeApi, fakeMicrophone, json, renderApp } from "../test-app";

afterEach(() => {
  cleanup();
  mock.restore();
});

const API = "/api/public/interviews/secret";
const NO_MICROPHONE =
  "Mikrofon jest niedostępny. Wpisz odpowiedź albo zezwól na mikrofon w ustawieniach przeglądarki.";
const NETWORK_ERROR = "Brak połączenia z serwerem. Spróbuj ponownie.";

const ready: PublicInterview = { status: "ready", questionCount: 3 };
const at = (number: number): PublicInterview => ({
  status: "in_progress",
  questionCount: 3,
  question: { id: `q${number}`, number, text: `Treść pytania ${number}?`, failedAttempts: 0 },
});

type Answer = () => Response | Promise<Response>;

/**
 * Opens the link. `server.state` is what the server answers; a test may change it or replace an answer.
 * `firstRead` replaces the answer that the page opens with.
 */
function openLink(
  state: PublicInterview,
  microphone: "granted" | "refused" | "missing" = "granted",
  firstRead?: Answer,
) {
  /** What happened, in order: played sources, the microphone prompt and every request except reading the state. */
  const events: string[] = [];
  const server = {
    state,
    read: firstRead ?? ((() => json(server.state)) as Answer),
    start: (() => json((server.state = at(1)))) as Answer,
    save: (() => {
      const { state } = server;
      const next = state.status === "in_progress" ? state.question.number + 1 : 0;
      return json((server.state = next <= 3 ? at(next) : { status: "completed" }));
    }) as Answer,
    audio: ((_id: string) => new Response("mp3")) as (id: string) => Response | Promise<Response>,
    play: async () => {},
  };

  const { getUserMedia } = fakeMicrophone(microphone);
  const ask = getUserMedia.getMockImplementation()!;
  getUserMedia.mockImplementation((constraints) => {
    events.push("microphone");
    return ask(constraints);
  });

  spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    events.push(this.src.startsWith("data:") ? "unlock" : `play ${this.src}`);
    return server.play();
  });
  const pause = spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  let urls = 0;
  spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++urls}`);
  const revoke = spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

  const calls = fakeApi((call) => {
    if (call.path === API) return server.read();
    events.push(`${call.method} ${call.path.slice(API.length)}`);
    if (call.path.endsWith("/audio")) return server.audio(call.path.split("/").at(-2)!);
    return call.path.endsWith("/start") ? server.start() : server.save();
  });
  const user = renderApp("/i/secret");
  return { calls, events, pause, revoke, server, user };
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const field = () => screen.getByLabelText<HTMLTextAreaElement>("Twoja odpowiedź");
const heading = (name: string) => screen.findByRole("heading", { name });
const posts = (calls: ApiCall[]) => calls.filter(({ method }) => method === "POST");
const reads = (calls: ApiCall[]) => calls.filter(({ path }) => path === API);
const plays = (events: string[]) => events.filter((event) => event.startsWith("play"));

/** Continues a started interview and waits for its question. */
async function openQuestion(number = 1, microphone?: "granted" | "refused" | "missing") {
  const page = openLink(at(number), microphone);
  await page.user.click(await screen.findByRole("button", { name: "Kontynuuj" }));
  await heading(`Treść pytania ${number}?`);
  return page;
}

test("starts only with consent: unlocks the sound, asks for the microphone, then sends the start once", async () => {
  const { calls, events, user } = openLink(ready);

  expect(await screen.findByRole("heading", { name: "Wywiad przed wizytą" })).toBeDefined();
  await screen.findByText(
    "To nie jest pomoc w nagłych przypadkach. W razie zagrożenia życia lub zdrowia zadzwoń pod numer 112.",
  );
  screen.getByText(
    "Usłyszysz kolejne pytania i odpowiesz na nie głosem. Odpowiedzi trafią do placówki przed wizytą.",
  );
  expect(button("Rozpocznij").disabled).toBe(true);
  await user.click(button("Rozpocznij"));
  expect(events).toEqual([]);

  await user.click(screen.getByRole("checkbox", { name: /^Zgadzam się na nagranie odpowiedzi/ }));
  const start = button("Rozpocznij");
  expect(start.disabled).toBe(false);
  // Both taps come before the next render, so a disabled button cannot stop the second one.
  act(() => {
    start.click();
    // Both must happen inside the tap itself, before anything is awaited.
    expect(events).toEqual(["unlock", "microphone"]);
    start.click();
  });
  expect(events).toEqual(["unlock", "microphone"]);

  await heading("Treść pytania 1?");
  expect(events.slice(0, 3)).toEqual(["unlock", "microphone", "POST /start"]);
  expect<unknown>(posts(calls)).toEqual([
    { method: "POST", path: `${API}/start`, body: { consentVersion: "2026-12-draft-1" } },
  ]);
  expect(screen.getByText("Pytanie 1 z maks. 3")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Kontynuuj" })).toBeNull();
});

test.each(["refused", "missing"] as const)("starts also with a %s microphone and says so", async (microphone) => {
  const { calls, user } = openLink(ready, microphone);
  await user.click(await screen.findByRole("checkbox"));
  await user.click(button("Rozpocznij"));

  await heading("Treść pytania 1?");
  expect(posts(calls)).toHaveLength(1);
  expect(screen.getByText(NO_MICROPHONE)).toBeDefined();
  expect(field().value).toBe("");
});

test("keeps the consent after a failed start and lets the patient try again", async () => {
  const { calls, server, user } = openLink(ready);
  const start = server.start;
  server.start = () => Promise.reject(new TypeError("offline"));
  await user.click(await screen.findByRole("checkbox"));
  await user.click(button("Rozpocznij"));

  expect((await screen.findByRole("alert")).textContent).toBe(NETWORK_ERROR);
  expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(true);
  await waitFor(() => expect(button("Rozpocznij").disabled).toBe(false));

  server.start = start;
  await user.click(button("Rozpocznij"));
  await heading("Treść pytania 1?");
  expect(posts(calls)).toHaveLength(2);
});

test("asks to reload the page when the consent text is outdated", async () => {
  const { calls, server, user } = openLink(ready);
  server.start = () => apiError("consent_outdated", 409);
  await user.click(await screen.findByRole("checkbox"));
  await user.click(button("Rozpocznij"));

  expect((await screen.findByRole("alert")).textContent).toBe(
    "Treść zgody została zmieniona. Odśwież stronę i przeczytaj ją ponownie.",
  );
  expect(reads(calls)).toHaveLength(2);
});

test("shows that the link was closed before the start", async () => {
  const { server, user } = openLink(ready);
  server.start = () => {
    server.state = { status: "cancelled" };
    return apiError("interview_closed", 409);
  };
  await user.click(await screen.findByRole("checkbox"));
  await user.click(button("Rozpocznij"));

  await heading("Ten wywiad został anulowany. Skontaktuj się z placówką.");
});

test("continues a started interview without asking for consent again", async () => {
  const { calls, events, user } = openLink(at(2));

  const next = await screen.findByRole("button", { name: "Kontynuuj" });
  screen.getByText("Możesz dokończyć rozpoczęty wywiad.");
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByText("Treść pytania 2?")).toBeNull();
  await user.click(next);

  const question = await heading("Treść pytania 2?");
  expect(document.activeElement).toBe(question);
  expect(screen.getByText("Pytanie 2 z maks. 3")).toBeDefined();
  expect(events.slice(0, 2)).toEqual(["unlock", "microphone"]);
  expect(posts(calls)).toEqual([]);
});

test("plays the question once by itself and again on request", async () => {
  const { events, user } = await openQuestion();
  await waitFor(() => expect(plays(events)).toEqual(["play blob:1"]));

  await user.type(field(), "Od wczoraj");
  expect(plays(events)).toHaveLength(1);

  await user.click(button("Odsłuchaj pytanie"));
  expect(plays(events)).toEqual(["play blob:1", "play blob:1"]);
  expect(events.filter((event) => event.startsWith("GET"))).toEqual(["GET /questions/q1/audio"]);
});

test("stays usable when the browser refuses to play", async () => {
  const { events, server, user } = await openQuestion();
  server.play = () => Promise.reject(new DOMException("no", "NotAllowedError"));
  await waitFor(() => expect(plays(events)).toHaveLength(1));
  expect(screen.queryByRole("alert")).toBeNull();

  await user.click(button("Odsłuchaj pytanie"));
  expect((await screen.findByRole("alert")).textContent).toBe("Coś poszło nie tak. Spróbuj ponownie.");

  server.play = async () => {};
  await user.click(button("Odsłuchaj pytanie"));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(screen.getByRole("heading", { name: "Treść pytania 1?" })).toBeDefined();
});

test("downloads the question again on request after a failed download", async () => {
  const page = openLink(at(1));
  page.server.audio = () => Promise.reject(new TypeError("offline"));
  await page.user.click(await screen.findByRole("button", { name: "Kontynuuj" }));
  await heading("Treść pytania 1?");

  await page.user.click(button("Odsłuchaj pytanie"));
  expect((await screen.findByRole("alert")).textContent).toBe(NETWORK_ERROR);
  expect(plays(page.events)).toEqual([]);

  page.server.audio = () => new Response("mp3");
  await page.user.click(button("Odsłuchaj pytanie"));
  await waitFor(() => expect(plays(page.events)).toEqual(["play blob:1"]));
  expect(screen.queryByRole("alert")).toBeNull();
});

test("sends the typed answer once and moves to the next question", async () => {
  const { calls, events, revoke, server, user } = await openQuestion(1, "refused");
  expect(screen.getByText(NO_MICROPHONE)).toBeDefined();
  await waitFor(() => expect(plays(events)).toHaveLength(1));
  expect(button("Dalej").disabled).toBe(true);
  await user.type(field(), "   ");
  expect(button("Dalej").disabled).toBe(true);
  fireEvent.submit(field().form!);

  const save = server.save;
  const waiting = Promise.withResolvers<void>();
  server.save = () => waiting.promise.then(save);
  await user.type(field(), "Od wczoraj ");
  fireEvent.click(button("Dalej"));
  fireEvent.click(button("Dalej"));
  await waitFor(() => expect(button("Dalej").disabled).toBe(true));
  // What is typed now would be lost with the question.
  expect(field().readOnly).toBe(true);
  waiting.resolve();

  const next = await heading("Treść pytania 2?");
  expect<unknown>(posts(calls)).toEqual([
    { method: "POST", path: `${API}/questions/q1/answer`, body: { method: "text", text: "Od wczoraj" } },
  ]);
  expect(field().value).toBe("");
  expect(document.activeElement).toBe(next);
  expect(screen.getByText("Pytanie 2 z maks. 3")).toBeDefined();
  expect(revoke.mock.calls).toEqual([["blob:1"]]);
  await waitFor(() => expect(plays(events)).toEqual(["play blob:1", "play blob:2"]));
});

test("does not play a question that arrives after its answer", async () => {
  const late = Promise.withResolvers<Response>();
  const page = openLink(at(1));
  page.server.audio = (id) => (id === "q1" ? late.promise : new Response("mp3"));
  await page.user.click(await screen.findByRole("button", { name: "Kontynuuj" }));
  await page.user.type(await screen.findByLabelText("Twoja odpowiedź"), "Tak");
  await page.user.click(button("Dalej"));
  await heading("Treść pytania 2?");
  await waitFor(() => expect(plays(page.events)).toHaveLength(1));

  late.resolve(new Response("mp3"));
  await Bun.sleep(20);

  expect(plays(page.events)).toEqual(["play blob:1"]);
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
});

test("stops the question and frees its audio when the patient leaves", async () => {
  const { events, pause, revoke } = await openQuestion();
  await waitFor(() => expect(plays(events)).toHaveLength(1));
  pause.mockClear();

  cleanup();

  expect(pause).toHaveBeenCalled();
  expect(revoke.mock.calls).toEqual([["blob:1"]]);
});

test("keeps the typed text after a failed send", async () => {
  const { calls, server, user } = await openQuestion();
  const save = server.save;
  server.save = () => Promise.reject(new TypeError("offline"));
  await user.type(field(), "Od wczoraj");
  await user.click(button("Dalej"));

  expect((await screen.findByRole("alert")).textContent).toBe(NETWORK_ERROR);
  expect(field().value).toBe("Od wczoraj");
  expect(field().readOnly).toBe(false);

  server.save = save;
  await user.click(button("Dalej"));
  await heading("Treść pytania 2?");
  expect(posts(calls)).toHaveLength(2);
});

test("refuses a typed answer that is too long and accepts the longest one", async () => {
  const { calls } = await openQuestion();

  fireEvent.change(field(), { target: { value: "a".repeat(5001) } });
  expect(screen.getByText("Najwyżej 5000 znaków")).toBeDefined();
  expect(field().getAttribute("aria-invalid")).toBe("true");
  fireEvent.submit(field().form!);
  expect(posts(calls)).toEqual([]);

  // Spaces around the text are not sent, so they do not count.
  fireEvent.change(field(), { target: { value: ` ${"a".repeat(5000)} ` } });
  expect(screen.queryByText("Najwyżej 5000 znaków")).toBeNull();
  fireEvent.submit(field().form!);
  await heading("Treść pytania 2?");
  expect(posts(calls)).toHaveLength(1);
});

test.each<[string, PublicInterview, string]>([
  ["question_not_current", at(3), "Treść pytania 3?"],
  ["interview_closed", { status: "expired" }, "Ten link wygasł. Poproś placówkę o nowy."],
])("follows the server after %s, for an answer and for the audio", async (code, state, shown) => {
  const answering = await openQuestion();
  await waitFor(() => expect(plays(answering.events)).toHaveLength(1));
  answering.server.state = state;
  answering.server.save = () => apiError(code, 409);
  await answering.user.type(field(), "Tak");
  await answering.user.click(button("Dalej"));
  await heading(shown);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByDisplayValue("Tak")).toBeNull();
  cleanup();
  mock.restore();

  const listening = openLink(at(1));
  listening.server.audio = (id) => {
    if (id !== "q1") return new Response("mp3");
    listening.server.state = state;
    return apiError(code, 409);
  };
  await listening.user.click(await screen.findByRole("button", { name: "Kontynuuj" }));
  await heading(shown);
});

test("goes back to the consent when the server says that nothing has started", async () => {
  const { server, user } = await openQuestion();
  server.state = ready;
  server.save = () => apiError("interview_not_started", 409);
  await user.type(field(), "Tak");
  await user.click(button("Dalej"));

  expect(await screen.findByRole("checkbox")).toBeDefined();
});

test("says that the link does not work once the interview was deleted", async () => {
  const { server, user } = await openQuestion();
  server.read = server.save = () => apiError("not_found", 404);
  await user.type(field(), "Tak");
  await user.click(button("Dalej"));

  await heading("Ten link jest nieprawidłowy. Sprawdź, czy został skopiowany w całości.");
});

test("keeps the newer state when an older reading of it arrives later", async () => {
  const older = Promise.withResolvers<Response>();
  const page = openLink(at(1));
  page.server.audio = (id) => (id === "q1" ? apiError("question_not_current", 409) : new Response("mp3"));
  const next = await screen.findByRole("button", { name: "Kontynuuj" });
  page.server.read = () => older.promise;
  await page.user.click(next);
  await waitFor(() => expect(reads(page.calls)).toHaveLength(2));
  await page.user.type(field(), "Tak");
  await page.user.click(button("Dalej"));
  await heading("Treść pytania 2?");

  older.resolve(json(at(1)));
  await Bun.sleep(20);

  expect(screen.getByRole("heading", { name: "Treść pytania 2?" })).toBeDefined();
});

test("thanks after the last answer and announces it", async () => {
  const { events, pause, user } = await openQuestion(3);
  await waitFor(() => expect(plays(events)).toHaveLength(1));
  await user.type(field(), "Nie");
  pause.mockClear();
  await user.click(button("Dalej"));

  const thanks = await heading("Dziękujemy. Odpowiedzi zostały przekazane.");
  expect(document.activeElement).toBe(thanks);
  expect(pause).toHaveBeenCalled();
  expect(screen.queryByLabelText("Twoja odpowiedź")).toBeNull();
  expect(screen.queryByRole("button", { name: "Dalej" })).toBeNull();
});

test.each<[string, PublicInterview | null, string]>([
  ["a completed", { status: "completed" }, "Dziękujemy. Odpowiedzi zostały przekazane."],
  ["an expired", { status: "expired" }, "Ten link wygasł. Poproś placówkę o nowy."],
  ["a cancelled", { status: "cancelled" }, "Ten wywiad został anulowany. Skontaktuj się z placówką."],
  ["an unknown", null, "Ten link jest nieprawidłowy. Sprawdź, czy został skopiowany w całości."],
])("explains %s link", async (_name, state, message) => {
  const { events } = openLink(state ?? ready, "granted", state ? undefined : () => apiError("not_found", 404));

  await heading(message);
  expect(events).toEqual([]);
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();
});

test("offers another try when the interview cannot be read", async () => {
  const page = openLink(ready, "granted", () => Promise.reject(new TypeError("offline")));

  const retry = await screen.findByRole("button", { name: "Spróbuj ponownie" });
  expect(screen.getByText(NETWORK_ERROR)).toBeDefined();
  expect(screen.queryByRole("navigation")).toBeNull();
  page.server.read = () => json(ready);
  await page.user.click(retry);

  expect(await screen.findByRole("checkbox")).toBeDefined();
});

test.each(["/i", "/i/", "/i/secret/more"])("shows no operator page for the damaged link %s", async (path) => {
  const calls = fakeApi(() => json({}));
  renderApp(path);

  await heading("Ten link jest nieprawidłowy. Sprawdź, czy został skopiowany w całości.");
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(calls).toEqual([]);
});

test("shows no operator navigation on any screen, also on a crash", async () => {
  const { user } = openLink(ready);
  await user.click(await screen.findByRole("checkbox"));
  expect(screen.queryByRole("navigation")).toBeNull();
  await user.click(button("Rozpocznij"));
  await heading("Treść pytania 1?");
  expect(screen.queryByRole("navigation")).toBeNull();
  cleanup();
  mock.restore();

  // React and the router report the crash on the console.
  spyOn(console, "error").mockImplementation(() => {});
  spyOn(console, "warn").mockImplementation(() => {});
  const broken = openLink({ status: "in_progress", questionCount: 3 } as PublicInterview);
  await broken.user.click(await screen.findByRole("button", { name: "Kontynuuj" }));
  expect(await screen.findByText("Coś poszło nie tak. Spróbuj ponownie.")).toBeDefined();
  expect(screen.getByRole("heading", { name: "Wywiad przed wizytą" })).toBeDefined();
  expect(screen.queryByRole("navigation")).toBeNull();
});
