import { join } from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { type AnswerInput, LIMITS, type StartInput } from "../../shared/contract";
import type { AppDeps } from "../app";
import { readJson } from "../http";
import { expireOverdue } from "../stores/interviews";
import { currentQuestion, getPublicInterview, saveAnswer, startInterview } from "../stores/public-interviews";

const startSchema: z.ZodType<StartInput> = z.object({ consentVersion: z.string() });

const answerSchema: z.ZodType<AnswerInput> = z.discriminatedUnion("method", [
  z.object({ method: z.literal("text"), text: z.string().trim().min(1).max(LIMITS.answerText) }),
  // A transcript is saved exactly as it was heard, so it is neither trimmed nor cut.
  z.object({ method: z.literal("voice"), text: z.string().refine((text) => text.trim() !== "") }),
]);

/** For the patient: there is no login, the token in the path is the only key. */
export function publicRoutes(deps: AppDeps): Hono {
  const { db, audioDir, now = () => new Date() } = deps;
  const routes = new Hono();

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

  routes.post("/:token/questions/:id/answer", async (c) => {
    const input = await readJson(c, answerSchema);
    // Read after the body, which can arrive slowly, so a late answer is not let in.
    const current = now();
    expireOverdue(db, current);
    return c.json(saveAnswer(db, c.req.param("token"), c.req.param("id"), input, current));
  });

  return routes;
}
