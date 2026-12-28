// @vitest-environment happy-dom
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { InterviewAnswers, InterviewStatus } from "../../shared/contract";
import { createQueryClient } from "../api";
import { apiError, fakeApi, json, refetchAll, renderApp } from "../test-app";

afterEach(() => {
  cleanup();
  mock.restore();
});

function answers(status: InterviewStatus = "in_progress"): InterviewAnswers {
  return {
    patientName: "Anna Nowak",
    interview: {
      id: "i1",
      profileName: "Internista",
      status,
      createdAt: "2026-12-28T10:00:00.000Z",
      expiresAt: "2027-01-04T10:00:00.000Z",
      link: null,
      questionCount: 3,
      audioCount: 3,
      answerCount: 2,
    },
    questions: [
      { id: "q1", text: "Co dolega?", answer: { text: "Kaszel\n<b>od wczoraj</b>", method: "voice" } },
      { id: "q2", text: "Jakie leki?", answer: { text: "Żadne", method: "text" } },
      { id: "q3", text: "Czy są alergie?", answer: null },
    ],
  };
}

async function openAnswers(data = answers()) {
  const calls = fakeApi(({ path }) => json(path === "/api/patients" ? { patients: [] } : data));
  const user = renderApp("/interviews/i1/report");
  await screen.findByText("Anna Nowak");
  return { calls, user };
}

const path = () => screen.getByTestId("path").textContent;

test("shows the patient, the status, the profile and every question with its answer", async () => {
  const { calls } = await openAnswers();

  expect(calls.map((call) => call.path)).toEqual(["/api/interviews/i1/answers"]);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Odpowiedzi");
  expect(screen.getByText("W trakcie").getAttribute("data-slot")).toBe("badge");
  expect(screen.getByText("Internista")).toBeDefined();
  const items = screen.getAllByRole("listitem").filter((item) => item.querySelector("h2"));
  expect(items.map((item) => [...item.querySelectorAll("h2, p")].map((part) => part.textContent))).toEqual([
    ["Co dolega?", "Kaszel\n<b>od wczoraj</b>"],
    ["Jakie leki?", "Żadne", "Odpowiedź wpisana"],
    ["Czy są alergie?", "Brak odpowiedzi"],
  ]);
});

test("shows an answer as plain text that wraps and keeps its line breaks", async () => {
  await openAnswers();

  const text = screen.getByText(/od wczoraj/);
  expect(text.children).toHaveLength(0);
  expect(text.className).toContain("whitespace-pre-wrap");
  expect(text.className).toContain("wrap-anywhere");
});

test("goes back to the patients", async () => {
  const { user } = await openAnswers();

  await user.click(screen.getByRole("link", { name: "Wróć do pacjentów" }));

  expect(path()).toBe("/patients");
});

test("shows loading, then offers another try after a failure", async () => {
  let reply = apiError("surprise", 500);
  const first = Promise.withResolvers<Response>();
  let calls = 0;
  fakeApi(() => (calls++ === 0 ? first.promise : reply));
  const user = renderApp("/interviews/i1/report");
  expect(screen.getByRole("status").textContent).toBe("Wczytywanie…");
  first.resolve(apiError("surprise", 500));

  const retry = await screen.findByRole("button", { name: "Spróbuj ponownie" });
  reply = json(answers());
  await user.click(retry);

  expect(await screen.findByText("Anna Nowak")).toBeDefined();
});

test("says that an interview does not exist", async () => {
  fakeApi(() => apiError("not_found", 404));
  renderApp("/interviews/i1/report");

  expect(await screen.findByText("Nie ma takiego wywiadu")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Spróbuj ponownie" })).toBeNull();
  expect(screen.getByRole("link", { name: "Wróć do pacjentów" })).toBeDefined();
});

test("drops the answers of an interview that was deleted meanwhile", async () => {
  let reply = () => json(answers());
  fakeApi(() => reply());
  const client = createQueryClient();
  renderApp("/interviews/i1/report", client);
  await screen.findByText("Anna Nowak");

  reply = () => apiError("not_found", 404);
  await refetchAll(client);

  expect(screen.getByText("Nie ma takiego wywiadu")).toBeDefined();
  expect(screen.queryByText("Anna Nowak")).toBeNull();
});

test("keeps the answers and says so when a refetch fails", async () => {
  let reply = () => json(answers());
  fakeApi(() => reply());
  const client = createQueryClient();
  renderApp("/interviews/i1/report", client);
  await screen.findByText("Anna Nowak");

  reply = () => apiError("surprise", 500);
  await refetchAll(client);

  expect(screen.getByText("Anna Nowak")).toBeDefined();
  expect(screen.getByRole("alert").textContent).toBe("Nie udało się odświeżyć danych. Mogą być nieaktualne.");
});

/** Holds back the 10 s timers, so that a test decides when they fire. */
function holdPolling() {
  const { setInterval: start, clearInterval: stop } = globalThis;
  const held = new Map<unknown, () => void>();
  spyOn(globalThis, "setInterval").mockImplementation(((callback: () => void, ms?: number) => {
    if (ms !== 10_000) return start(callback, ms);
    const id = {};
    held.set(id, callback);
    return id;
  }) as unknown as typeof setInterval);
  spyOn(globalThis, "clearInterval").mockImplementation(((id: never) => {
    if (!held.delete(id)) stop(id);
  }) as typeof clearInterval);
  return held;
}

test("refetches every 10 s until the interview is over", async () => {
  const timers = holdPolling();
  let data = answers();
  const calls = fakeApi(() => json(data));
  renderApp("/interviews/i1/report");
  await screen.findByText("W trakcie");
  expect(timers.size).toBe(1);

  data = answers("completed");
  for (const tick of [...timers.values()]) tick();

  await screen.findByText("Ukończony");
  expect(calls).toHaveLength(2);
  expect(timers.size).toBe(0);
});

test("goes on refetching after a network error and stops once the interview is gone", async () => {
  const timers = holdPolling();
  const tick = () => act(async () => [...timers.values()].forEach((run) => run()));
  let reply = () => Promise.resolve(json(answers()));
  const calls = fakeApi(() => reply());
  renderApp("/interviews/i1/report");
  await screen.findByText("Anna Nowak");

  reply = () => Promise.reject(new TypeError("offline"));
  await tick();
  await screen.findByRole("alert");
  expect(timers.size).toBe(1);
  await tick();
  await waitFor(() => expect(calls).toHaveLength(3));
  expect(timers.size).toBe(1);

  reply = () => Promise.resolve(apiError("not_found", 404));
  await tick();
  await screen.findByText("Nie ma takiego wywiadu");
  expect(calls).toHaveLength(4);
  expect(timers.size).toBe(0);
});
