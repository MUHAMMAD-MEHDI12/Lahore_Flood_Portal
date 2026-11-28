import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// './' makes every asset path relative, so the same build works at a domain root,
// inside a GitHub Pages project path such as /lahore-flood-atlas/, or from a local
// file server — with no rebuild and nothing to configure. Routing uses HashRouter
// for the same reason. Override with VITE_BASE only if you need an absolute path.
export default defineConfig({
  plugins: [react()],
  // build stamp: appended to data URLs that change without a code change (storm
  // results), so a browser never shows yesterday's cached copy after a deploy
  define: { __BUILD_ID__: JSON.stringify(process.env.GITHUB_SHA?.slice(0, 8) ?? String(Date.now())) },
  base: process.env.VITE_BASE || './',
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: (id: string) => {
          if (id.includes('maplibre-gl')) return 'maplibre';
          if (id.includes('echarts')) return 'echarts';
          if (id.includes('node_modules')) return 'vendor';
          return undefined;
        },
      },
    },
  },
});
