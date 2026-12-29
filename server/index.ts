/**
 * Local server: `npm run dev` (API) or `npm start` (API + built frontend).
 * Runs on a SQLite file with no sign-in; Supabase and Vercel are only used
 * by the live app (server/vercel.ts).
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { localOptions } from './config.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.env.TRACKY_PORT ?? 3417);
// Only this computer can reach the API: local mode has no sign-in.
const host = process.env.TRACKY_HOST ?? '127.0.0.1';
const file = resolve(root, process.env.TRACKY_DB_FILE ?? 'data/tracky.db');

const options = localOptions(file);
const app = createApp({ ...options, staticDir: `${root}dist` });

const server = app.listen(port, host, () => {
  console.log(`Tracky API listening on http://${host}:${port}  (local SQLite: ${file})`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close();
    void options.db.close().finally(() => process.exit(0));
  });
}
