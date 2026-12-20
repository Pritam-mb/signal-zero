import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    // Emit hidden source maps for production Sentry upload without exposing them publicly
    sourcemap: 'hidden',
    rollupOptions: { output: { manualChunks: { telemetry: ['@sentry/react'], react: ['react', 'react-dom'] } } },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8010',
        changeOrigin: true,
      },
    },
  },
});
