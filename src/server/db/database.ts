import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { MIGRATIONS } from "./migrations";

export function openDatabase(path: string): Database {
  // The mode applies only to folders created here; an existing folder keeps its own.
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new Database(path, { create: true, strict: true });
  // The timeout comes first so that switching to WAL already waits for a lock.
  db.run("PRAGMA busy_timeout = 5000");
  db.run("PRAGMA journal_mode = WAL");
  // Overwrites deleted rows, so that removed patient data does not stay in the file.
  db.run("PRAGMA secure_delete = ON");
  migrate(db);
  return db;
}

// PRAGMA user_version counts the migrations already applied.
// Leaves foreign key enforcement on, also when it throws. Must not be called inside a transaction.
export function migrate(db: Database, migrations: readonly string[] = MIGRATIONS): void {
  const { user_version: version } = db.query<{ user_version: number }, []>("PRAGMA user_version").get()!;

  // Off so that rebuilding a table does not cascade into its children when the old one is dropped.
  // SQLite ignores this pragma inside a transaction, so it cannot be part of a migration.
  db.run("PRAGMA foreign_keys = OFF");
  try {
    if (version > migrations.length) {
      throw new Error(
        `Database schema version ${version} is newer than the supported version ${migrations.length}`,
      );
    }

    for (const [index, sql] of migrations.entries()) {
      if (index < version) continue;
      db.transaction(() => {
        db.run(sql);
        if (db.query("PRAGMA foreign_key_check").get()) {
          throw new Error(`Migration ${index + 1} breaks a foreign key`);
        }
        db.run(`PRAGMA user_version = ${index + 1}`);
      })();
    }
  } finally {
    db.run("PRAGMA foreign_keys = ON");
  }
}
