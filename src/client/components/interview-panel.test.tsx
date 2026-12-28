// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { InterviewAnswers, InterviewStatus, InterviewSummary, Patient } from "../../shared/contract";
import { apiError, fakeApi, json, renderApp } from "../test-app";

const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

afterEach(() => {
  cleanup();
  mock.restore();
  // Without a descriptor of its own the object goes back to the one of its prototype.
  if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
  else delete (navigator as { clipboard?: unknown }).clipboard;
});

const link = "http://localhost:3000/i/secret-token";

function interview(status: InterviewStatus, change: Partial<InterviewSummary> = {}): InterviewSummary {
  return {
    id: "i1",
    profileName: "Internista",
    status,
    createdAt: "2026-12-28T10:00:00.000Z",
    expiresAt: "2027-01-04T10:00:00.000Z",
    link: status === "ready" || status === "in_progress" ? link : null,
    questionCount: 7,
    audioCount: status === "preparing" ? 3 : 7,
    answerCount: 0,
    ...change,
  };
}

const patient = (...interviews: InterviewSummary[]): Patient => ({
  id: "p1",
  firstName: "Anna",
  lastName: "Nowak",
  birthDate: null,
  interviews,
});

const answersOf = (interview: InterviewSummary): InterviewAnswers => ({
  patientName: "Anna Nowak",
  interview,
  questions: [{ id: "q1", text: "Co dolega?", answer: { text: "Kaszel", method: "voice" } }],
});

async function openList(...interviews: InterviewSummary[]) {
  const calls = fakeApi(({ method, path }) => {
    if (method !== "GET") return json(interview("cancelled"));
    if (path === "/api/profiles") return json({ profiles: [] });
    if (path.endsWith("/answers")) return json(answersOf(interviews[0]!));
    return json({ patients: [patient(...interviews)] });
  });
  const user = renderApp("/patients");
  await screen.findByText("Anna Nowak");
  return { calls, user };
}

const actions = () =>
  ["Utwórz link", "Kopiuj link", "Spróbuj ponownie", "Anuluj wywiad"].filter(
    (name) => screen.queryByRole("button", { name }) ?? screen.queryByRole("link", { name }),
  );

test.each<[InterviewStatus | "none", string, string[]]>([
  ["none", "Brak wywiadu", ["Utwórz link"]],
  ["preparing", "Przygotowuję głos: 3 z 7", ["Anuluj wywiad"]],
  ["ready", "Link gotowy", ["Kopiuj link", "Anuluj wywiad"]],
  ["in_progress", "W trakcie", ["Kopiuj link", "Anuluj wywiad"]],
  ["preparation_failed", "Nie udało się przygotować głosu", ["Spróbuj ponownie", "Anuluj wywiad"]],
  ["completed", "Ukończony", ["Utwórz link"]],
  ["expired", "Link wygasł", ["Utwórz link"]],
  ["cancelled", "Anulowany", ["Utwórz link"]],
])("shows the status %s and its actions", async (status, badge, expected) => {
  await openList(...(status === "none" ? [] : [interview(status)]));

  expect(screen.getByText(badge).getAttribute("data-slot")).toBe("badge");
  expect(actions()).toEqual(expected);
  expect(document.body.innerHTML).not.toContain("secret-token");
});

test("opens the page of a new interview", async () => {
  const { user } = await openList();

  await user.click(screen.getByRole("link", { name: "Utwórz link" }));

  expect(screen.getByTestId("path").textContent).toBe("/patients/p1/interviews/new");
});

test.each<InterviewStatus>(["ready", "in_progress"])("shows until when a %s link works", async (status) => {
  await openList(interview(status));

  expect(screen.getByText("Ważny do 4.01.2027, 11:00")).toBeDefined();
});

test("copies the exact link and says so", async () => {
  const { user } = await openList(interview("ready"));

  await user.click(screen.getByRole("button", { name: "Kopiuj link" }));

  await screen.findByText("Skopiowano link");
  expect(screen.getByText("Skopiowano link").getAttribute("role")).toBe("status");
  expect(await navigator.clipboard.readText()).toBe(link);
  expect(screen.queryByRole("textbox")).toBeNull();
});

test.each([
  ["refuses", { writeText: () => Promise.reject(new Error("NotAllowedError")) }],
  ["is missing", undefined],
])("shows the link selected when the clipboard %s", async (_case, broken) => {
  const { user } = await openList(interview("ready"));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: broken });

  await user.click(screen.getByRole("button", { name: "Kopiuj link" }));

  const field = await screen.findByLabelText<HTMLInputElement>("Link do wywiadu");
  expect(field.value).toBe(link);
  expect(field.readOnly).toBe(true);
  expect(document.activeElement).toBe(field);
  expect([field.selectionStart, field.selectionEnd]).toEqual([0, link.length]);
  expect(screen.queryByText("Skopiowano link")).toBeNull();
});

test("asks before cancelling", async () => {
  const { calls, user } = await openList(interview("ready"));

  await user.click(screen.getByRole("button", { name: "Anuluj wywiad" }));
  let dialog = screen.getByRole("alertdialog");
  expect(dialog.textContent).toContain("Link do wywiadu przestanie działać.");
  await user.click(within(dialog).getByRole("button", { name: "Wróć" }));
  expect(calls.map((call) => call.method)).toEqual(["GET"]);

  await user.click(screen.getByRole("button", { name: "Anuluj wywiad" }));
  dialog = screen.getByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: "Anuluj wywiad" }));

  await waitFor(() => expect(calls[1]?.path).toBe("/api/interviews/i1/cancel"));
  expect(calls[1]?.method).toBe("POST");
  await waitFor(() => expect(calls).toHaveLength(3));
});

test("retries the voice preparation", async () => {
  const { calls, user } = await openList(interview("preparation_failed"));

  await user.click(screen.getByRole("button", { name: "Spróbuj ponownie" }));

  await waitFor(() => expect(calls).toHaveLength(3));
  expect(calls[1]).toEqual({ method: "POST", path: "/api/interviews/i1/retry-audio", body: undefined });
});

test("says why the retry was refused", async () => {
  fakeApi(({ method }) =>
    method === "GET"
      ? json({ patients: [patient(interview("preparation_failed"))] })
      : apiError("invalid_interview_status", 409),
  );
  const user = renderApp("/patients");

  await user.click(await screen.findByRole("button", { name: "Spróbuj ponownie" }));

  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe("Stan wywiadu nie pozwala teraz na tę operację."),
  );
});

test("keeps earlier interviews closed until asked", async () => {
  const { user } = await openList(
    interview("ready"),
    interview("expired", { id: "i0", profileName: "Stomatolog", createdAt: "2026-12-01T23:30:00.000Z" }),
  );

  const summary = screen.getByText("Wcześniejsze wywiady");
  const details = summary.closest("details")!;
  expect(details.open).toBe(false);
  await user.click(summary);

  expect(details.open).toBe(true);
  expect(within(details).getByRole("listitem").textContent).toBe("2.12.2026 · Stomatolog · Link wygasł");
});

test("has no section of earlier interviews for the first one", async () => {
  await openList(interview("ready"));

  expect(screen.queryByText("Wcześniejsze wywiady")).toBeNull();
});

test.each<InterviewStatus>(["preparing", "ready", "in_progress"])(
  "shows an older %s interview before a newer one that is over",
  async (status) => {
    await openList(
      interview("preparation_failed", { id: "i2", profileName: "Stomatolog", createdAt: "2026-12-28T11:00:00.000Z" }),
      interview(status),
      interview("expired", { id: "i0", profileName: "Kardiolog", createdAt: "2026-12-01T10:00:00.000Z" }),
    );

    expect(document.querySelector('[data-slot="badge"]')!.textContent).toBe(
      { preparing: "Przygotowuję głos: 3 z 7", ready: "Link gotowy", in_progress: "W trakcie" }[status as "ready"],
    );
    expect(actions()).toContain("Anuluj wywiad");
    const earlier = screen.getByText("Wcześniejsze wywiady").closest("details")!;
    expect([...earlier.querySelectorAll("li")].map((item) => item.textContent)).toEqual([
      "28.12.2026 · Stomatolog · Nie udało się przygotować głosu",
      "1.12.2026 · Kardiolog · Link wygasł",
    ]);
  },
);

test("sends one retry for two quick taps", async () => {
  const pending = Promise.withResolvers<Response>();
  const calls = fakeApi(({ method }) =>
    method === "GET" ? json({ patients: [patient(interview("preparation_failed"))] }) : pending.promise,
  );
  renderApp("/patients");

  const button = await screen.findByRole("button", { name: "Spróbuj ponownie" });
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(button).toHaveProperty("disabled", true));

  expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  pending.resolve(json(interview("preparing")));
  await waitFor(() => expect(button).toHaveProperty("disabled", false));
});

test("can retry again after a cancel overlapped with a retry", async () => {
  const pending = Promise.withResolvers<Response>();
  const calls = fakeApi(({ method, path }) => {
    if (method === "GET") return json({ patients: [patient(interview("preparation_failed"))] });
    return path.endsWith("/cancel") ? apiError("surprise", 500) : pending.promise.then((answer) => answer.clone());
  });
  const user = renderApp("/patients");
  const retries = () => calls.filter((call) => call.path.endsWith("/retry-audio"));

  await user.click(await screen.findByRole("button", { name: "Spróbuj ponownie" }));
  await user.click(screen.getByRole("button", { name: "Anuluj wywiad" }));
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Anuluj wywiad" }));
  await screen.findByRole("alert");
  await act(async () => pending.resolve(apiError("surprise", 500)));
  expect(retries()).toHaveLength(1);

  await user.click(screen.getByRole("button", { name: "Spróbuj ponownie" }));

  expect(retries()).toHaveLength(2);
});

/** Holds back the 2 s timers, so that a test decides when they fire. */
function holdPolling() {
  const { setInterval: start, clearInterval: stop } = globalThis;
  const held = new Map<unknown, () => void>();
  spyOn(globalThis, "setInterval").mockImplementation(((callback: () => void, ms?: number) => {
    if (ms !== 2000) return start(callback, ms);
    const id = {};
    held.set(id, callback);
    return id;
  }) as unknown as typeof setInterval);
  spyOn(globalThis, "clearInterval").mockImplementation(((id: never) => {
    if (!held.delete(id)) stop(id);
  }) as typeof clearInterval);
  return held;
}

test("refetches every 2 s only while some interview is preparing", async () => {
  const timers = holdPolling();
  let current = interview("preparing");
  const calls = fakeApi(() => json({ patients: [patient(current)] }));
  renderApp("/patients");
  await screen.findByText("Przygotowuję głos: 3 z 7");
  expect(calls).toHaveLength(1);
  expect(timers.size).toBe(1);

  current = interview("ready");
  for (const tick of [...timers.values()]) tick();

  await screen.findByText("Link gotowy");
  expect(calls).toHaveLength(2);
  expect(timers.size).toBe(0);
});

const answersLink = () => screen.queryByRole<HTMLAnchorElement>("link", { name: "Odpowiedzi" });

test.each<InterviewStatus>(["in_progress", "completed", "expired", "cancelled"])(
  "links to the answers of a %s interview once there is one",
  async (status) => {
    const { user } = await openList(interview(status, { answerCount: 1 }));

    // Each card keeps one main action.
    expect(answersLink()!.getAttribute("data-variant")).toBe("outline");
    await user.click(answersLink()!);

    expect(screen.getByTestId("path").textContent).toBe("/interviews/i1/report");
    expect(await screen.findByText("Kaszel")).toBeDefined();
  },
);

test.each<InterviewStatus>(["preparing", "ready", "completed"])(
  "has no link to the answers of a %s interview without any",
  async (status) => {
    await openList(interview(status), interview("expired", { id: "i0" }));

    expect(screen.queryByRole("link", { name: /^Odpowiedzi/ })).toBeNull();
  },
);

test("links to the answers of earlier interviews under names that tell them apart", async () => {
  const earlier = (id: string, createdAt: string) => interview("expired", { id, createdAt, answerCount: 2 });
  const { user } = await openList(
    interview("ready"),
    earlier("i2", "2026-12-01T10:00:00.000Z"),
    earlier("i0", "2026-12-01T09:00:00.000Z"),
    interview("cancelled", { id: "i3", createdAt: "2026-11-01T10:00:00.000Z" }),
  );
  await user.click(screen.getByText("Wcześniejsze wywiady"));

  const links = screen.getAllByRole("link", { name: /^Odpowiedzi/ });
  expect(links.map((item) => [item.textContent, item.getAttribute("aria-label"), item.getAttribute("href")])).toEqual([
    ["Odpowiedzi", "Odpowiedzi: wywiad z 1.12.2026, 11:00, Internista", "/interviews/i2/report"],
    ["Odpowiedzi", "Odpowiedzi: wywiad z 1.12.2026, 10:00, Internista", "/interviews/i0/report"],
  ]);
  expect(links[0]!.className).toContain("min-h-11");
});
