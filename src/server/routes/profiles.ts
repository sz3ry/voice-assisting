import { Hono } from "hono";
import { z } from "zod";
import { LIMITS, type ProfileInput } from "../../shared/contract";
import type { AppDeps } from "../app";
import { ApiError, readJson } from "../http";
import { createProfile, deleteProfile, listProfiles, questionListSchema, updateProfile } from "../stores/profiles";

const profileSchema: z.ZodType<ProfileInput> = z.object({
  name: z.string().trim().min(1).max(LIMITS.profileName),
  questions: questionListSchema,
});

export function profileRoutes({ db, now = () => new Date() }: AppDeps): Hono {
  const routes = new Hono();

  routes.get("/", (c) => c.json({ profiles: listProfiles(db) }));

  routes.post("/", async (c) => {
    const input = await readJson(c, profileSchema);
    return c.json(createProfile(db, input, now()), 201);
  });

  routes.put("/:id", async (c) => {
    const input = await readJson(c, profileSchema);
    const profile = updateProfile(db, c.req.param("id"), input, now());
    if (!profile) throw new ApiError(404, "not_found");
    return c.json(profile);
  });

  routes.delete("/:id", (c) => {
    if (!deleteProfile(db, c.req.param("id"))) throw new ApiError(404, "not_found");
    return c.body(null, 204);
  });

  return routes;
}
