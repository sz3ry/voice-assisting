import { Hono } from "hono";
import { z } from "zod";
import { LIMITS, type PatientInput } from "../../shared/contract";
import type { AppDeps } from "../app";
import { ApiError, readJson } from "../http";
import { expireOverdue } from "../stores/interviews";
import { createPatient, deletePatient, listPatients } from "../stores/patients";

const EARLIEST_BIRTH_DATE = "1900-01-01";

// The en-CA locale writes dates as YYYY-MM-DD.
const warsawDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Warsaw",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const name = z.string().trim().min(1).max(LIMITS.patientName);

function patientSchema(now: Date): z.ZodType<PatientInput> {
  const today = warsawDate.format(now);
  const birthDate = z
    .string()
    .trim()
    .pipe(z.iso.date())
    .refine((date) => date >= EARLIEST_BIRTH_DATE && date <= today);
  return z.object({ firstName: name, lastName: name, birthDate: birthDate.nullable() });
}

export function patientRoutes({ db, publicBaseUrl, audioDir, now = () => new Date() }: AppDeps): Hono {
  const routes = new Hono();

  routes.get("/", (c) => {
    expireOverdue(db, now());
    return c.json({ patients: listPatients(db, publicBaseUrl) });
  });

  routes.post("/", async (c) => {
    const current = now();
    const input = await readJson(c, patientSchema(current));
    return c.json(createPatient(db, input, current), 201);
  });

  routes.delete("/:id", async (c) => {
    if (!(await deletePatient(db, audioDir, c.req.param("id")))) throw new ApiError(404, "not_found");
    return c.body(null, 204);
  });

  return routes;
}
