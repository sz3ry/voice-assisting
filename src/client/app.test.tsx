import { QueryClientProvider } from "@tanstack/react-query";
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { createMemoryRouter, RouterProvider } from "react-router";
import { createQueryClient } from "./api";
import { routes } from "./app";

function render(path: string): string {
  return renderToString(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
    </QueryClientProvider>,
  );
}

function headings(html: string): string[] {
  return [...html.matchAll(/<h1[^>]*>([^<]*)<\/h1>/g)].map((match) => match[1]!);
}

function currentLinks(html: string): string[] {
  return [...html.matchAll(/<a [^>]*>/g)]
    .map((match) => match[0])
    .filter((link) => link.includes('aria-current="page"'))
    .map((link) => /href="([^"]*)"/.exec(link)![1]!);
}

test.each([
  ["/patients", "Pacjenci"],
  ["/patients/new", "Nowy pacjent"],
  ["/patients/some-id/interviews/new", "Nowy wywiad"],
  ["/profiles", "Profile pytań"],
  ["/profiles/new", "Nowy profil"],
  ["/profiles/some-id", "Edycja profilu"],
])("renders the title of %s", (path, title) => {
  expect(headings(render(path))).toEqual([title]);
});

test("renders the not found page for an unknown path", () => {
  expect(headings(render("/nope"))).toEqual(["Nie znaleziono strony"]);
});

test.each([
  ["/patients", ["/patients"]],
  ["/patients/new", ["/patients"]],
  ["/interviews/some-id/report", ["/patients"]],
  ["/profiles", ["/profiles"]],
  ["/profiles/new", ["/profiles"]],
  ["/nope", []],
])("marks the navigation link of the current page on %s", (path, current) => {
  expect(currentLinks(render(path))).toEqual(current);
});

test("keeps the token of a patient's link out of the referrer sent to other sites", async () => {
  const html = await Bun.file(new URL("./index.html", import.meta.url)).text();
  expect(html).toContain('<meta name="referrer" content="same-origin" />');
});
