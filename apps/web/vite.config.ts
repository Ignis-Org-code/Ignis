import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// /api (and its WebSocket) goes to the API process, so the browser only ever talks to one origin.
// The API's WEB_ORIGIN must be this dev server's address (http://localhost:5173, the default).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://127.0.0.1:3000", ws: true, rewrite: (path) => path.replace(/^\/api/, "") },
    },
  },
});
