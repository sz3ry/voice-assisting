import { QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type {
  InterviewAnswers,
  InterviewInput,
  InterviewStatus,
  InterviewSummary,
  Patient,
  PatientInput,
  Profile,
  ProfileInput,
} from "../shared/contract";
import { t } from "./i18n";

export class ApiRequestError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

const REQUEST_TIMEOUT_MS = 30_000;

type RequestInput = { method?: string; body?: unknown; timeoutMs?: number };

/**
 * Reads the whole answer, whatever its status. A `Blob` is sent as it is, anything else as JSON.
 * Always ends: after `timeoutMs`, which covers the reading too, it fails like a lost connection.
 */
async function send(
  path: string,
  { method, body, timeoutMs = REQUEST_TIMEOUT_MS }: RequestInput,
): Promise<{ response: Response; content: Blob }> {
  const raw = body instanceof Blob;
  const controller = new AbortController();
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    controller.abort();
    late.reject(new ApiRequestError("network_error"));
  }, timeoutMs);

  const exchange = async () => {
    const response = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { "content-type": raw ? body.type : "application/json" },
      body: body === undefined || raw ? body : JSON.stringify(body),
      signal: controller.signal,
    });
    return { response, content: await response.blob() };
  };
  try {
    return await Promise.race([exchange(), late.promise]);
  } catch {
    throw new ApiRequestError("network_error");
  } finally {
    clearTimeout(timer);
  }
}

async function readJson(content: Blob): Promise<unknown> {
  try {
    return JSON.parse(await content.text());
  } catch {
    throw new ApiRequestError("unknown");
  }
}

function refusal(body: unknown): ApiRequestError {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return new ApiRequestError(typeof code === "string" ? code : "unknown");
}

export async function apiRequest<T>(path: string, init: RequestInput = {}): Promise<T> {
  const { response, content } = await send(path, init);
  if (response.status === 204) return undefined as T;

  const body = await readJson(content);
  if (!response.ok) throw refusal(body);
  return body as T;
}

/** For an answer that is a file. Errors are the same as those of `apiRequest`. */
export async function apiDownload(path: string): Promise<Blob> {
  const { response, content } = await send(path, {});
  if (!response.ok) throw refusal(await readJson(content));
  return content;
}

export function isNotFound(error: unknown): boolean {
  return error instanceof ApiRequestError && error.code === "not_found";
}

const errorKeys = {
  invalid_json: "errors.invalid_json",
  invalid_request: "errors.invalid_request",
  cross_site_request: "errors.cross_site_request",
  not_found: "errors.not_found",
  profile_name_taken: "errors.profile_name_taken",
  active_interview_exists: "errors.active_interview_exists",
  invalid_interview_status: "errors.invalid_interview_status",
  payload_too_large: "errors.payload_too_large",
  network_error: "errors.network_error",
  interview_closed: "errors.interview_closed",
  interview_not_started: "errors.interview_not_started",
  question_not_current: "errors.question_not_current",
  consent_outdated: "errors.consent_outdated",
  transcript_changed: "errors.transcript_changed",
  transcription_in_progress: "errors.transcription_in_progress",
  transcription_failed: "errors.transcription_failed",
  unsupported_audio: "errors.unsupported_audio",
} as const;

export function errorMessage(error: unknown): string {
  const code = error instanceof ApiRequestError ? error.code : "";
  return t(Object.hasOwn(errorKeys, code) ? errorKeys[code as keyof typeof errorKeys] : "errors.unknown");
}

export function createQueryClient(): QueryClient {
  // "always": without a connection a request fails with a message instead of waiting in silence.
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, networkMode: "always" },
      mutations: { networkMode: "always" },
    },
  });
}

/** Whether the data comes from a successful request made since the page opened, not from an earlier visit. */
export function isFresh(query: { isFetchedAfterMount: boolean; isSuccess: boolean }): boolean {
  // `isFetchedAfterMount` alone also counts failed requests.
  return query.isSuccess && query.isFetchedAfterMount;
}

/** Keeps the first value that is there. A form stays on what it was opened with, whatever later refetches bring. */
export function useFirst<T>(value: T | undefined): T | undefined {
  const [first, setFirst] = useState(value);
  if (first === undefined && value !== undefined) setFirst(value);
  return first ?? value;
}

const patientsKey = ["patients"];
const profilesKey = ["profiles"];

const PREPARING_REFETCH_MS = 2000;
// Answers arrive as the patient gives them.
const ANSWERING_REFETCH_MS = 10_000;

export function patientsRefetchInterval(patients: Patient[] | undefined): number | false {
  const some = (...statuses: InterviewStatus[]) =>
    patients?.some(({ interviews }) => interviews.some(({ status }) => statuses.includes(status)));
  if (some("preparing")) return PREPARING_REFETCH_MS;
  return some("ready", "in_progress") ? ANSWERING_REFETCH_MS : false;
}

const OVER: readonly InterviewStatus[] = ["completed", "expired", "cancelled"];

/** Whether an interview is over: nothing about it changes any more. */
export function isOver(status: InterviewStatus): boolean {
  return OVER.includes(status);
}

export function answersRefetchInterval(data: InterviewAnswers | undefined): number | false {
  return data && !isOver(data.interview.status) ? ANSWERING_REFETCH_MS : false;
}

export function usePatients() {
  return useQuery({
    queryKey: patientsKey,
    queryFn: async () => (await apiRequest<{ patients: Patient[] }>("/api/patients")).patients,
    refetchInterval: ({ state }) => patientsRefetchInterval(state.data),
  });
}

export function useAnswers(id: string) {
  return useQuery({
    queryKey: ["interviews", id, "answers"],
    queryFn: () => apiRequest<InterviewAnswers>(`/api/interviews/${id}/answers`),
    // An interview that is gone does not come back; any other failure may pass.
    refetchInterval: ({ state }) => !isNotFound(state.error) && answersRefetchInterval(state.data),
  });
}

export function useCreatePatient() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: PatientInput) => apiRequest<Patient>("/api/patients", { method: "POST", body: input }),
    onSuccess: () => client.invalidateQueries({ queryKey: patientsKey }),
  });
}

export function useDeletePatient() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiRequest<void>(`/api/patients/${id}`, { method: "DELETE" }),
    // Also after a failure: the patient may already be gone.
    onSettled: () => client.invalidateQueries({ queryKey: patientsKey }),
  });
}

export function useProfiles() {
  return useQuery({
    queryKey: profilesKey,
    queryFn: async () => (await apiRequest<{ profiles: Profile[] }>("/api/profiles")).profiles,
  });
}

/**
 * Creates a profile when there is no `id`, otherwise replaces that profile.
 * `onSaved` runs at once, while the mutation itself also waits for the refreshed list.
 */
export function useSaveProfile(onSaved: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: ProfileInput }) =>
      apiRequest<Profile>(id ? `/api/profiles/${id}` : "/api/profiles", {
        method: id ? "PUT" : "POST",
        body: input,
      }),
    onSuccess: () => {
      onSaved();
      return client.invalidateQueries({ queryKey: profilesKey });
    },
  });
}

export function useDeleteProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiRequest<void>(`/api/profiles/${id}`, { method: "DELETE" }),
    onSettled: () => client.invalidateQueries({ queryKey: profilesKey }),
  });
}

/** `onCreated` runs at once, while the mutation itself also waits for the refreshed list. */
export function useCreateInterview(onCreated: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ patientId, input }: { patientId: string; input: InterviewInput }) =>
      apiRequest<InterviewSummary>(`/api/patients/${patientId}/interviews`, { method: "POST", body: input }),
    onSuccess: onCreated,
    // Also after a failure: an interview may exist that the list does not show yet.
    onSettled: () => client.invalidateQueries({ queryKey: patientsKey }),
  });
}

function useInterviewAction(action: "cancel" | "retry-audio") {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiRequest<InterviewSummary>(`/api/interviews/${id}/${action}`, { method: "POST" }),
    onSettled: () => client.invalidateQueries({ queryKey: patientsKey }),
  });
}

export function useCancelInterview() {
  return useInterviewAction("cancel");
}

export function useRetryAudio() {
  return useInterviewAction("retry-audio");
}
