import { strict as assert } from 'node:assert';
import { before, describe, it } from 'node:test';
import { supabaseVerifier } from '../server/auth.ts';

const URL_ = 'https://example-project.supabase.co';
const ISS = `${URL_}/auth/v1`;
const subtle = globalThis.crypto.subtle;
const b64url = (b: ArrayBuffer | Uint8Array | string) =>
  Buffer.from(typeof b === 'string' ? b : b instanceof Uint8Array ? b : new Uint8Array(b)).toString('base64url');

let keys: CryptoKeyPair;
let otherKeys: CryptoKeyPair;
let jwk: JsonWebKey;

async function sign(claims: Record<string, unknown>, pair = keys, kid = 'k1') {
  const head = b64url(JSON.stringify({ alg: 'ES256', kid, typ: 'JWT' }));
  const body = b64url(JSON.stringify(claims));
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

const valid = (over: Record<string, unknown> = {}) => ({
  sub: 'user-1',
  aud: 'authenticated',
  role: 'authenticated',
  iss: ISS,
  exp: Math.floor(Date.now() / 1000) + 3600,
  ...over,
});

function fakeFetch(calls: string[]): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('/.well-known/jwks.json')) return Response.json({ keys: [{ ...jwk, kid: 'k1', alg: 'ES256' }] });
    if (url.endsWith('/user')) return new Response('{}', { status: 401 });
    return new Response('', { status: 404 });
  }) as typeof fetch;
}

before(async () => {
  keys = (await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  otherKeys = (await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  jwk = await subtle.exportKey('jwk', keys.publicKey);
});

describe('Supabase token verification', () => {
  it('accepts a valid token signed by the project key (JWKS cached)', async () => {
    const calls: string[] = [];
    const verify = supabaseVerifier(URL_, 'pk', fakeFetch(calls));
    assert.equal(await verify(await sign(valid())), 'user-1');
    assert.equal(await verify(await sign(valid({ sub: 'user-2' }))), 'user-2');
    assert.equal(calls.filter((c) => c.includes('jwks')).length, 1);
  });

  it('rejects expired, wrong-audience, wrong-issuer and anon tokens', async () => {
    const verify = supabaseVerifier(URL_, 'pk', fakeFetch([]));
    assert.equal(await verify(await sign(valid({ exp: Math.floor(Date.now() / 1000) - 10 }))), null);
    assert.equal(await verify(await sign(valid({ aud: 'other' }))), null);
    assert.equal(await verify(await sign(valid({ iss: 'https://evil.example/auth/v1' }))), null);
    assert.equal(await verify(await sign(valid({ role: 'anon' }))), null);
    assert.equal(await verify('not-a-jwt'), null);
  });

  it('rejects a token signed by a different key', async () => {
    const verify = supabaseVerifier(URL_, 'pk', fakeFetch([]));
    assert.equal(await verify(await sign(valid(), otherKeys)), null);
  });

  it('rejects a tampered payload', async () => {
    const verify = supabaseVerifier(URL_, 'pk', fakeFetch([]));
    const [h, , s] = (await sign(valid())).split('.');
    assert.equal(await verify(`${h}.${b64url(JSON.stringify(valid({ sub: 'someone-else' })))}.${s}`), null);
  });

  it('falls back to Supabase Auth for unknown keys, and trusts its answer only', async () => {
    const calls: string[] = [];
    const verify = supabaseVerifier(URL_, 'pk', fakeFetch(calls));
    assert.equal(await verify(await sign(valid(), otherKeys, 'unknown')), null);
    assert.ok(calls.some((c) => c === `${ISS}/user`));
  });
});
