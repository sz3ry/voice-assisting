import { join } from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { type AnswerInput, LIMITS, type StartInput, type Transcription } from "../../shared/contract";
import type { AppDeps } from "../app";
import { ApiError, limitRecording, readJson } from "../http";
import { logError } from "../log";
import { expireOverdue } from "../stores/interviews";
import {
  beginTranscription,
  currentQuestion,
  finishTranscription,
  getPublicInterview,
  saveAnswer,
  startInterview,
} from "../stores/public-interviews";

const startSchema: z.ZodType<StartInput> = z.object({ consentVersion: z.string() });

const answerSchema: z.ZodType<AnswerInput> = z.discriminatedUnion("method", [
  z.object({ method: z.literal("text"), text: z.string().trim().min(1).max(LIMITS.answerText) }),
  // A transcript is saved exactly as it was heard, so it is neither trimmed nor cut.
  z.object({ method: z.literal("voice"), text: z.string().refine((text) => text.trim() !== "") }),
]);

const RECORDING_TYPES = ["audio/webm", "audio/mp4"];

/** For the patient: there is no login, the token in the path is the only key. */
export function publicRoutes(deps: AppDeps): Hono {
  const { db, transcriber, audioDir, now = () => new Date() } = deps;
  const routes = new Hono();
  /** Ids of the interviews with a running transcription. */
  const transcribing = new Set<string>();

  /** Returns the interview id; throws unless a recording of this question may be transcribed now. */
  function checkRecordable(token: string, questionId: string): string {
    expireOverdue(db, now());
    const { interviewId } = currentQuestion(db, token, questionId);
    if (transcribing.has(interviewId)) throw new ApiError(409, "transcription_in_progress");
    return interviewId;
  }

  routes.get("/:token", (c) => {
    expireOverdue(db, now());
    return c.json(getPublicInterview(db, c.req.param("token")));
  });

  routes.post("/:token/start", async (c) => {
    const { consentVersion } = await readJson(c, startSchema);
    const current = now();
    expireOverdue(db, current);
    return c.json(startInterview(db, c.req.param("token"), consentVersion, current));
  });

  routes.get("/:token/questions/:id/audio", async (c) => {
    expireOverdue(db, now());
    const { audioPath } = currentQuestion(db, c.req.param("token"), c.req.param("id"));
    const audio = await Bun.file(join(audioDir, audioPath)).bytes();
    return c.body(audio, 200, { "Content-Type": "audio/mpeg" });
  });

  routes.post(
    "/:token/questions/:id/transcriptions",
    // Refuses what it can before the upload is read.
    async (c, next) => {
      checkRecordable(c.req.param("token"), c.req.param("id"));
      if (!isRecordingType(c.req.header("Content-Type"))) throw new ApiError(415, "unsupported_audio");
      await next();
    },
    limitRecording,
    async (c) => {
      const token = c.req.param("token");
      const questionId = c.req.param("id");
      const audio = await c.req.arrayBuffer();
      if (audio.byteLength === 0) throw new ApiError(400, "invalid_request");

      // The upload may have taken long. No `await` may stand between this check and the lock.
      const interviewId = checkRecordable(token, questionId);
      transcribing.add(interviewId);
      try {
        beginTranscription(db, token, questionId);
        let text: string | null = null;
        try {
          text = await transcriber.transcribe(new Blob([audio], { type: c.req.header("Content-Type") }));
        } catch (error) {
          logError(error, interviewId);
        }
        expireOverdue(db, now());
        finishTranscription(db, token, questionId, text);
        if (text === null) throw new ApiError(502, "transcription_failed");
        return c.json({ text } satisfies Transcription);
      } finally {
        transcribing.delete(interviewId);
      }
    },
  );

  routes.post("/:token/questions/:id/answer", async (c) => {
    const input = await readJson(c, answerSchema);
    // Read after the body, which can arrive slowly, so a late answer is not let in.
    const current = now();
    expireOverdue(db, current);
    return c.json(saveAnswer(db, c.req.param("token"), c.req.param("id"), input, current));
  });

  return routes;
}

function isRecordingType(contentType = ""): boolean {
  return RECORDING_TYPES.includes(contentType.split(";")[0]!.trim().toLowerCase());
}
