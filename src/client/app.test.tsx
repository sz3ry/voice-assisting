import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { AppRoutes } from "./app";

function render(path: string): string {
  return renderToString(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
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
  ["/patients", "Pacjenci", "Nie ma jeszcze pacjentów"],
  ["/profiles", "Profile pytań", "Nie ma jeszcze profili"],
])("renders the empty state of %s", (path, title, emptyState) => {
  const html = render(path);
  expect(headings(html)).toEqual([title]);
  expect(html).toContain(emptyState);
});

test("renders the not found page for an unknown path", () => {
  expect(headings(render("/nope"))).toEqual(["Nie znaleziono strony"]);
});

test.each([
  ["/patients", ["/patients"]],
  ["/profiles", ["/profiles"]],
  ["/nope", []],
])("marks the navigation link of the current page on %s", (path, current) => {
  expect(currentLinks(render(path))).toEqual(current);
});
