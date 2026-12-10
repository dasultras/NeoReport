import { createDatabase } from "@orkunde/shared/db";
import { parseEnv } from "@orkunde/shared/env";

export const database = createDatabase(parseEnv(process.env).DATABASE_URL);
