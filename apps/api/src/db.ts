import { createDatabase } from "@neoreport/shared/db";
import { parseEnv } from "@neoreport/shared/env";

export const database = createDatabase(parseEnv(process.env).DATABASE_URL);
