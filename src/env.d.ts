/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Supabase project URL, e.g. https://abcd.supabase.co (public). */
  readonly VITE_SUPABASE_URL?: string;
  /** Supabase publishable key (public, safe in the browser). */
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  /** Legacy name for the same public key. */
  readonly VITE_SUPABASE_ANON_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** True for local Tracky (SQLite, no sign-in); false for the live Vercel build. Set in vite.config.ts. */
declare const __TRACKY_LOCAL__: boolean;
