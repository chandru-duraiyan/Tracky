/**
 * Database access for Supabase Postgres.
 *
 * Every API request runs in one transaction *as the signed-in user*: the
 * transaction sets `request.jwt.claims` and switches to the `authenticated`
 * role, so Supabase's Row Level Security policies (auth.uid()) apply to every
 * query. The server never reads or writes another user's rows, even by
 * mistake, and needs no service-role key.
 */
import postgres from 'postgres';

export interface Tx {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

export interface Db {
  /** Run `fn` in a single transaction as `userId`, with RLS enforced. */
  asUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Cheap connectivity check (no user data). */
  ping(): Promise<void>;
  close(): Promise<void>;
}

/** SQL that makes the rest of the transaction run as the given user. */
export const ACT_AS_USER_SQL = `select set_config('request.jwt.claims', $1, true), set_config('role', 'authenticated', true)`;
export const claimsFor = (userId: string) => JSON.stringify({ sub: userId, role: 'authenticated' });

/**
 * Connect with a Postgres URL. On Supabase use the connection *pooler* in
 * transaction mode (port 6543): it suits short-lived serverless functions.
 */
export function postgresDb(url: string): Db {
  const local = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);
  const sql = postgres(url, {
    // The transaction pooler can't keep prepared statements between requests.
    prepare: false,
    // One connection per serverless instance; a few locally.
    max: process.env.VERCEL ? 1 : 5,
    idle_timeout: 20,
    connect_timeout: 10,
    ssl: local ? false : 'require',
    onnotice: () => {},
  });

  return {
    async asUser(userId, fn) {
      return (await sql.begin(async (t) => {
        await t.unsafe(ACT_AS_USER_SQL, [claimsFor(userId)]);
        return fn({ query: async (text, params = []) => [...(await t.unsafe(text, params as never[]))] as never[] });
      })) as Awaited<ReturnType<typeof fn>>;
    },
    async ping() {
      await sql`select 1`;
    },
    async close() {
      await sql.end({ timeout: 5 });
    },
  };
}
