import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  // The Python server serves this folder; `npm run dev` proxies API calls to it.
  build: { outDir: "../static", emptyOutDir: true },
  server: { proxy: { "/api": { target: "http://127.0.0.1:7860", changeOrigin: true } } },
})
