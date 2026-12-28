import { Hono } from "hono";
import { z } from "zod";
import { type InterviewInput, LIMITS } from "../../shared/contract";
import type { AppDeps } from "../app";
import { createLimiter, PARALLEL_SYNTHESES, prepareAudio } from "../audio";
import { readJson } from "../http";
import {
  cancelInterview,
  createInterview,
  expireOverdue,
  getAnswers,
  getInterview,
  restartPreparation,
} from "../stores/interviews";
import { questionListSchema } from "../stores/profiles";

const interviewSchema: z.ZodType<InterviewInput> = z.object({
  profileName: z.string().trim().min(1).max(LIMITS.profileName),
  questions: questionListSchema,
});

export function interviewRoutes(deps: AppDeps): Hono {
  const { db, publicBaseUrl, now = () => new Date() } = deps;
  const routes = new Hono();
  const audioDeps = { ...deps, limitSynthesis: createLimiter(PARALLEL_SYNTHESES) };
  const summary = (id: string) => getInterview(db, publicBaseUrl, id);

  routes.post("/patients/:id/interviews", async (c) => {
    const input = await readJson(c, interviewSchema);
    const current = now();
    expireOverdue(db, current);
    const id = createInterview(db, c.req.param("id"), input, current);
    void prepareAudio(audioDeps, id);
    return c.json(summary(id), 201);
  });

  routes.get("/interviews/:id", (c) => {
    expireOverdue(db, now());
    return c.json(summary(c.req.param("id")));
  });

  routes.get("/interviews/:id/answers", (c) => {
    expireOverdue(db, now());
    return c.json(getAnswers(db, publicBaseUrl, c.req.param("id")));
  });

  routes.post("/interviews/:id/cancel", (c) => {
    expireOverdue(db, now());
    const id = c.req.param("id");
    cancelInterview(db, id);
    return c.json(summary(id));
  });

  routes.post("/interviews/:id/retry-audio", (c) => {
    expireOverdue(db, now());
    const id = c.req.param("id");
    restartPreparation(db, id);
    void prepareAudio(audioDeps, id);
    return c.json(summary(id), 202);
  });

  return routes;
}
