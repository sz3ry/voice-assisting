// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";
import type { Profile } from "../../shared/contract";
import { apiError, fakeApi, json, renderApp } from "../test-app";

afterEach(() => {
  cleanup();
  mock.restore();
});

const profile: Profile = {
  id: "a",
  name: "Internista",
  questions: [
    { text: "Pierwsze?", alwaysAsk: false },
    { text: "Drugie?", alwaysAsk: true },
    { text: "Trzecie?", alwaysAsk: false },
  ],
};

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const question = (number: number) => screen.getByLabelText<HTMLTextAreaElement>(`Pytanie ${number}`);
const questions = () => screen.getAllByLabelText<HTMLTextAreaElement>(/^Pytanie \d+$/).map((field) => field.value);
const alwaysAsk = () => screen.getAllByRole("switch", { name: "Zawsze pytaj" }).map((s) => s.getAttribute("aria-checked"));
const nameField = () => screen.getByLabelText<HTMLInputElement>("Nazwa profilu");
const path = () => screen.getByTestId("path").textContent;

function fakeProfiles(profiles: Profile[], save: () => Response = () => json(profile)) {
  let saved = profiles;
  return fakeApi(({ method }) => (method === "GET" ? json({ profiles: saved }) : save()));
}

async function openProfile(profiles: Profile[] = [profile], save?: () => Response) {
  const calls = fakeProfiles(profiles, save);
  const user = renderApp("/profiles/a");
  await screen.findByLabelText("Nazwa profilu");
  return { calls, user };
}

test("edits, adds, moves and removes questions and saves their exact order", async () => {
  const { calls, user } = await openProfile();

  await user.clear(question(1));
  await user.type(question(1), "Zmienione?");
  await user.click(button("Dodaj pytanie"));
  await user.type(question(4), "Czwarte?");
  await user.click(screen.getAllByRole("switch")[3]!);
  await user.click(button("Przesuń pytanie 4 w górę"));
  await user.click(button("Przesuń pytanie 1 w dół"));
  await user.click(button("Usuń pytanie 4"));

  expect(questions()).toEqual(["Drugie?", "Zmienione?", "Czwarte?"]);
  expect(alwaysAsk()).toEqual(["true", "false", "true"]);

  await user.click(button("Zapisz profil"));
  await waitFor(() => expect(path()).toBe("/profiles"));
  expect(calls.find((call) => call.method === "PUT")).toEqual({
    method: "PUT",
    path: "/api/profiles/a",
    body: {
      name: "Internista",
      questions: [
        { text: "Drugie?", alwaysAsk: true },
        { text: "Zmienione?", alwaysAsk: false },
        { text: "Czwarte?", alwaysAsk: true },
      ],
    },
  });
});

test("does not move the first question up or the last one down", async () => {
  await openProfile();

  expect(button("Przesuń pytanie 1 w górę").disabled).toBe(true);
  expect(button("Przesuń pytanie 1 w dół").disabled).toBe(false);
  expect(button("Przesuń pytanie 3 w górę").disabled).toBe(false);
  expect(button("Przesuń pytanie 3 w dół").disabled).toBe(true);
});

test("does not remove the only question", async () => {
  fakeProfiles([]);
  renderApp("/profiles/new");

  expect(button("Usuń pytanie 1").disabled).toBe(true);
});

test("stops adding at 40 questions", async () => {
  const many = Array.from({ length: 39 }, (_, i) => ({ text: `${i}?`, alwaysAsk: false }));
  const { user } = await openProfile([{ ...profile, questions: many }]);

  expect(button("Dodaj pytanie").disabled).toBe(false);
  await user.click(button("Dodaj pytanie"));

  expect(questions()).toHaveLength(40);
  expect(button("Dodaj pytanie").disabled).toBe(true);
});

test("moves keyboard focus to the new question", async () => {
  const { user } = await openProfile();

  button("Dodaj pytanie").focus();
  await user.keyboard("{Enter}");

  expect(document.activeElement).toBe(question(4));
});

test("creates a profile", async () => {
  const calls = fakeProfiles([], () => json(profile, 201));
  const user = renderApp("/profiles/new");

  await user.type(nameField(), " Nowy ");
  await user.type(question(1), "Co boli?");
  await user.click(button("Zapisz profil"));

  await waitFor(() => expect(path()).toBe("/profiles"));
  expect(calls.find((call) => call.method === "POST")).toEqual({
    method: "POST",
    path: "/api/profiles",
    body: { name: "Nowy", questions: [{ text: "Co boli?", alwaysAsk: false }] },
  });
});

test("points at empty fields and sends nothing", async () => {
  const calls = fakeProfiles([]);
  const user = renderApp("/profiles/new");

  await user.click(button("Zapisz profil"));

  expect(screen.getByText("Wpisz nazwę profilu")).toBeDefined();
  expect(screen.getByText("Wpisz treść pytania")).toBeDefined();
  expect(document.activeElement).toBe(nameField());
  expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
});

test("accepts a question of 500 characters and rejects 501", async () => {
  const { calls, user } = await openProfile();

  fireEvent.change(question(1), { target: { value: "a".repeat(500) } });
  fireEvent.change(question(2), { target: { value: "a".repeat(501) } });
  await user.click(button("Zapisz profil"));

  expect(question(1).getAttribute("aria-invalid")).toBe("false");
  expect(question(2).getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("Najwyżej 500 znaków")).toBeDefined();
  expect(document.activeElement).toBe(question(2));
  expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
});

test("shows a taken name at the name field and keeps the text", async () => {
  const { user } = await openProfile([profile], () => apiError("profile_name_taken", 409));

  await user.clear(nameField());
  await user.type(nameField(), "Kardiolog");
  await user.click(button("Zapisz profil"));

  const message = await screen.findByText("Profil o tej nazwie już istnieje");
  expect(nameField().getAttribute("aria-describedby")).toBe(message.id);
  expect(nameField().value).toBe("Kardiolog");
  expect(questions()).toEqual(["Pierwsze?", "Drugie?", "Trzecie?"]);
  expect(path()).toBe("/profiles/a");

  await user.type(nameField(), "!");
  expect(screen.queryByText("Profil o tej nazwie już istnieje")).toBeNull();
});

test("keeps the draft after an unknown error", async () => {
  const { user } = await openProfile([profile], () => apiError("surprise", 500));

  await user.type(question(1), " Dopisek");
  await user.click(button("Zapisz profil"));

  await screen.findByText("Coś poszło nie tak. Spróbuj ponownie.");
  expect(question(1).value).toBe("Pierwsze? Dopisek");
});

test("says that a profile does not exist", async () => {
  fakeProfiles([]);
  renderApp("/profiles/a");

  expect(await screen.findByText("Nie ma takiego profilu")).toBeDefined();
});
