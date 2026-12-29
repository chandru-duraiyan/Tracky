/**
 * Server configuration.
 *   Live (Vercel): Supabase Postgres + Supabase Auth, from environment
 *     variables (never hardcoded). See readConfig / appOptions.
 *   Local (npm run dev / npm start): a SQLite file and no sign-in. See localOptions.
 */
import { supabaseVerifier, type VerifyToken } from './auth.ts';
import { postgresDb } from './db.ts';
import { sqliteDb } from './sqlite.ts';
import type { AppOptions } from './app.ts';

/** Locally there is one user and no sign-in; the browser sends this token. */
export const LOCAL_TOKEN = 'local';
export const LOCAL_USER_ID = 'local';
export const localVerifier: VerifyToken = async (token) => (token === LOCAL_TOKEN ? LOCAL_USER_ID : null);

export function localOptions(file: string): Omit<AppOptions, 'staticDir'> {
  return { db: sqliteDb(file), verifyToken: localVerifier };
}

export interface ServerConfig {
  databaseUrl: string;
  supabaseUrl: string;
  supabaseKey: string;
}

/** Reads the config, or returns the names of the missing variables. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig | { missing: string[] } {
  const databaseUrl = env.DATABASE_URL ?? '';
  // The URL and publishable key are public; the server reuses the VITE_ copies.
  const supabaseUrl = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? '';
  const supabaseKey = env.SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_ANON_KEY ?? '';
  const missing = [
    !databaseUrl && 'DATABASE_URL',
    !supabaseUrl && 'VITE_SUPABASE_URL',
    !supabaseKey && 'VITE_SUPABASE_PUBLISHABLE_KEY',
  ].filter((x): x is string => !!x);
  return missing.length ? { missing } : { databaseUrl, supabaseUrl, supabaseKey };
}

export function appOptions(config: ServerConfig): Omit<AppOptions, 'staticDir'> {
  return { db: postgresDb(config.databaseUrl), verifyToken: supabaseVerifier(config.supabaseUrl, config.supabaseKey) };
}
