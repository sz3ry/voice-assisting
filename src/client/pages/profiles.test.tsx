// @vitest-environment happy-dom
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";
import type { Profile } from "../../shared/contract";
import { apiError, fakeApi, json, renderApp } from "../test-app";

afterEach(() => {
  cleanup();
  mock.restore();
});

const question = (text: string) => ({ text, alwaysAsk: false });
const profile: Profile = { id: "a", name: "Internista", questions: [question("Jeden?")] };

test("lists profiles with the number of questions", async () => {
  fakeApi(() =>
    json({
      profiles: [profile, { id: "b", name: "Kardiolog", questions: Array.from({ length: 5 }, () => question("?")) }],
    }),
  );
  const user = renderApp("/profiles");

  const first = await screen.findByRole("link", { name: /Internista/ });
  expect(first.textContent).toBe("Internista1 pytanie");
  expect(screen.getByRole("link", { name: /Kardiolog/ }).textContent).toBe("Kardiolog5 pytań");
  await user.click(first);

  expect(screen.getByTestId("path").textContent).toBe("/profiles/a");
});

test("shows the empty state with a way to add a profile", async () => {
  fakeApi(() => json({ profiles: [] }));
  const user = renderApp("/profiles");

  await screen.findByText("Nie ma jeszcze profili");
  await user.click(screen.getByRole("link", { name: "Dodaj profil" }));

  expect(screen.getByTestId("path").textContent).toBe("/profiles/new");
});

test("offers another try after a failure", async () => {
  fakeApi(() => apiError("surprise", 500));
  renderApp("/profiles");

  expect(await screen.findByRole("button", { name: "Spróbuj ponownie" })).toBeDefined();
});

test("asks before deleting a profile, naming it", async () => {
  let profiles = [profile];
  const calls = fakeApi(({ method }) => {
    if (method === "GET") return json({ profiles });
    profiles = [];
    return new Response(null, { status: 204 });
  });
  const user = renderApp("/profiles");
  const remove = () => screen.getByRole("button", { name: "Usuń profil: Internista" });

  await screen.findByText("Internista");
  await user.click(remove());
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Anuluj" }));
  expect(calls).toHaveLength(1);

  await user.click(remove());
  const dialog = screen.getByRole("alertdialog");
  expect(within(dialog).getByRole("heading").textContent).toBe("Usunąć profil Internista?");
  await user.click(within(dialog).getByRole("button", { name: "Usuń profil" }));

  await screen.findByText("Nie ma jeszcze profili");
  expect(calls[1]).toMatchObject({ method: "DELETE", path: "/api/profiles/a" });
});
