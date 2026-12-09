import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const API = process.env.MOLEQ_API_URL ?? 'http://127.0.0.1:8765';
const PORT = Number(process.env.MOLEQ_WEB_PORT ?? 5173);

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: PORT,
    strictPort: true,
    // Same-origin API calls in development; the service itself only listens on loopback.
    proxy: { '/api': { target: API, changeOrigin: true } },
  },
  preview: { host: '127.0.0.1', port: 4173, proxy: { '/api': { target: API, changeOrigin: true } } },
  build: { chunkSizeWarningLimit: 2000 },
});
