/**
 * Minimal Supabase Auth client (email + password) on the Auth REST API.
 *
 * Only public values reach the browser: the project URL and the publishable
 * (anon) key, from VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY.
 * The session is kept in localStorage and refreshed before it expires; the
 * access token goes to Tracky's API as `Authorization: Bearer …`.
 *
 * Local Tracky (dev server / local builds) has no sign-in: there is always
 * one local session, and the API accepts its fixed token.
 */
import { useSyncExternalStore } from 'react';

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '');
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY ?? '';
const STORAGE_KEY = 'tracky-auth';

export const authConfigured = Boolean(SUPABASE_URL && SUPABASE_KEY);
export const localMode = __TRACKY_LOCAL__;

export interface Session {
  accessToken: string;
  refreshToken: string;
  /** Unix seconds. */
  expiresAt: number;
  user: { id: string; email: string };
}

export class AuthError extends Error {}

// ---------------------------------------------------------------- storage

function load(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Session | null;
    return s?.accessToken && s.refreshToken && s.user?.id ? s : null;
  } catch {
    return null;
  }
}

const LOCAL_SESSION: Session = {
  accessToken: 'local',
  refreshToken: '',
  expiresAt: Number.MAX_SAFE_INTEGER,
  user: { id: 'local', email: '' },
};

let session: Session | null = localMode ? LOCAL_SESSION : load();
const listeners = new Set<() => void>();

function set(next: Session | null) {
  if (localMode) return;
  session = next;
  if (next) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  else localStorage.removeItem(STORAGE_KEY);
  listeners.forEach((l) => l());
}

// Stay in sync with sign-in / sign-out in other tabs.
window.addEventListener('storage', (e) => {
  if (!localMode && e.key === STORAGE_KEY) {
    session = load();
    listeners.forEach((l) => l());
  }
});

export function useSession(): Session | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => session,
  );
}

// ----------------------------------------------------------------- network

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  expires_at?: number;
  user?: { id: string; email?: string };
}

function toSession(r: TokenResponse): Session | null {
  if (!r.access_token || !r.refresh_token || !r.user?.id) return null;
  return {
    accessToken: r.access_token,
    refreshToken: r.refresh_token,
    expiresAt: r.expires_at ?? Math.floor(Date.now() / 1000) + (r.expires_in ?? 3600),
    user: { id: r.user.id, email: r.user.email ?? '' },
  };
}

async function auth<T>(path: string, body: unknown, token?: string): Promise<T> {
  if (!authConfigured) throw new AuthError('Sign-in isn’t configured: set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.');
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/auth/v1${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: SUPABASE_KEY, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AuthError('Can’t reach the sign-in service. Check your connection.');
  }
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg: string = payload.msg ?? payload.error_description ?? payload.message ?? payload.error ?? `Sign-in failed (${res.status}).`;
    throw new AuthError(friendly(msg));
  }
  return payload as T;
}

function friendly(msg: string): string {
  if (/invalid login credentials/i.test(msg)) return 'Email or password is incorrect.';
  if (/email not confirmed/i.test(msg)) return 'Please confirm your email first. Check your inbox for the link.';
  if (/signups? not allowed|signup.*disabled/i.test(msg)) return 'New sign-ups are turned off for this Tracky.';
  if (/rate limit/i.test(msg)) return 'Too many attempts. Please wait a minute and try again.';
  return msg;
}

// --------------------------------------------------------------------- API

export async function signIn(email: string, password: string): Promise<void> {
  const s = toSession(await auth<TokenResponse>('/token?grant_type=password', { email, password }));
  if (!s) throw new AuthError('Sign-in failed. Please try again.');
  set(s);
}

/** Returns 'signed-in', or 'confirm' when Supabase sends a confirmation email first. */
export async function signUp(email: string, password: string): Promise<'signed-in' | 'confirm'> {
  const r = await auth<TokenResponse & { id?: string }>('/signup', {
    email,
    password,
    // The confirmation link returns to this app.
    options: { email_redirect_to: window.location.origin },
  });
  const s = toSession(r);
  if (s) {
    set(s);
    return 'signed-in';
  }
  return 'confirm';
}

export async function sendPasswordReset(email: string): Promise<void> {
  await auth('/recover', { email, redirect_to: window.location.origin });
}

export async function updatePassword(password: string): Promise<void> {
  const token = await getAccessToken();
  if (!token) throw new AuthError('Your session expired. Please sign in again.');
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', apikey: SUPABASE_KEY, authorization: `Bearer ${token}` },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const p = await res.json().catch(() => ({}));
    throw new AuthError(friendly(p.msg ?? p.message ?? 'Could not update the password.'));
  }
}

export async function signOut(): Promise<void> {
  const token = session?.accessToken;
  set(null);
  if (token) await auth('/logout', {}, token).catch(() => {});
}

let refreshing: Promise<Session | null> | null = null;

/** One refresh at a time, even when several requests need it together. */
async function refresh(): Promise<Session | null> {
  const current = session;
  if (!current) return null;
  refreshing ??= auth<TokenResponse>('/token?grant_type=refresh_token', { refresh_token: current.refreshToken })
    .then((r) => {
      const s = toSession(r);
      set(s);
      return s;
    })
    .catch((err) => {
      // A rejected refresh token means the session is over; a network error doesn't.
      if (err instanceof AuthError && !/reach/.test(err.message)) set(null);
      return null;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/** A valid access token, refreshed if it's about to expire. */
export async function getAccessToken(force = false): Promise<string | null> {
  if (!session) return null;
  if (force || session.expiresAt - 60 < Date.now() / 1000) return (await refresh())?.accessToken ?? null;
  return session.accessToken;
}

/** Called when the API says the token isn't valid any more. */
export async function handleUnauthorized(): Promise<string | null> {
  if (localMode) return null;
  return getAccessToken(true);
}

/**
 * Links from Supabase emails (confirm sign-up, reset password) return with
 * the session in the URL fragment. Store it and clean the URL so the hash
 * router starts on the dashboard. Returns the link type ('signup',
 * 'recovery', …), or an error message.
 */
export function consumeAuthRedirect(): { type?: string; error?: string } {
  if (localMode) return {};
  const hash = window.location.hash.replace(/^#\/?/, '');
  if (!/(^|&)(access_token|error)=/.test(hash)) return {};
  const p = new URLSearchParams(hash);
  history.replaceState(null, '', window.location.pathname + window.location.search + '#/');
  if (p.get('error')) return { error: (p.get('error_description') ?? 'The link is invalid or has expired.').replace(/\+/g, ' ') };
  const accessToken = p.get('access_token')!;
  const refreshToken = p.get('refresh_token') ?? '';
  try {
    const claims = JSON.parse(atob(accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    set({
      accessToken,
      refreshToken,
      expiresAt: Number(p.get('expires_at')) || claims.exp,
      user: { id: claims.sub, email: claims.email ?? '' },
    });
  } catch {
    return { error: 'The sign-in link could not be read. Please sign in.' };
  }
  return { type: p.get('type') ?? undefined };
}
