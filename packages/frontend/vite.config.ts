import path from "path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    tailwindcss(),
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
    }),
    react(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    proxy: {
      "/api": {
        target: "http://localhost:8788",
        changeOrigin: true,
      },
      // Connecting the issue tracker (full-page redirects, not fetches).
      // `xfwd` sends X-Forwarded-Host/Proto, so Clerk sees the page's origin:
      // otherwise a navigation with a localhost:5173 Referer (the connect
      // popup) looks cross-origin and Clerk demands a handshake (a 401 here).
      "/oauth": {
        target: "http://localhost:8788",
        changeOrigin: true,
        xfwd: true,
      },
    },
  },
});
