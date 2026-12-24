import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In dev, proxy REST + WebSocket traffic to the API server on :4000.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:4000',
      '/ws': { target: 'ws://localhost:4000', ws: true },
    },
  },
});
