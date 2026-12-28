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
  `
  INSERT INTO profiles (id, name, created_at, updated_at) VALUES
    ('00000000-0000-4000-8000-000100000000', 'Stomatolog', '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
    ('00000000-0000-4000-8000-000200000000', 'Internista', '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z');

  INSERT INTO profile_questions (id, profile_id, position, text, always_ask) VALUES
    ('00000000-0000-4000-8000-000100000001', '00000000-0000-4000-8000-000100000000', 0, 'Proszę opowiedzieć, z jakim problemem zgłasza się Pani lub Pan do dentysty.', 0),
    ('00000000-0000-4000-8000-000100000002', '00000000-0000-4000-8000-000100000000', 1, 'Od kiedy trwa ten problem i co go nasila, na przykład zimno, ciepło albo gryzienie?', 0),
    ('00000000-0000-4000-8000-000100000003', '00000000-0000-4000-8000-000100000000', 2, 'Proszę wymienić alergie, zwłaszcza na leki, środki znieczulające i lateks. Jeśli nie ma żadnych, proszę to powiedzieć.', 1),
    ('00000000-0000-4000-8000-000100000004', '00000000-0000-4000-8000-000100000000', 3, 'Jakie leki są przyjmowane na stałe? Proszę podać też leki rozrzedzające krew.', 1),
    ('00000000-0000-4000-8000-000100000005', '00000000-0000-4000-8000-000100000000', 4, 'Jakie choroby przewlekłe zostały rozpoznane, na przykład choroby serca albo cukrzyca?', 1),
    ('00000000-0000-4000-8000-000100000006', '00000000-0000-4000-8000-000100000000', 5, 'Czy po wcześniejszym leczeniu zębów lub znieczuleniu wystąpiły jakieś problemy?', 0),
    ('00000000-0000-4000-8000-000100000007', '00000000-0000-4000-8000-000100000000', 6, 'Jeśli to pytanie Pani dotyczy: czy jest Pani w ciąży lub karmi piersią?', 1),
    ('00000000-0000-4000-8000-000200000001', '00000000-0000-4000-8000-000200000000', 0, 'Proszę opowiedzieć, co jest powodem wizyty.', 0),
    ('00000000-0000-4000-8000-000200000002', '00000000-0000-4000-8000-000200000000', 1, 'Od kiedy trwają objawy i jak się zmieniają?', 0),
    ('00000000-0000-4000-8000-000200000003', '00000000-0000-4000-8000-000200000000', 2, 'Jakie inne objawy wystąpiły, na przykład gorączka, kaszel, duszność albo ból?', 0),
    ('00000000-0000-4000-8000-000200000004', '00000000-0000-4000-8000-000200000000', 3, 'Jakie choroby przewlekłe zostały rozpoznane?', 1),
    ('00000000-0000-4000-8000-000200000005', '00000000-0000-4000-8000-000200000000', 4, 'Jakie leki są przyjmowane i w jakich dawkach?', 1),
    ('00000000-0000-4000-8000-000200000006', '00000000-0000-4000-8000-000200000000', 5, 'Proszę wymienić alergie, zwłaszcza na leki. Jeśli nie ma żadnych, proszę to powiedzieć.', 1),
    ('00000000-0000-4000-8000-000200000007', '00000000-0000-4000-8000-000200000000', 6, 'Jakie operacje lub pobyty w szpitalu miały miejsce w przeszłości?', 0),
    ('00000000-0000-4000-8000-000200000008', '00000000-0000-4000-8000-000200000000', 7, 'Jakie poważne choroby występują w najbliższej rodzinie?', 0),
    ('00000000-0000-4000-8000-000200000009', '00000000-0000-4000-8000-000200000000', 8, 'Jak często pali Pani lub Pan papierosy i pije alkohol?', 0);
  `,
];
