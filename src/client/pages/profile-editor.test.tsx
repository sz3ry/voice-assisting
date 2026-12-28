// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";
import type { Profile } from "../../shared/contract";
import { createQueryClient } from "../api";
import { apiError, fakeApi, json, refetchAll, renderApp } from "../test-app";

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
  return fakeApi(({ method }) => (method === "GET" ? json({ profiles: saved, patients: [] }) : save()));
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
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Usuń pytanie" }));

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

const asked = () => screen.queryByRole("alertdialog");
const answer = (name: string) => within(screen.getByRole("alertdialog")).getByRole("button", { name });

/** A cache as it is after an earlier visit to the profiles. */
function oldCache(profiles: Profile[]) {
  const client = createQueryClient();
  client.setQueryData(["profiles"], profiles);
  return client;
}

const withQuestions = (count: number): Profile => ({
  ...profile,
  questions: Array.from({ length: count }, (_, i) => ({ text: `${i}?`, alwaysAsk: false })),
});

test("edits the current questions, not those of an old cache", async () => {
  const answered = Promise.withResolvers<Response>();
  fakeApi(() => answered.promise);
  renderApp("/profiles/a", oldCache([withQuestions(7)]));

  expect(screen.getByRole("status").textContent).toBe("Wczytywanie…");
  expect(screen.queryByLabelText("Pytanie 1")).toBeNull();
  answered.resolve(json({ profiles: [withQuestions(8)] }));

  await screen.findByLabelText("Pytanie 1");
  expect(questions()).toHaveLength(8);
});

test("offers another try instead of old questions when they cannot be refreshed", async () => {
  let failing = true;
  fakeApi(() => (failing ? apiError("surprise", 500) : json({ profiles: [withQuestions(8)] })));
  const user = renderApp("/profiles/a", oldCache([withQuestions(7)]));

  const retry = await screen.findByRole("button", { name: "Spróbuj ponownie" });
  expect(screen.queryByLabelText("Pytanie 1")).toBeNull();
  failing = false;
  await user.click(retry);

  await screen.findByLabelText("Pytanie 1");
  expect(questions()).toHaveLength(8);
});

test.each([
  ["with other questions", () => json({ profiles: [withQuestions(8)] })],
  ["without the profile", () => json({ profiles: [] })],
  ["that fails", () => apiError("surprise", 500)],
])("keeps the draft during a refetch %s", async (_name, refetched) => {
  let reply = () => json({ profiles: [profile] });
  const calls = fakeApi(() => reply());
  const client = createQueryClient();
  const user = renderApp("/profiles/a", client);
  await user.type(await screen.findByLabelText("Pytanie 1"), " Dopisek");
  const field = question(1);

  reply = refetched;
  await refetchAll(client);

  expect(calls).toHaveLength(2);
  expect(question(1)).toBe(field);
  expect(questions()).toEqual(["Pierwsze? Dopisek", "Drugie?", "Trzecie?"]);
});

test("asks before leaving with changes and keeps them on refusal", async () => {
  const { user } = await openProfile();
  await user.type(question(1), " Dopisek");

  await user.click(screen.getByRole("link", { name: "Pacjenci" }));
  expect(within(asked()!).getByRole("heading").textContent).toBe("Porzucić zmiany?");
  expect(asked()!.textContent).toContain("Niezapisane zmiany w pytaniach zostaną utracone.");
  await user.click(answer("Wróć do edycji"));

  expect(asked()).toBeNull();
  expect(path()).toBe("/profiles/a");
  expect(question(1).value).toBe("Pierwsze? Dopisek");
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("link", { name: "Pacjenci" })));

  await user.click(screen.getByRole("link", { name: "Pacjenci" }));
  await user.click(answer("Porzuć zmiany"));

  await waitFor(() => expect(path()).toBe("/patients"));
  expect(asked()).toBeNull();
});

test("asks before the back button drops changes", async () => {
  fakeProfiles([profile]);
  const user = renderApp(["/profiles", "/profiles/a"]);
  await user.type(await screen.findByLabelText("Nazwa profilu"), " 2");

  await user.click(screen.getByTestId("back"));
  await screen.findByRole("alertdialog");
  await user.click(answer("Wróć do edycji"));
  expect(path()).toBe("/profiles/a");
  expect(nameField().value).toBe("Internista 2");

  await user.click(screen.getByTestId("back"));
  await screen.findByRole("alertdialog");
  await user.click(answer("Porzuć zmiany"));
  await waitFor(() => expect(path()).toBe("/profiles"));
  expect(asked()).toBeNull();
});

test("does not ask when a change was undone", async () => {
  const { user } = await openProfile();
  await user.type(question(1), "!{Backspace}");
  await user.click(button("Dodaj pytanie"));
  await user.click(button("Usuń pytanie 4"));

  await user.click(screen.getByRole("link", { name: "Anuluj" }));

  expect(asked()).toBeNull();
  await waitFor(() => expect(path()).toBe("/profiles"));
});

test("asks again about changes that could not be saved", async () => {
  const { user } = await openProfile([profile], () => apiError("surprise", 500));
  await user.type(question(1), " Dopisek");
  await user.click(button("Zapisz profil"));
  await screen.findByText("Coś poszło nie tak. Spróbuj ponownie.");

  await user.click(screen.getByRole("link", { name: "Anuluj" }));

  expect(asked()).not.toBeNull();
});

/** Whether the browser would ask before a reload or closing the tab. */
function warnsOnUnload() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

test("warns before a reload only while there are unsaved changes", async () => {
  const { user } = await openProfile();
  expect(warnsOnUnload()).toBe(false);

  await user.type(question(1), "!");
  expect(warnsOnUnload()).toBe(true);
  await user.type(question(1), "{Backspace}");
  expect(warnsOnUnload()).toBe(false);

  await user.type(question(1), "!");
  await user.click(button("Zapisz profil"));
  await waitFor(() => expect(path()).toBe("/profiles"));
  expect(asked()).toBeNull();
  expect(warnsOnUnload()).toBe(false);
});

test("asks before removing a question with text", async () => {
  const { user } = await openProfile();

  await user.click(button("Usuń pytanie 3"));
  expect(within(asked()!).getByRole("heading").textContent).toBe("Usunąć pytanie 3?");
  await user.click(answer("Anuluj"));
  expect(questions()).toHaveLength(3);

  await user.click(button("Usuń pytanie 3"));
  await user.click(answer("Usuń pytanie"));
  expect(questions()).toEqual(["Pierwsze?", "Drugie?"]);
});

test("removes a blank question at once", async () => {
  const { user } = await openProfile();
  await user.clear(question(2));
  await user.type(question(2), "  ");

  await user.click(button("Usuń pytanie 2"));

  expect(asked()).toBeNull();
  expect(questions()).toEqual(["Pierwsze?", "Trzecie?"]);
});

test.each([
  [1, 1, "Drugie?"],
  [2, 2, "Trzecie?"],
  [3, 2, "Drugie?"],
])("moves the focus after removing question %i to question %i", async (removed, focused, text) => {
  const { user } = await openProfile();

  await user.click(button(`Usuń pytanie ${removed}`));
  await user.click(answer("Usuń pytanie"));

  // Longer than the dialog needs to give the focus back.
  await act(() => Bun.sleep(20));
  expect(document.activeElement).toBe(question(focused));
  expect(question(focused).value).toBe(text);
});

test("keeps the focus on an arrow of the moved question", async () => {
  await openProfile();
  const press = (name: string) => {
    button(name).focus();
    fireEvent.click(button(name));
  };

  press("Przesuń pytanie 3 w górę");
  expect(document.activeElement).toBe(button("Przesuń pytanie 2 w górę"));
  press("Przesuń pytanie 2 w górę");
  expect(document.activeElement).toBe(button("Przesuń pytanie 1 w dół"));
  press("Przesuń pytanie 1 w dół");
  press("Przesuń pytanie 2 w dół");
  expect(document.activeElement).toBe(button("Przesuń pytanie 3 w górę"));
  expect(questions()).toEqual(["Pierwsze?", "Drugie?", "Trzecie?"]);
});

test("shows that it is loading while the first load is repeated", async () => {
  const retried = Promise.withResolvers<Response>();
  const calls = fakeApi(() => (calls.length === 1 ? apiError("surprise", 500) : retried.promise));
  const user = renderApp("/profiles/a");

  await user.click(await screen.findByRole("button", { name: "Spróbuj ponownie" }));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Wczytywanie…"));
  expect(screen.queryByText("Nie ma takiego profilu")).toBeNull();
  expect(calls).toHaveLength(2);

  retried.resolve(json({ profiles: [profile] }));
  expect((await screen.findByLabelText<HTMLInputElement>("Nazwa profilu")).value).toBe("Internista");
});

test("does not ask once the profile is saved, although the list is still refreshing", async () => {
  let saved = false;
  const calls = fakeApi(({ method, path }) => {
    if (method === "PUT") {
      saved = true;
      return json(profile);
    }
    if (path === "/api/patients") return json({ patients: [] });
    return saved ? new Promise<Response>(() => {}) : json({ profiles: [profile] });
  });
  const user = renderApp("/profiles/a");
  await user.type(await screen.findByLabelText("Pytanie 1"), " Dopisek");
  await user.click(button("Zapisz profil"));
  await waitFor(() => expect(calls).toHaveLength(3));
  expect(path()).toBe("/profiles/a");
  expect(warnsOnUnload()).toBe(false);

  await user.click(screen.getByRole("link", { name: "Pacjenci" }));

  expect(asked()).toBeNull();
  await waitFor(() => expect(path()).toBe("/patients"));
});

test("can close the question that was open when the save succeeded", async () => {
  const answered = Promise.withResolvers<Response>();
  const calls = fakeApi(({ method }) => {
    if (method === "PUT") return answered.promise;
    return calls.length > 2 ? new Promise<Response>(() => {}) : json({ profiles: [profile] });
  });
  const user = renderApp("/profiles/a");
  await user.type(await screen.findByLabelText("Pytanie 1"), " Dopisek");
  await user.click(button("Zapisz profil"));
  await user.click(screen.getByRole("link", { name: "Pacjenci" }));
  expect(asked()).not.toBeNull();
  answered.resolve(json(profile));
  await waitFor(() => expect(calls).toHaveLength(3));

  await user.click(answer("Wróć do edycji"));

  expect(asked()).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("link", { name: "Pacjenci" })));
});
