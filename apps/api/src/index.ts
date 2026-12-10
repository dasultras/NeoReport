import { migrateDatabase } from "@neoreport/shared/db";
import { parseEnv } from "@neoreport/shared/env";
import { PgBoss } from "pg-boss";
import { app } from "./app";
import { database } from "./db";

const env = parseEnv(process.env);
const boss = new PgBoss(env.DATABASE_URL);
boss.on("error", console.error);

await migrateDatabase(database);
await boss.start();
const server = Bun.serve({ hostname: env.HOST, port: env.PORT, fetch: app.fetch });
console.log(`API listening on ${server.url}`);
