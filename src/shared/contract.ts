export const LIMITS = { patientName: 80, profileName: 80, questionText: 500, questions: 40 } as const;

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
};

/** `interviews` are ordered newest first. */
export type Patient = PatientInput & { id: string; interviews: InterviewSummary[] };

export type ProfileInput = { name: string; questions: QuestionInput[] };

/** `questions` are in the order they are asked. */
export type Profile = ProfileInput & { id: string };

export type InterviewInput = { profileName: string; questions: QuestionInput[] };
