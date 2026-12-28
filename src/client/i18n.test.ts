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
