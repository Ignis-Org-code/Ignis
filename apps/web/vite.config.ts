import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// `vite --mode sample` (npm run dev:sample) shows the example data on Overview, My words and Practice.
// Any other mode shows what a real account sees. See src/lib/insights.ts.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  server: { port: 5173 },
  define: mode === "sample" ? { "import.meta.env.VITE_SAMPLE_DATA": JSON.stringify("1") } : {},
}));
