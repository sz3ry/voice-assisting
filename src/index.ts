import page from "./client/index.html";
import { createApp } from "./server/app";
import { loadConfig } from "./server/config";
import { openDatabase } from "./server/db/database";
import { createElevenLabs } from "./server/providers/elevenlabs";
import { startServer } from "./server/server";
import { failInterruptedPreparations } from "./server/stores/interviews";

const config = loadConfig(process.env);
const db = openDatabase(config.databasePath);
failInterruptedPreparations(db);
const development =
  process.env.NODE_ENV !== "production" && process.execArgv.includes("--hot");
const server = startServer({
  app: createApp({
    db,
    synthesizer: createElevenLabs(config.elevenLabs),
    publicBaseUrl: config.publicBaseUrl,
    audioDir: config.audioDir,
  }),
  page,
  development,
  host: config.host,
  port: config.port,
});

console.log(`Listening on ${server.url}`);
