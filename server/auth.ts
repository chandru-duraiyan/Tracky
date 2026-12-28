/**
 * Verifies Supabase Auth access tokens (JWTs) sent by the browser.
 *
 * - Projects with asymmetric signing keys (ES256 / RS256, the default for
 *   new Supabase projects): the signature is checked locally against the
 *   project's public JWKS, cached in memory.
 * - Anything else (e.g. legacy HS256 secrets): the token is checked by
 *   asking Supabase Auth (GET /auth/v1/user). Results are cached briefly.
 *
 * Uses only Node's built-in WebCrypto and fetch. Returns the user id, or
 * null when the token is missing, expired or invalid.
 */
export type VerifyToken = (token: string) => Promise<string | null>;

interface Jwk extends JsonWebKey {
  kid?: string;
  alg?: string;
}

const subtle = globalThis.crypto.subtle;
const JWKS_TTL_MS = 10 * 60_000;
const CACHE_MAX = 500;

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
}

function decodePart<T>(part: string): T | null {
  try {
    return JSON.parse(Buffer.from(b64urlToBytes(part)).toString('utf8')) as T;
  } catch {
    return null;
  }
}

interface Claims {
  sub?: string;
  exp?: number;
  aud?: string | string[];
  role?: string;
  iss?: string;
}

export function supabaseVerifier(supabaseUrl: string, apiKey: string, fetchImpl: typeof fetch = fetch): VerifyToken {
  const base = supabaseUrl.replace(/\/+$/, '');
  const issuer = `${base}/auth/v1`;
  let jwks: Jwk[] = [];
  let jwksAt = 0;
  const keyCache = new Map<string, CryptoKey>();
  const tokenCache = new Map<string, { sub: string; until: number }>();

  async function loadJwks(force = false) {
    if (!force && Date.now() - jwksAt < JWKS_TTL_MS) return;
    // Throttle forced refreshes (unknown kid) to once a minute.
    if (force && Date.now() - jwksAt < 60_000) return;
    try {
      const res = await fetchImpl(`${issuer}/.well-known/jwks.json`, { headers: { apikey: apiKey } });
      if (res.ok) {
        const body = (await res.json()) as { keys?: Jwk[] };
        jwks = Array.isArray(body.keys) ? body.keys : [];
        keyCache.clear();
      }
    } catch {
      /* network hiccup: keep the old keys */
    }
    jwksAt = Date.now();
  }

  async function publicKey(kid: string | undefined, alg: string): Promise<CryptoKey | null> {
    await loadJwks();
    let jwk = jwks.find((k) => k.kid === kid);
    if (!jwk) {
      await loadJwks(true);
      jwk = jwks.find((k) => k.kid === kid);
    }
    if (!jwk) return null;
    const id = `${kid}:${alg}`;
    const cached = keyCache.get(id);
    if (cached) return cached;
    const params = alg === 'ES256' ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await subtle.importKey('jwk', jwk, params, false, ['verify']);
    keyCache.set(id, key);
    return key;
  }

  function claimsOk(c: Claims): c is Claims & { sub: string } {
    const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
    return (
      typeof c.sub === 'string' &&
      c.sub.length > 0 &&
      typeof c.exp === 'number' &&
      c.exp * 1000 > Date.now() &&
      aud.includes('authenticated') &&
      c.role === 'authenticated' &&
      (c.iss === undefined || c.iss === issuer)
    );
  }

  function remember(token: string, sub: string, exp: number | undefined) {
    if (tokenCache.size >= CACHE_MAX) tokenCache.delete(tokenCache.keys().next().value!);
    const until = Math.min((exp ?? 0) * 1000, Date.now() + 5 * 60_000);
    tokenCache.set(token, { sub, until });
  }

  return async function verify(token) {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const header = decodePart<{ alg?: string; kid?: string }>(parts[0]);
    const claims = decodePart<Claims>(parts[1]);
    if (!header || !claims || !claimsOk(claims)) return null;

    const hit = tokenCache.get(token);
    if (hit && hit.until > Date.now()) return hit.sub;

    if (header.alg === 'ES256' || header.alg === 'RS256') {
      const key = await publicKey(header.kid, header.alg);
      if (key) {
        const params = header.alg === 'ES256' ? { name: 'ECDSA', hash: 'SHA-256' } : { name: 'RSASSA-PKCS1-v1_5' };
        const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
        const valid = await subtle.verify(params, key, b64urlToBytes(parts[2]), signed);
        if (!valid) return null;
        remember(token, claims.sub, claims.exp);
        return claims.sub;
      }
    }

    // Fall back to Supabase Auth itself.
    try {
      const res = await fetchImpl(`${issuer}/user`, { headers: { apikey: apiKey, Authorization: `Bearer ${token}` } });
      if (!res.ok) return null;
      const user = (await res.json()) as { id?: string };
      if (user.id !== claims.sub) return null;
      remember(token, claims.sub, claims.exp);
      return claims.sub;
    } catch {
      return null;
    }
  };
}
