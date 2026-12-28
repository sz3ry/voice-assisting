import page from "./client/index.html";
import { createApp } from "./server/app";
import { loadConfig } from "./server/config";
import { openDatabase } from "./server/db/database";
import { startServer } from "./server/server";

const config = loadConfig(process.env);
const db = openDatabase(config.databasePath);
const development =
  process.env.NODE_ENV !== "production" && process.execArgv.includes("--hot");
const server = startServer({
  app: createApp({ db, publicBaseUrl: config.publicBaseUrl, audioDir: config.audioDir }),
  page,
  development,
  host: config.host,
  port: config.port,
});

console.log(`Listening on ${server.url}`);
