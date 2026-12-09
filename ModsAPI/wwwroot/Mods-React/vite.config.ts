import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  base: "./",
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/react/") || id.includes("node_modules/react-dom/") || id.includes("node_modules/react-router/")) return "react";
          if (id.includes("node_modules/antd/") || id.includes("node_modules/@ant-design/icons/")) return "antd";
          if (id.includes("node_modules/echarts/") || id.includes("node_modules/echarts-for-react/")) return "charts";
        },
      },
    },
  },
});
