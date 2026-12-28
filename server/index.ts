import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { openDb } from './db.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.env.TRACKY_PORT ?? 3417);
const dbFile = process.env.TRACKY_DB ?? `${root}data/tracky.db`;

const db = openDb(dbFile);
const app = createApp(db, { staticDir: `${root}dist` });

const server = app.listen(port, () => {
  console.log(`Tracky API listening on http://localhost:${port}  (database: ${dbFile})`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close();
    db.close();
    process.exit(0);
  });
}
