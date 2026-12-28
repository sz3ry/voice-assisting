import { createApp } from "./server/app";
import { loadConfig } from "./server/config";
import { startServer } from "./server/server";

const config = loadConfig(process.env);
const server = startServer({ app: createApp(), host: config.host, port: config.port });

console.log(`Listening on ${server.url}`);
