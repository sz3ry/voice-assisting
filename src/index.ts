import { createApp } from "./server/app";
import { loadConfig } from "./server/config";
import { openDatabase } from "./server/db/database";
import { startServer } from "./server/server";

const config = loadConfig(process.env);
const db = openDatabase(config.databasePath);
const server = startServer({ app: createApp({ db }), host: config.host, port: config.port });

console.log(`Listening on ${server.url}`);
