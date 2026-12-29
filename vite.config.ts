import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const API_PORT = Number(process.env.TRACKY_PORT ?? 3417);
// Live builds run on Vercel (which sets VERCEL=1) and use Supabase sign-in.
// The dev server and every other build are local: SQLite, no sign-in.
const LIVE = Boolean(process.env.VERCEL) || process.env.TRACKY_MODE === 'live';

export default defineConfig({
  plugins: [react()],
  define: { __TRACKY_LOCAL__: JSON.stringify(!LIVE) },
  server: {
    port: 5173,
    proxy: { '/api': `http://127.0.0.1:${API_PORT}` },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
