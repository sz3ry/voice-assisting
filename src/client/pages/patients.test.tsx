// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { Patient } from "../../shared/contract";
import { createQueryClient } from "../api";
import { apiError, fakeApi, json, refetchAll, renderApp, renderWithRouter } from "../test-app";

afterEach(() => {
  cleanup();
  mock.restore();
});

const patient: Patient = { id: "p1", firstName: "Anna", lastName: "Nowak", birthDate: "1980-03-07", interviews: [] };

test("shows that the list is loading", () => {
  fakeApi(() => new Promise<Response>(() => {}));
  renderApp("/patients");

  expect(screen.getByRole("status").textContent).toBe("Wczytywanie…");
});

test("offers another try after a failure", async () => {
  let failing = true;
  fakeApi(() => (failing ? apiError("oops", 500) : json({ patients: [patient] })));
  const user = renderApp("/patients");

  await screen.findByText("Coś poszło nie tak. Spróbuj ponownie.");
  failing = false;
  await user.click(screen.getByRole("button", { name: "Spróbuj ponownie" }));

  expect(await screen.findByText("Anna Nowak")).toBeDefined();
});

test("shows the empty state with a way to add a patient", async () => {
  fakeApi(() => json({ patients: [] }));
  const user = renderApp("/patients");

  await screen.findByText("Nie ma jeszcze pacjentów");
  await user.click(screen.getByRole("link", { name: "Dodaj pacjenta" }));

  expect(screen.getByTestId("path").textContent).toBe("/patients/new");
});

test("lists patients with their birth date", async () => {
  fakeApi(() =>
    json({ patients: [patient, { ...patient, id: "p2", firstName: "Jan", birthDate: null }] }),
  );
  renderApp("/patients");

  await screen.findByText("Anna Nowak");
  const items = screen.getAllByRole("listitem").filter((item) => item.textContent?.includes("Nowak"));
  expect(items.map((item) => item.querySelector("p")!.parentElement!.textContent)).toEqual([
    "Anna Nowak7.03.1980",
    "Jan Nowak",
  ]);
});

test("asks before deleting and sends nothing on cancel", async () => {
  const calls = fakeApi(() => json({ patients: [patient] }));
  const user = renderApp("/patients");

  await user.click(await screen.findByRole("button", { name: "Usuń pacjenta: Anna Nowak" }));
  const dialog = screen.getByRole("alertdialog");
  expect(within(dialog).getByRole("heading").textContent).toBe("Usunąć pacjenta Anna Nowak?");
  expect(dialog.textContent).toContain("Wywiady i odpowiedzi tego pacjenta zostaną usunięte na stałe.");
  await user.click(within(dialog).getByRole("button", { name: "Anuluj" }));

  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(calls.map((call) => call.method)).toEqual(["GET"]);
});

test("deletes the patient after confirmation", async () => {
  let patients = [patient];
  const calls = fakeApi(({ method }) => {
    if (method === "GET") return json({ patients });
    patients = [];
    return new Response(null, { status: 204 });
  });
  const user = renderApp("/patients");

  await user.click(await screen.findByRole("button", { name: "Usuń pacjenta: Anna Nowak" }));
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Usuń pacjenta" }));

  await screen.findByText("Nie ma jeszcze pacjentów");
  expect(calls[1]).toEqual({ method: "DELETE", path: "/api/patients/p1", body: undefined });
});

test("says why a patient could not be deleted", async () => {
  fakeApi(({ method }) =>
    method === "GET" ? json({ patients: [patient] }) : Promise.reject(new TypeError("offline")),
  );
  const user = renderApp("/patients");

  await user.click(await screen.findByRole("button", { name: "Usuń pacjenta: Anna Nowak" }));
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Usuń pacjenta" }));

  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe("Brak połączenia z serwerem. Spróbuj ponownie."),
  );
  expect(screen.getByText("Anna Nowak")).toBeDefined();
});

test("keeps the list and shows one notice when refetches fail", async () => {
  let failing = false;
  fakeApi(() => (failing ? apiError("surprise", 500) : json({ patients: [patient] })));
  const client = createQueryClient();
  const { user } = renderWithRouter("/patients", client);
  await screen.findByText("Anna Nowak");
  expect(screen.queryByRole("alert")).toBeNull();

  failing = true;
  for (let i = 0; i < 2; i++) {
    await refetchAll(client);
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([
      "Nie udało się odświeżyć listy. Dane mogą być nieaktualne.",
    ]);
    expect(screen.getByText("Anna Nowak")).toBeDefined();
  }

  failing = false;
  await user.click(screen.getByRole("button", { name: "Spróbuj ponownie" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(screen.queryByRole("button", { name: "Spróbuj ponownie" })).toBeNull();
});

test("shows a Polish page after a crash", async () => {
  spyOn(console, "error").mockImplementation(() => {});
  fakeApi(() => json({ patients: [{}] }));
  renderApp("/patients");

  expect(await screen.findByRole("heading", { name: "Wywiad przed wizytą" })).toBeDefined();
  expect(screen.getByText("Coś poszło nie tak. Spróbuj ponownie.")).toBeDefined();
});
