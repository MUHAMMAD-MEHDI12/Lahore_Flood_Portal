import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// './' makes every asset path relative, so the same build works at a domain root,
// inside a GitHub Pages project path such as /lahore-flood-atlas/, or from a local
// file server — with no rebuild and nothing to configure. Routing uses HashRouter
// for the same reason. Override with VITE_BASE only if you need an absolute path.
export default defineConfig({
  plugins: [react()],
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
