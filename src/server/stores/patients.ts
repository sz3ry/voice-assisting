import type { Database } from "bun:sqlite";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { InterviewStatus, InterviewSummary, Patient, PatientInput } from "../../shared/contract";
import { logError } from "../log";

type PatientRow = PatientInput & { id: string };

type InterviewRow = Omit<InterviewSummary, "link"> & { patientId: string; token: string };

const LINKED_STATUSES: readonly InterviewStatus[] = ["ready", "in_progress"];

const collator = new Intl.Collator("pl");

export function listPatients(db: Database, publicBaseUrl: string): Patient[] {
  const interviews = db
    .query<InterviewRow, []>(
      `SELECT i.id, i.patient_id AS patientId, i.profile_name AS profileName, i.token, i.status,
         i.created_at AS createdAt, i.expires_at AS expiresAt,
         COUNT(q.id) AS questionCount, COUNT(q.audio_path) AS audioCount
       FROM interviews i LEFT JOIN interview_questions q ON q.interview_id = i.id
       GROUP BY i.id
       ORDER BY i.created_at DESC, i.rowid DESC`,
    )
    .all();

  const summaries = new Map<string, InterviewSummary[]>();
  for (const { patientId, token, ...interview } of interviews) {
    const link = LINKED_STATUSES.includes(interview.status) ? `${publicBaseUrl}/i/${token}` : null;
    const list = summaries.get(patientId) ?? [];
    list.push({ ...interview, link });
    summaries.set(patientId, list);
  }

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
        await rm(join(audioDir, interview.id), { recursive: true, force: true });
      } catch (error) {
        logError(error);
      }
    }),
  );
  // Without this the deleted data stays readable in the WAL file.
  db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  return true;
}
