import type { Database } from "bun:sqlite";
import { Hono } from "hono";
import { except } from "hono/combine";
import { HTTPException } from "hono/http-exception";
import { ApiError, limitBody, noStore, sameSiteGuard } from "./http";
import { logError } from "./log";
import type { SpeechSynthesizer, SpeechTranscriber } from "./providers/types";
import { interviewRoutes } from "./routes/interviews";
import { patientRoutes } from "./routes/patients";
import { profileRoutes } from "./routes/profiles";
import { publicRoutes } from "./routes/public";

export type AppDeps = {
  db: Database;
  synthesizer: SpeechSynthesizer;
  transcriber: SpeechTranscriber;
  publicBaseUrl: string;
  audioDir: string;
  now?: () => Date;
};

const HTTP_EXCEPTION_CODES: Partial<Record<number, string>> = {
  403: "cross_site_request",
  404: "not_found",
  413: "payload_too_large",
};

// This route sets its own, higher limit.
const RECORDING_ROUTE = "/api/public/interviews/:token/questions/:id/transcriptions";

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  app.use("/api/*", noStore, sameSiteGuard(deps.publicBaseUrl), except(RECORDING_ROUTE, limitBody));

  app.get("/api/health", (c) => {
    try {
      deps.db.query("SELECT 1").get();
    } catch (error) {
      logError(error);
      return c.json({ error: { code: "database_unavailable" } }, 503);
    }
    return c.json({ status: "ok" });
  });

  app.route("/api/patients", patientRoutes(deps));
  app.route("/api/profiles", profileRoutes(deps));
  app.route("/api", interviewRoutes(deps));
  app.route("/api/public/interviews", publicRoutes(deps));

  app.notFound((c) => c.json({ error: { code: "not_found" } }, 404));

  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json({ error: { code: error.code } }, error.status);
    if (error instanceof HTTPException && error.status < 500) {
      const code = HTTP_EXCEPTION_CODES[error.status] ?? "invalid_request";
      return c.json({ error: { code } }, error.status);
    }
    logError(error);
    const status = error instanceof HTTPException ? error.status : 500;
    return c.json({ error: { code: "internal_error" } }, status);
  });

  return app;
}
