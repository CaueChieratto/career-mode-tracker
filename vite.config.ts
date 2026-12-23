import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("react-world-flags")) return undefined;

          if (id.includes("firebase") || id.includes("@firebase")) {
            return "vendor-firebase";
          }

          if (
            /[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom|@remix-run[\\/]router)[\\/]/.test(
              id,
            )
          ) {
            return "vendor-react";
          }

          if (
            id.includes("swiper") ||
            id.includes("@dnd-kit") ||
            id.includes("react-icons") ||
            id.includes("date-fns") ||
            id.includes("classnames")
          ) {
            return "vendor-ui";
          }

          return undefined;
        },
      },
    },
  },
  server: {
    proxy: {
      "/api/football-data": {
        target: "https://api.football-data.org/v4",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/football-data/, ""),
      },
    },
  },
});
