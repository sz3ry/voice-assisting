// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";
import type { InterviewStatus, InterviewSummary, Patient } from "../../shared/contract";
import { apiError, fakeApi, json, renderApp } from "../test-app";

afterEach(() => {
  cleanup();
  mock.restore();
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

async function openList(...interviews: InterviewSummary[]) {
  const calls = fakeApi(({ method, path }) => {
    if (method !== "GET") return json(interview("cancelled"));
    return path === "/api/profiles" ? json({ profiles: [] }) : json({ patients: [patient(...interviews)] });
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
])("shows the link selected when the clipboard %s", async (_case, clipboard) => {
  const { user } = await openList(interview("ready"));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });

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

test("refetches every 2 s only while some interview is preparing", async () => {
  let current = interview("preparing");
  const calls = fakeApi(() => json({ patients: [patient(current)] }));
  renderApp("/patients");
  await screen.findByText("Przygotowuję głos: 3 z 7");

  await Bun.sleep(1500);
  expect(calls).toHaveLength(1);
  current = interview("ready");
  await screen.findByText("Link gotowy", undefined, { timeout: 1500 });
  expect(calls).toHaveLength(2);

  await Bun.sleep(2500);
  expect(calls).toHaveLength(2);
}, 10_000);
