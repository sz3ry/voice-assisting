import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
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

/** Safe to repeat: the server keeps the first answer to a question. */
export function useSaveAnswer(token: string, questionId: string) {
  const { mutate, isPending, error } = useInterviewStep<AnswerInput>(token, (answer) =>
    apiRequest(`${interviewPath(token)}/questions/${questionId}/answer`, { method: "POST", body: answer }),
  );
  // `isPending` arrives with the next render, too late to stop a double tap.
  const sending = useRef(false);

  const save = (answer: AnswerInput, onError?: (error: Error) => void) => {
    if (sending.current) return;
    sending.current = true;
    mutate(answer, {
      onError,
      onSettled: () => {
        sending.current = false;
      },
    });
  };
  return { save, isPending, error };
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
