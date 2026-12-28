export const LIMITS = { patientName: 80 } as const;

export type InterviewStatus =
  | "preparing"
  | "ready"
  | "in_progress"
  | "completed"
  | "preparation_failed"
  | "expired"
  | "cancelled";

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
