import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../db/database";
import { deleteProfile, listProfiles } from "./profiles";

const ask = (text: string) => ({ text, alwaysAsk: true });
const skippable = (text: string) => ({ text, alwaysAsk: false });

const SAMPLES = [
  {
    name: "Internista",
    questions: [
      skippable("Proszę opowiedzieć, co jest powodem wizyty."),
      skippable("Od kiedy trwają objawy i jak się zmieniają?"),
      skippable("Jakie inne objawy wystąpiły, na przykład gorączka, kaszel, duszność albo ból?"),
      ask("Jakie choroby przewlekłe zostały rozpoznane?"),
      ask("Jakie leki są przyjmowane i w jakich dawkach?"),
      ask("Proszę wymienić alergie, zwłaszcza na leki. Jeśli nie ma żadnych, proszę to powiedzieć."),
      skippable("Jakie operacje lub pobyty w szpitalu miały miejsce w przeszłości?"),
      skippable("Jakie poważne choroby występują w najbliższej rodzinie?"),
      skippable("Jak często pali Pani lub Pan papierosy i pije alkohol?"),
    ],
  },
  {
    name: "Stomatolog",
    questions: [
      skippable("Proszę opowiedzieć, z jakim problemem zgłasza się Pani lub Pan do dentysty."),
      skippable("Od kiedy trwa ten problem i co go nasila, na przykład zimno, ciepło albo gryzienie?"),
      ask(
        "Proszę wymienić alergie, zwłaszcza na leki, środki znieczulające i lateks. Jeśli nie ma żadnych, proszę to powiedzieć.",
      ),
      ask("Jakie leki są przyjmowane na stałe? Proszę podać też leki rozrzedzające krew."),
      ask("Jakie choroby przewlekłe zostały rozpoznane, na przykład choroby serca albo cukrzyca?"),
      skippable("Czy po wcześniejszym leczeniu zębów lub znieczuleniu wystąpiły jakieś problemy?"),
      ask("Jeśli to pytanie Pani dotyczy: czy jest Pani w ciąży lub karmi piersią?"),
    ],
  },
];

test("a new database has exactly the two sample profiles", () => {
  const db = openDatabase(":memory:");

  expect(listProfiles(db).map(({ id, ...profile }) => profile)).toStrictEqual(SAMPLES);
  expect(db.query("SELECT DISTINCT created_at, updated_at FROM profiles").all()).toEqual([
    { created_at: "2026-12-28T00:00:00.000Z", updated_at: "2026-12-28T00:00:00.000Z" },
  ]);
  expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 2 });
  db.close();
});

test("a deleted sample profile does not come back after reopening", () => {
  const folder = mkdtempSync(join(tmpdir(), "profiles-"));
  const path = join(folder, "app.sqlite");
  try {
    let db = openDatabase(path);
    const [first, second] = listProfiles(db);
    expect(deleteProfile(db, first!.id)).toBe(true);
    db.close();

    db = openDatabase(path);

    expect(listProfiles(db)).toStrictEqual([second!]);
    db.close();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
