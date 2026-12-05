import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // Dev only: the API server runs on :3000 (see ../server).
      // In production the Mini App is served from a different origin and
      // VITE_API_URL points at the API server instead.
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      // Public result pages are served by the API server as JSON.
      '/r': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
