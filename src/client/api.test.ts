import { afterEach, expect, mock, test } from "bun:test";
import type { InterviewAnswers, InterviewStatus, Patient } from "../shared/contract";
import {
  answersRefetchInterval,
  apiDownload,
  apiRequest,
  ApiRequestError,
  errorMessage,
  patientsRefetchInterval,
} from "./api";
import { apiError, fakeApi, json } from "./test-app";

afterEach(() => mock.restore());

async function failureCode(request: Promise<unknown>): Promise<string> {
  const error = await request.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ApiRequestError);
  return (error as ApiRequestError).code;
}

test("sends the body as JSON and returns the parsed answer", async () => {
  const calls = fakeApi(() => json({ id: "1" }, 201));

  expect(await apiRequest<{ id: string }>("/api/patients", { method: "POST", body: { a: 1 } })).toEqual({ id: "1" });
  expect(calls).toEqual([{ method: "POST", path: "/api/patients", body: { a: 1 } }]);
});

test("sends a recording as it is, with its own type", async () => {
  const audio = new Blob(["sound"], { type: "audio/webm;codecs=opus" });
  const calls = fakeApi(() => json({ text: "Od wczoraj" }));
  const fetching = globalThis.fetch as unknown as { mock: { calls: [string, RequestInit][] } };

  expect(await apiRequest<{ text: string }>("/api/x", { method: "POST", body: audio })).toEqual({ text: "Od wczoraj" });
  expect(calls[0]!.body).toBe(audio);
  expect(fetching.mock.calls[0]![1].headers).toEqual({ "content-type": "audio/webm;codecs=opus" });
});

test("downloads a file unchanged", async () => {
  const bytes = new Uint8Array([0xff, 0xfb, 0x00, 0x80]);
  fakeApi(() => new Response(bytes, { headers: { "content-type": "audio/mpeg" } }));

  const audio = await apiDownload("/api/audio");

  expect(new Uint8Array(await audio.arrayBuffer())).toEqual(bytes);
  expect(audio.type).toBe("audio/mpeg");
});

test("throws the error code of a refused download", async () => {
  fakeApi(() => apiError("question_not_current", 409));
  expect(await failureCode(apiDownload("/api/audio"))).toBe("question_not_current");

  mock.restore();
  fakeApi(() => Promise.reject(new TypeError("failed")));
  expect(await failureCode(apiDownload("/api/audio"))).toBe("network_error");
});

test("returns nothing for an empty answer", async () => {
  fakeApi(() => new Response(null, { status: 204 }));

  expect(await apiRequest<void>("/api/patients/1", { method: "DELETE" })).toBeUndefined();
});

test("throws the error code of the server", async () => {
  fakeApi(() => apiError("profile_name_taken", 409));

  expect(await failureCode(apiRequest("/api/profiles"))).toBe("profile_name_taken");
});

test.each([
  ["an error page", new Response("<html>", { status: 502 })],
  ["an error without a code", json({}, 500)],
  ["a successful answer that is not JSON", new Response("<html>")],
])("reports %s as unknown", async (_name, response) => {
  fakeApi(() => response);

  expect(await failureCode(apiRequest("/api/patients"))).toBe("unknown");
});

test("reports a missing response as a network error", async () => {
  fakeApi(() => Promise.reject(new TypeError("failed")));

  expect(await failureCode(apiRequest("/api/patients"))).toBe("network_error");
});

test.each([
  "invalid_json",
  "invalid_request",
  "cross_site_request",
  "not_found",
  "profile_name_taken",
  "active_interview_exists",
  "invalid_interview_status",
  "payload_too_large",
  "network_error",
  "interview_closed",
  "interview_not_started",
  "question_not_current",
  "consent_outdated",
  "transcript_changed",
  "transcription_in_progress",
  "transcription_failed",
  "unsupported_audio",
])("has a Polish message for %s", (code) => {
  const message = errorMessage(new ApiRequestError(code));

  expect(message).not.toBe(errorMessage(new Error()));
  expect(message).not.toContain("errors.");
});

test("falls back to the general message", () => {
  for (const error of [new ApiRequestError("unknown"), new ApiRequestError("constructor"), new Error(), null]) {
    expect(errorMessage(error)).toBe("Coś poszło nie tak. Spróbuj ponownie.");
  }
});

const patientsWith = (...statuses: InterviewStatus[]) =>
  [{ interviews: [] }, { interviews: statuses.map((status) => ({ status })) }] as unknown as Patient[];

test.each<[InterviewStatus[], number | false]>([
  [["preparing"], 2000],
  [["ready", "preparing"], 2000],
  [["ready"], 10_000],
  [["completed", "in_progress"], 10_000],
  [["completed", "expired", "cancelled", "preparation_failed"], false],
  [[], false],
])("refetches the patients with the interviews %j every %s ms", (statuses, interval) => {
  expect(patientsRefetchInterval(patientsWith(...statuses))).toBe(interval);
});

test("does not refetch patients or answers that never arrived", () => {
  expect(patientsRefetchInterval(undefined)).toBe(false);
  expect(answersRefetchInterval(undefined)).toBe(false);
});

test.each<[InterviewStatus, number | false]>([
  ["preparing", 10_000],
  ["ready", 10_000],
  ["in_progress", 10_000],
  ["preparation_failed", 10_000],
  ["completed", false],
  ["expired", false],
  ["cancelled", false],
])("refetches the answers of a %s interview every %s ms", (status, interval) => {
  expect(answersRefetchInterval({ interview: { status } } as InterviewAnswers)).toBe(interval);
});
