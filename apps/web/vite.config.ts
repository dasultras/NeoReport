import { parseEnv } from "@neoreport/shared/env";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const { HOST, PORT } = parseEnv(process.env);

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: { tsconfigPaths: true },
  server: { proxy: { "/api": `http://${HOST}:${PORT}`, "/.well-known": `http://${HOST}:${PORT}` } },
});
