import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// .env lives at the repo root so backend and frontend share one file.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, "..", "");
  const api = `http://localhost:${env.PORT || 8787}`;
  return {
    plugins: [react()],
    envDir: "..",
    server: {
      port: 5173,
      proxy: { "/api": api, "/health": api, "/auth": api },
    },
  };
});
