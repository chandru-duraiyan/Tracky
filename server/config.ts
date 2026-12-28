/** Server configuration from environment variables (never hardcoded). */
import { supabaseVerifier } from './auth.ts';
import { postgresDb } from './db.ts';
import type { AppOptions } from './app.ts';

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
