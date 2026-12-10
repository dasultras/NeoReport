import { defineConfig } from "drizzle-kit";
import { parseEnv } from "./src/env";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: parseEnv(process.env).DATABASE_URL },
});
