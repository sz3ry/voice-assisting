import { expect, test } from "bun:test";
import { t } from "./i18n";

test.each([
  [1, "1 pytanie"],
  [2, "2 pytania"],
  [5, "5 pytań"],
  [12, "12 pytań"],
  [22, "22 pytania"],
])("uses the Polish plural form for %i", (count, expected) => {
  expect(t("questions.count", { count })).toBe(expected);
});

test("keeps the document title in pl.json, not in index.html", async () => {
  const html = await Bun.file(new URL("./index.html", import.meta.url)).text();
  expect([...html.matchAll(/<title>(.*?)<\/title>/gs)].map((match) => match[1])).toEqual([""]);
  expect(t("app.title")).toBe("Wywiad przed wizytą");
});
