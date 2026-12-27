import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // بيانات الدوريات (leagues.json) كبيرة بطبيعتها، فبنرفع حد التحذير بس.
    chunkSizeWarningLimit: 12000,
  },
});
