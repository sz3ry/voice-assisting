import type { Database } from "bun:sqlite";
import type { Patient, PatientInput } from "../../shared/contract";
import { removeInterviewAudio } from "../audio";
import { logError } from "../log";
import { interviewsByPatient } from "./interviews";

type PatientRow = PatientInput & { id: string };

const collator = new Intl.Collator("pl");

export function listPatients(db: Database, publicBaseUrl: string): Patient[] {
  const summaries = interviewsByPatient(db, publicBaseUrl);

  return db
    .query<PatientRow, []>(
      "SELECT id, first_name AS firstName, last_name AS lastName, birth_date AS birthDate FROM patients",
    )
    .all()
    .sort((a, b) => collator.compare(a.lastName, b.lastName) || collator.compare(a.firstName, b.firstName))
    .map((patient) => ({ ...patient, interviews: summaries.get(patient.id) ?? [] }));
}

export function createPatient(db: Database, input: PatientInput, now: Date): Patient {
  const { firstName, lastName, birthDate } = input;
  const id = crypto.randomUUID();
  db.run(
    "INSERT INTO patients (id, first_name, last_name, birth_date, created_at) VALUES (?, ?, ?, ?, ?)",
    [id, firstName, lastName, birthDate, now.toISOString()],
  );
  return { id, firstName, lastName, birthDate, interviews: [] };
}

/** Returns false when there is no such patient. */
export async function deletePatient(db: Database, audioDir: string, id: string): Promise<boolean> {
  // Read before the delete, which removes the interview rows by cascade.
  const interviews = db.query<{ id: string }, [string]>("SELECT id FROM interviews WHERE patient_id = ?").all(id);
  if (db.run("DELETE FROM patients WHERE id = ?", [id]).changes === 0) return false;

  await Promise.all(
    interviews.map(async (interview) => {
      try {
        await removeInterviewAudio(audioDir, interview.id);
      } catch (error) {
        // The database no longer knows the id, and whoever removes the folder by hand needs it.
        logError(error, interview.id);
      }
    }),
  );
  // Without this the deleted data stays readable in the WAL file.
  const checkpoint = db.query<{ busy: number }, []>("PRAGMA wal_checkpoint(TRUNCATE)").get();
  if (checkpoint?.busy) console.error("WalCheckpointBusy");
  return true;
}
