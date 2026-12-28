/** Test helpers for the patient's page. Import only from tests. */
import { screen } from "@testing-library/react";
import { spyOn } from "bun:test";
import type { PublicInterview } from "../shared/contract";
import { type ApiCall, fakeApi, fakeClock, fakeMediaRecorder, fakeMicrophone, json, renderApp } from "./test-app";

export const API = "/api/public/interviews/secret";
export const NO_MICROPHONE =
  "Mikrofon jest niedostępny. Wpisz odpowiedź albo zezwól na mikrofon w ustawieniach przeglądarki.";
export const MICROPHONE_BUSY = "Mikrofon jest teraz zajęty lub nie działa. Spróbuj ponownie.";
export const UNSURE = "Nie wiemy, czy odpowiedź została zapisana. Wyślij ją ponownie.";
export const NETWORK_ERROR = "Brak połączenia z serwerem. Spróbuj ponownie.";

export const ready: PublicInterview = { status: "ready", questionCount: 3 };
export const at = (number: number): PublicInterview => ({
  status: "in_progress",
  questionCount: 3,
  question: { id: `q${number}`, number, text: `Treść pytania ${number}?`, failedAttempts: 0 },
});

/** Has spaces around it and a line break, because it must come back to the server unchanged. */
export const TRANSCRIPT = " Od wczoraj boli mnie głowa.\nBiorę ibuprofen. ";

type Answer = () => Response | Promise<Response>;

/**
 * Opens the link. `server.state` is what the server answers; a test may change it or replace an answer.
 * `firstRead` replaces the answer that the page opens with.
 */
export function openLink(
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
    transcribe: (() => json({ text: TRANSCRIPT })) as (audio: Blob) => Response | Promise<Response>,
    play: async () => {},
    /** Holds back the answer to the microphone prompt. */
    prompt: async () => {},
  };

  const { getUserMedia, tracks } = fakeMicrophone(microphone);
  const ask = getUserMedia.getMockImplementation()!;
  getUserMedia.mockImplementation(async (constraints) => {
    events.push("microphone");
    await server.prompt();
    return ask(constraints);
  });
  const recorder = fakeMediaRecorder();
  const clock = fakeClock();

  spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    events.push(this.src.startsWith("data:") ? "unlock" : `play ${this.src}`);
    return server.play();
  });
  const pause = spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {
    events.push("pause");
  });
  let urls = 0;
  spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++urls}`);
  const revoke = spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

  const calls = fakeApi((call) => {
    if (call.path === API) return server.read();
    events.push(`${call.method} ${call.path.slice(API.length)}`);
    if (call.path.endsWith("/audio")) return server.audio(call.path.split("/").at(-2)!);
    if (call.path.endsWith("/transcriptions")) return server.transcribe(call.body as Blob);
    return call.path.endsWith("/start") ? server.start() : server.save();
  });
  const testUser = renderApp("/i/secret");
  const user = {
    ...testUser,
    // The page takes two quick taps for one, so the clock moves on before each.
    click: (element: Element) => {
      clock.advance(0.5);
      return testUser.click(element);
    },
  };
  return { calls, clock, events, getUserMedia, pause, recorder, revoke, server, tracks, user };
}

export const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
export const field = () => screen.getByLabelText<HTMLTextAreaElement>("Twoja odpowiedź");
export const heading = (name: string) => screen.findByRole("heading", { name });
export const posts = (calls: ApiCall[]) => calls.filter(({ method }) => method === "POST");
export const reads = (calls: ApiCall[]) => calls.filter(({ path }) => path === API);
export const plays = (events: string[]) => events.filter((event) => event.startsWith("play"));

/** Continues a started interview and waits for its question. */
export async function openQuestion(number = 1, microphone?: "granted" | "refused" | "missing") {
  const page = openLink(at(number), microphone);
  await page.user.click(await screen.findByRole("button", { name: "Kontynuuj" }));
  await heading(`Treść pytania ${number}?`);
  return page;
}
