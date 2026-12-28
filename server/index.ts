/** Local server: `npm run dev` (API) or `npm start` (API + built frontend). */
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { appOptions, readConfig } from './config.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.env.TRACKY_PORT ?? 3417);

const config = readConfig();
if ('missing' in config) {
  console.error(`\nTracky can't start: missing ${config.missing.join(', ')}.\nCopy .env.example to .env and fill it in (see README → Local development).\n`);
  process.exit(1);
}

const options = appOptions(config);
const app = createApp({ ...options, staticDir: `${root}dist` });

const server = app.listen(port, () => {
  const host = new URL(config.supabaseUrl).host;
  console.log(`Tracky API listening on http://localhost:${port}  (Supabase: ${host})`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close();
    void options.db.close().finally(() => process.exit(0));
  });
}
