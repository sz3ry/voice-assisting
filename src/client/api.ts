import { QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type {
  InterviewInput,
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

export async function apiRequest<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(path, {
      method: init.method,
      headers: init.body === undefined ? undefined : { "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    text = await response.text();
  } catch {
    throw new ApiRequestError("network_error");
  }

  if (response.status === 204) return undefined as T;

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new ApiRequestError("unknown");
  }
  if (!response.ok) {
    const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
    throw new ApiRequestError(typeof code === "string" ? code : "unknown");
  }
  return body as T;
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

export function usePatients() {
  return useQuery({
    queryKey: patientsKey,
    queryFn: async () => (await apiRequest<{ patients: Patient[] }>("/api/patients")).patients,
    // Only the preparation of the voice moves on its own.
    refetchInterval: ({ state }) =>
      state.data?.some((patient) => patient.interviews.some((interview) => interview.status === "preparing"))
        ? PREPARING_REFETCH_MS
        : false,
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
