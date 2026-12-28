// Applied in order and never edited once released: change the schema by appending a migration.
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE patients (
    id TEXT NOT NULL PRIMARY KEY,
    external_id TEXT UNIQUE,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    birth_date TEXT,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE profiles (
    id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE profile_questions (
    id TEXT NOT NULL PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    text TEXT NOT NULL,
    always_ask INTEGER NOT NULL CHECK (always_ask IN (0, 1)),
    UNIQUE (profile_id, position)
  ) STRICT;

  CREATE TABLE interviews (
    id TEXT NOT NULL PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES patients (id) ON DELETE CASCADE,
    profile_name TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL CHECK (
      status IN ('preparing', 'ready', 'in_progress', 'completed', 'preparation_failed', 'expired', 'cancelled')
    ),
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    consent_at TEXT,
    consent_version TEXT,
    started_at TEXT,
    completed_at TEXT
  ) STRICT;

  CREATE UNIQUE INDEX one_active_interview_per_patient ON interviews (patient_id)
    WHERE status IN ('preparing', 'ready', 'in_progress');

  CREATE INDEX interviews_by_patient ON interviews (patient_id, created_at);

  CREATE TABLE interview_questions (
    id TEXT NOT NULL PRIMARY KEY,
    interview_id TEXT NOT NULL REFERENCES interviews (id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    text TEXT NOT NULL,
    always_ask INTEGER NOT NULL CHECK (always_ask IN (0, 1)),
    audio_path TEXT,
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'answered', 'skipped')),
    pending_transcript TEXT,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    skip_quote TEXT,
    skip_source_answer_id TEXT REFERENCES answers (id) ON DELETE SET NULL,
    UNIQUE (interview_id, position),
    -- The source id stays out of this check: SET NULL during a cascade would violate it.
    CHECK ((state = 'skipped') = (skip_quote IS NOT NULL))
  ) STRICT;

  CREATE TABLE answers (
    id TEXT NOT NULL PRIMARY KEY,
    question_id TEXT NOT NULL UNIQUE REFERENCES interview_questions (id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    method TEXT NOT NULL CHECK (method IN ('voice', 'text')),
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE reports (
    interview_id TEXT NOT NULL PRIMARY KEY REFERENCES interviews (id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('pending', 'ready', 'failed')),
    entries_json TEXT,
    model TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;
  `,
];
