import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  type AnswerInput,
  CONSENT_VERSION,
  type PublicInterview,
  type StartInput,
  type Transcription,
} from "../shared/contract";
import { apiDownload, apiRequest, ApiRequestError } from "./api";

const interviewPath = (token: string) => `/api/public/interviews/${encodeURIComponent(token)}`;
const interviewKey = (token: string) => ["public-interview", token];

/** Above a slow upload of the longest recording plus the 60 s that the server gives the provider. */
const TRANSCRIPTION_TIMEOUT_MS = 180_000;

const OUT_OF_STEP = [
  "interview_closed",
  "interview_not_started",
  "question_not_current",
  "consent_outdated",
  "not_found",
];

/** The server is somewhere else than this page, for example because the link is open in a second tab. */
export function isOutOfStep(error: unknown): boolean {
  return error instanceof ApiRequestError && OUT_OF_STEP.includes(error.code);
}

/** Reads the state again after an error that means the screen shows an old one. */
async function catchUp(client: QueryClient, token: string, error: unknown): Promise<void> {
  if (isOutOfStep(error)) {
    await client.invalidateQueries({ queryKey: interviewKey(token) });
  }
}

export function usePublicInterview(token: string) {
  return useQuery({
    queryKey: interviewKey(token),
    queryFn: () => apiRequest<PublicInterview>(interviewPath(token)),
    refetchOnWindowFocus: false,
  });
}

function useInterviewStep<T>(token: string, send: (input: T) => Promise<PublicInterview>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: async (interview) => {
      // A reading that began earlier would put the old state back.
      await client.cancelQueries({ queryKey: interviewKey(token) });
      client.setQueryData(interviewKey(token), interview);
    },
    onError: (error) => catchUp(client, token, error),
  });
}

export function useStartInterview(token: string) {
  return useInterviewStep<void>(token, () =>
    apiRequest(`${interviewPath(token)}/start`, {
      method: "POST",
      body: { consentVersion: CONSENT_VERSION } satisfies StartInput,
    }),
  );
}

const UNSURE_OUTCOME = ["network_error", "unknown", "internal_error"];

/**
 * Saves the answer to a question. After a failure that does not tell whether the server has the answer,
 * `unsure` holds it. The server keeps the first answer it gets, so then only `resend` may follow: another
 * answer would be dropped in silence.
 */
export function useSaveAnswer(token: string, questionId: string) {
  const { mutate, isPending, error, reset } = useInterviewStep<AnswerInput>(token, (answer) =>
    apiRequest(`${interviewPath(token)}/questions/${questionId}/answer`, { method: "POST", body: answer }),
  );
  const [unsure, setUnsure] = useState<{ answer: AnswerInput; failures: number } | null>(null);
  // `isPending` arrives with the next render, too late to stop a double tap.
  const sending = useRef(false);

  const send = (answer: AnswerInput, onRefused?: (error: ApiRequestError) => void) => {
    if (sending.current) return;
    sending.current = true;
    mutate(answer, {
      onError: (error) => {
        if (error instanceof ApiRequestError && !UNSURE_OUTCOME.includes(error.code)) {
          setUnsure(null);
          onRefused?.(error);
        } else {
          setUnsure((previous) => ({ answer, failures: (previous?.failures ?? 0) + 1 }));
        }
      },
      onSettled: () => {
        sending.current = false;
      },
    });
  };
  return {
    save: (answer: AnswerInput, onRefused?: (error: ApiRequestError) => void) => {
      if (!unsure) send(answer, onRefused);
    },
    resend: (onRefused?: (error: ApiRequestError) => void) => {
      if (unsure) send(unsure.answer, onRefused);
    },
    unsure,
    isPending,
    error,
    clearError: reset,
  };
}

/** Turns a recording into text. The same recording may be sent again. */
export function useTranscribe(token: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ questionId, audio }: { questionId: string; audio: Blob }) =>
      apiRequest<Transcription>(`${interviewPath(token)}/questions/${questionId}/transcriptions`, {
        method: "POST",
        body: audio,
        timeoutMs: TRANSCRIPTION_TIMEOUT_MS,
      }),
    onError: (error) => catchUp(client, token, error),
    // The recording must not stay in memory once the screen is left.
    gcTime: 0,
  });
}

/** The spoken question. Downloaded whole, because iOS plays an address only from a server with range requests. */
export function useQuestionAudio(token: string, questionId: string) {
  const client = useQueryClient();
  return useQuery({
    queryKey: ["question-audio", token, questionId],
    queryFn: async () => {
      try {
        return await apiDownload(`${interviewPath(token)}/questions/${questionId}/audio`);
      } catch (error) {
        void catchUp(client, token, error);
        throw error;
      }
    },
    // New data plays by itself, so it may only arrive once.
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}
