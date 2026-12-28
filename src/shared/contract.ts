export const LIMITS = {
  patientName: 80,
  profileName: 80,
  questionText: 500,
  questions: 40,
  answerText: 5000,
  recordingSeconds: 180,
  recordingBytes: 10_485_760,
} as const;
export const TYPING_AFTER_FAILED_ATTEMPTS = 2;
export const CONSENT_VERSION = "2026-12-draft-1";

export type InterviewStatus =
  | "preparing"
  | "ready"
  | "in_progress"
  | "completed"
  | "preparation_failed"
  | "expired"
  | "cancelled";

export type QuestionInput = { text: string; alwaysAsk: boolean };

export type PatientInput = { firstName: string; lastName: string; birthDate: string | null };

export type InterviewSummary = {
  id: string;
  profileName: string;
  status: InterviewStatus;
  createdAt: string;
  expiresAt: string;
  link: string | null;
  questionCount: number;
  audioCount: number;
  answerCount: number;
};

/** `interviews` are ordered newest first. */
export type Patient = PatientInput & { id: string; interviews: InterviewSummary[] };

export type ProfileInput = { name: string; questions: QuestionInput[] };

/** `questions` are in the order they are asked. */
export type Profile = ProfileInput & { id: string };

export type InterviewInput = { profileName: string; questions: QuestionInput[] };

/** The operator's view. `questions` are in the order they are asked. */
export type InterviewAnswers = {
  patientName: string;
  interview: InterviewSummary;
  questions: { id: string; text: string; answer: { text: string; method: AnswerInput["method"] } | null }[];
};

/** `number` starts at 1. */
export type PublicQuestion = { id: string; number: number; text: string; failedAttempts: number };

/** What the holder of a link sees: no patient data and no interview id. */
export type PublicInterview =
  | { status: "ready"; questionCount: number }
  | { status: "in_progress"; questionCount: number; question: PublicQuestion }
  | { status: "completed" | "expired" | "cancelled" };

export type StartInput = { consentVersion: string };

export type AnswerInput = { method: "voice" | "text"; text: string };

/** An empty `text` means that nothing was heard. */
export type Transcription = { text: string };
