// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";
import type { InterviewSummary, Patient, Profile } from "../../shared/contract";
import { apiError, fakeApi, json, renderApp } from "../test-app";

afterEach(() => {
  cleanup();
  mock.restore();
});

const patient: Patient = { id: "p1", firstName: "Anna", lastName: "Nowak", birthDate: null, interviews: [] };

const profiles: Profile[] = [
  {
    id: "a",
    name: "Internista",
    questions: [
      { text: "Co boli?", alwaysAsk: false },
      { text: "Od kiedy?", alwaysAsk: true },
    ],
  },
  { id: "b", name: "Stomatolog", questions: [{ text: "Który ząb?", alwaysAsk: false }] },
];

const created: InterviewSummary = {
  id: "i1",
  profileName: "Internista",
  status: "preparing",
  createdAt: "2026-12-28T10:00:00.000Z",
  expiresAt: "2027-01-04T10:00:00.000Z",
  link: null,
  questionCount: 2,
  audioCount: 0,
};

const select = () => screen.getByLabelText<HTMLSelectElement>("Profil pytań");
const questions = () => screen.queryAllByLabelText<HTMLTextAreaElement>(/^Pytanie \d+$/).map((field) => field.value);
const question = (number: number) => screen.getByLabelText<HTMLTextAreaElement>(`Pytanie ${number}`);
const createButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Utwórz link" });
const path = () => screen.getByTestId("path").textContent;

async function openPage({
  list = profiles,
  create = () => json(created, 201) as Response | Promise<Response>,
} = {}) {
  const calls = fakeApi(({ method, path }) => {
    if (method !== "GET") return create();
    return path === "/api/profiles" ? json({ profiles: list }) : json({ patients: [patient] });
  });
  const user = renderApp("/patients/p1/interviews/new");
  await screen.findByText("Pacjent: Anna Nowak");
  return { calls, user };
}

const writes = (calls: { method: string }[]) => calls.filter((call) => call.method !== "GET");

test("loads the questions of the chosen profile", async () => {
  const { user } = await openPage();
  await screen.findByLabelText("Profil pytań");
  expect(questions()).toEqual([]);

  await user.selectOptions(select(), "a");

  expect(questions()).toEqual(["Co boli?", "Od kiedy?"]);
});

test("sends the edited questions to the interview and never changes the profile", async () => {
  const { calls, user } = await openPage();
  await user.selectOptions(await screen.findByLabelText("Profil pytań"), "a");

  await user.clear(question(1));
  await user.type(question(1), " Gdzie boli? ");
  await user.click(createButton());

  await waitFor(() => expect(path()).toBe("/patients"));
  expect<unknown>(writes(calls)).toEqual([
    {
      method: "POST",
      path: "/api/patients/p1/interviews",
      body: {
        profileName: "Internista",
        questions: [
          { text: "Gdzie boli?", alwaysAsk: false },
          { text: "Od kiedy?", alwaysAsk: true },
        ],
      },
    },
  ]);
});

test("switches the profile at once when nothing was edited", async () => {
  const { user } = await openPage();
  await user.selectOptions(await screen.findByLabelText("Profil pytań"), "a");

  await user.selectOptions(select(), "b");

  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(questions()).toEqual(["Który ząb?"]);
});

test("asks before dropping edited questions and keeps them on refusal", async () => {
  const { user } = await openPage();
  await user.selectOptions(await screen.findByLabelText("Profil pytań"), "a");
  await user.type(question(1), " Mocno?");

  await user.selectOptions(select(), "b");
  const dialog = screen.getByRole("alertdialog");
  expect(within(dialog).getByRole("heading").textContent).toBe("Zmienić profil?");
  expect(dialog.textContent).toContain("Zmiany w pytaniach zostaną utracone.");
  await user.click(within(dialog).getByRole("button", { name: "Anuluj" }));

  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(select().value).toBe("a");
  expect(questions()).toEqual(["Co boli? Mocno?", "Od kiedy?"]);
  await waitFor(() => expect(document.activeElement).toBe(select()));

  await user.selectOptions(select(), "b");
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Zmień profil" }));

  expect(select().value).toBe("b");
  expect(questions()).toEqual(["Który ząb?"]);
});

test("sends one request for two quick taps", async () => {
  const pending = Promise.withResolvers<Response>();
  const { calls, user } = await openPage({ create: () => pending.promise });
  await user.selectOptions(await screen.findByLabelText("Profil pytań"), "a");

  const button = createButton();
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(createButton().disabled).toBe(true));

  expect(writes(calls)).toHaveLength(1);
  // Switching now would drop the answer of the request.
  expect(select().disabled).toBe(true);
  pending.resolve(json(created, 201));
  await waitFor(() => expect(path()).toBe("/patients"));
  expect(writes(calls)).toHaveLength(1);
});

test("says that the patient already has an active interview", async () => {
  const { user } = await openPage({ create: () => apiError("active_interview_exists", 409) });
  await user.selectOptions(await screen.findByLabelText("Profil pytań"), "a");

  await user.click(createButton());

  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Ten pacjent ma już aktywny wywiad"));
  expect(path()).toBe("/patients/p1/interviews/new");
});

test("points at an empty question and sends nothing", async () => {
  const { calls, user } = await openPage();
  await user.selectOptions(await screen.findByLabelText("Profil pytań"), "a");
  await user.clear(question(2));

  await user.click(createButton());

  expect(screen.getByText("Wpisz treść pytania")).toBeDefined();
  expect(document.activeElement).toBe(question(2));
  expect(writes(calls)).toEqual([]);
});

test("leads to a new profile when there is none", async () => {
  const { user } = await openPage({ list: [] });

  await user.click(await screen.findByRole("link", { name: "Dodaj profil" }));

  expect(path()).toBe("/profiles/new");
});

test("says that a patient does not exist", async () => {
  fakeApi(({ path }) => (path === "/api/profiles" ? json({ profiles }) : json({ patients: [] })));
  renderApp("/patients/p1/interviews/new");

  expect(await screen.findByText("Nie ma takiego pacjenta")).toBeDefined();
});
