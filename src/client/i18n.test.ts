import { expect, test } from "bun:test";
import { CONSENT_VERSION } from "../shared/contract";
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

test("changes the consent text only together with its version", () => {
  // After a change of the text, raise CONSENT_VERSION first and then update both values here.
  expect({
    version: CONSENT_VERSION,
    sha256: new Bun.CryptoHasher("sha256").update(t("patient.consent")).digest("hex"),
  }).toEqual({
    version: "2026-12-draft-1",
    sha256: "163d95bcbb6fdcde658c00d05dc9418dfab1c002b36df9b90ce5428622d9f977",
  });
});
