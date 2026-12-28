/**
 * Vercel serverless entry: the whole Express API as one function, served
 * under /api. Bundled by scripts/build-vercel.mjs. No local files or
 * in-memory state are relied on: data lives in Supabase Postgres, and the
 * database connection and JWKS cache are only reused while the instance is warm.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from './app.ts';
import { appOptions, readConfig } from './config.ts';

let app: ReturnType<typeof createApp> | null = null;

export default function handler(req: IncomingMessage, res: ServerResponse) {
  if (!app) {
    const config = readConfig();
    if ('missing' in config) {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ error: `Server is missing environment variables: ${config.missing.join(', ')}` }));
      return;
    }
    app = createApp(appOptions(config));
  }
  return app(req as never, res as never);
}
