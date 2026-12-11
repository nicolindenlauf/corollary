import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // The calculation worker imports the sheets as modules.
  worker: { format: "es" },
  // Formulas are plain functions whose code the page shows: the build keeps it as written.
  build: { minify: false },
});
