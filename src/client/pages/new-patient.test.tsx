// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, setSystemTime, test } from "bun:test";
import { apiError, fakeApi, json, renderApp } from "../test-app";

afterEach(() => {
  cleanup();
  mock.restore();
  setSystemTime();
});

const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const save = () => screen.getByRole<HTMLButtonElement>("button", { name: "Zapisz pacjenta" });
const path = () => screen.getByTestId("path").textContent;

function fakeSave(reply: () => Response | Promise<Response> = () => json({ id: "p1" }, 201)) {
  return fakeApi(({ method }) => (method === "POST" ? reply() : json({ patients: [] })));
}

test("shows a message at an empty last name and sends nothing", async () => {
  const calls = fakeSave();
  const user = renderApp("/patients/new");

  await user.type(field("Imię"), "Anna");
  await user.type(field("Nazwisko"), "   ");
  await user.click(save());

  expect(field("Nazwisko").getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(field("Nazwisko").getAttribute("aria-describedby")!)?.textContent).toBe(
    "Wpisz nazwisko",
  );
  expect(field("Imię").getAttribute("aria-invalid")).toBe("false");
  expect(document.activeElement).toBe(field("Nazwisko"));
  expect(calls).toEqual([]);
});

test("accepts 80 characters and rejects 81", async () => {
  const calls = fakeSave();
  const user = renderApp("/patients/new");

  fireEvent.change(field("Imię"), { target: { value: "a".repeat(81) } });
  fireEvent.change(field("Nazwisko"), { target: { value: ` ${"b".repeat(80)} ` } });
  await user.click(save());

  expect(screen.getByText("Najwyżej 80 znaków")).toBeDefined();
  expect(field("Nazwisko").getAttribute("aria-invalid")).toBe("false");
  expect(calls).toEqual([]);
});

test("sends a blank birth date as null and returns to the list", async () => {
  const calls = fakeSave();
  const user = renderApp("/patients/new");

  await user.type(field("Imię"), " Anna ");
  await user.type(field("Nazwisko"), "Nowak");
  await user.click(save());

  await waitFor(() => expect(path()).toBe("/patients"));
  expect(calls[0]).toEqual({
    method: "POST",
    path: "/api/patients",
    body: { firstName: "Anna", lastName: "Nowak", birthDate: null },
  });
});

// 23:30 UTC on 27 December is already 28 December in Warsaw.
test.each([
  ["1900-01-01", true],
  ["1899-12-31", false],
  ["2026-12-28", true],
  ["2026-12-29", false],
])("accepts the birth date %s: %p", async (birthDate, accepted) => {
  setSystemTime(new Date("2026-12-27T23:30:00Z"));
  const calls = fakeSave();
  const user = renderApp("/patients/new");

  await user.type(field("Imię"), "Anna");
  await user.type(field("Nazwisko"), "Nowak");
  fireEvent.change(field("Data urodzenia (opcjonalnie)"), { target: { value: birthDate } });
  await user.click(save());

  if (accepted) {
    await waitFor(() => expect(path()).toBe("/patients"));
    expect(calls[0]?.body).toMatchObject({ birthDate });
  } else {
    expect(screen.getByText("Podaj datę od 1.01.1900 do dzisiaj")).toBeDefined();
    expect(calls).toEqual([]);
  }
});

test("disables saving while the request runs and sends it once", async () => {
  const calls = fakeSave(() => new Promise<Response>(() => {}));
  const user = renderApp("/patients/new");

  await user.type(field("Imię"), "Anna");
  await user.type(field("Nazwisko"), "Nowak");
  const form = save().closest("form")!;
  fireEvent.submit(form);
  fireEvent.submit(form);

  await waitFor(() => expect(save().disabled).toBe(true));
  expect(calls).toHaveLength(1);
});

test("keeps the typed values after an unknown error", async () => {
  fakeSave(() => apiError("surprise", 500));
  const user = renderApp("/patients/new");

  await user.type(field("Imię"), "Anna");
  await user.type(field("Nazwisko"), "Nowak");
  await user.click(save());

  await screen.findByText("Coś poszło nie tak. Spróbuj ponownie.");
  expect(field("Imię").value).toBe("Anna");
  expect(field("Nazwisko").value).toBe("Nowak");
  expect(save().disabled).toBe(false);
  expect(path()).toBe("/patients/new");
});

test("does not send a half-typed birth date on Enter", async () => {
  const calls = fakeSave();
  const user = renderApp("/patients/new");
  await user.type(field("Imię"), "Anna");
  await user.type(field("Nazwisko"), "Nowak");
  const birthDate = field("Data urodzenia (opcjonalnie)");
  // A browser reports a half-typed date only here: the value is empty and no event says so.
  let badInput = true;
  Object.defineProperty(birthDate, "validity", { get: () => ({ badInput }) });

  await user.type(birthDate, "{Enter}");
  expect(screen.getByText("Wpisz pełną datę albo wyczyść pole")).toBeDefined();
  expect(document.activeElement).toBe(birthDate);
  expect(calls).toEqual([]);

  badInput = false;
  await user.type(birthDate, "{Enter}");
  await waitFor(() => expect(path()).toBe("/patients"));
  expect(calls[0]?.body).toMatchObject({ birthDate: null });
});
