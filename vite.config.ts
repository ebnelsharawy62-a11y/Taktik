import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// نسخة النشر v2 مسطّحة عمداً: كل الملفات في الجذر من غير مجلدات
// (src/public/supabase)، عشان الرفع من الآيفون على GitHub يشتغل زي ما هو.
// اللوجو في الجذر وبيتستورد من App/pages، وبننسخه كمان لـ dist/logo.webp
// عشان أيقونة المتصفح وصورة المشاركة في index.html (/logo.webp) يشتغلوا.
const rootDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "copy-logo-to-dist-root",
      apply: "build",
      closeBundle() {
        copyFileSync(`${rootDir}logo.webp`, `${rootDir}dist/logo.webp`);
      },
    },
  ],
  // مفيش مجلد public في النسخة المسطّحة.
  publicDir: false,
  build: {
    // بيانات الدوريات (leagues.json) كبيرة بطبيعتها، فبنرفع حد التحذير بس.
    chunkSizeWarningLimit: 12000,
    rollupOptions: {
      output: {
        // Keep the 9MB league database and vendor code in their own
        // hashed chunks: game-code updates then reuse the cached
        // database/vendor downloads instead of refetching everything.
        manualChunks(id) {
          if (id.includes("leagues.json")) return "leagues-data";
          if (id.includes("node_modules")) return "vendor";
          return undefined;
        },
      },
    },
  },
});
