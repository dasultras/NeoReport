import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import * as schema from "./schema";

export function createDatabase(databaseUrl: string) {
  return drizzle(databaseUrl, { schema });
}

export type AppDatabase = ReturnType<typeof createDatabase>;

export async function migrateDatabase(database: AppDatabase): Promise<void> {
  await migrate(database, { migrationsFolder: fileURLToPath(new URL("../../drizzle/", import.meta.url)) });
}
