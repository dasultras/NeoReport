import { parseEnv } from "@neoreport/shared/env";

// WHY: imported first, so that a wrong setting ends the start with one line instead of a stack trace from the first module that needs it
try {
  const env = parseEnv(process.env);
  if (process.env.NODE_ENV === "production" && !env.BETTER_AUTH_SECRET)
    throw new Error("Invalid configuration: BETTER_AUTH_SECRET is missing (required in production)");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
